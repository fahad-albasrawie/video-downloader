from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import logging
from pathlib import Path
import threading
import time
import uuid
from typing import Any

from app.core.database import Database
from app.models.schemas import (
    AudioFormat,
    DownloadJob,
    DownloadPreset,
    DownloadRequest,
    DownloadStatus,
    FilenameTemplate,
    FolderOrganization,
    NetworkSettings,
    PresetCreate,
    QualityPreset,
    Subscription,
    SubscriptionCreate,
)
from app.services.downloader import convert_local_media, download_subtitles_only, download_video
from app.services.image_downloader import download_image

logger = logging.getLogger(__name__)


def _format_speed(speed_bytes: float | None) -> str | None:
    if not speed_bytes:
        return None
    if speed_bytes >= 1024 * 1024:
        return f"{speed_bytes / (1024 * 1024):.2f} MB/s"
    if speed_bytes >= 1024:
        return f"{speed_bytes / 1024:.1f} KB/s"
    return f"{speed_bytes:.0f} B/s"


def _format_eta(eta_seconds: int | float | None) -> str | None:
    if eta_seconds is None:
        return None
    total = max(0, int(eta_seconds))
    mins, secs = divmod(total, 60)
    hours, mins = divmod(mins, 60)
    if hours > 0:
        return f"{hours}:{mins:02d}:{secs:02d}"
    return f"{mins}:{secs:02d}"


class DownloadCancelledError(Exception):
    """Raised inside progress_hook when a user cancels an active download."""


class DuplicateDownloadError(Exception):
    """Raised when attempting to queue a duplicate active or completed download."""


def _normalize_url(url: str) -> str:
    return url.strip().rstrip("/")


class JobManager:
    """Manages background video download jobs, SQLite persistence, and progress state."""

    def __init__(
        self,
        download_dir: Path,
        db: Database | None = None,
        cookies_file_path: Path | None = None,
        max_workers: int = 2,
    ) -> None:
        self._db = db
        self._cookies_file_path = cookies_file_path
        saved_dir = db.get_setting("download_dir") if db else None
        self._download_dir = Path(saved_dir) if saved_dir else download_dir
        self._executor = ThreadPoolExecutor(max_workers=4)
        self._active_slots = threading.Semaphore(2)
        self._jobs: dict[str, DownloadJob] = {}
        self._cancelled_ids: set[str] = set()
        self._priority_ids: set[str] = set()
        self._scheduled_timers: dict[str, threading.Timer] = {}
        self._lock = threading.Lock()
        if self._db:
            for job in self._db.load_jobs():
                self._jobs[job.id] = job
            self._seed_default_presets()
            saved_conc = int(self._db.get_setting("max_concurrent") or 2)
            self._active_slots = threading.Semaphore(max(1, min(4, saved_conc)))

    def _seed_default_presets(self) -> None:
        if not self._db or self._db.get_setting("presets_seeded") == "1":
            return
        defaults = [
            DownloadPreset(
                id="preset-1080p",
                name="1080p MP4",
                preset=QualityPreset.P1080,
                embed_metadata=True,
            ),
            DownloadPreset(
                id="preset-mp3",
                name="Music 320k MP3",
                preset=QualityPreset.AUDIO,
                audio_format=AudioFormat.MP3,
                audio_bitrate="320",
                embed_metadata=True,
            ),
            DownloadPreset(
                id="preset-sponsorblock",
                name="Best + SponsorBlock",
                preset=QualityPreset.BEST,
                sponsorblock=True,
                embed_metadata=True,
            ),
        ]
        for p in defaults:
            self._db.save_preset(p)
        self._db.set_setting("presets_seeded", "1")

    def list_presets(self) -> list[DownloadPreset]:
        if not self._db:
            return []
        return self._db.list_presets()

    def create_preset(self, req: PresetCreate) -> DownloadPreset:
        preset = DownloadPreset(
            id=f"preset-{uuid.uuid4().hex[:8]}",
            name=req.name.strip(),
            preset=req.preset,
            audio_format=req.audio_format,
            audio_bitrate=req.audio_bitrate,
            subtitle_lang=req.subtitle_lang,
            embed_subtitles=req.embed_subtitles,
            embed_metadata=req.embed_metadata,
            sponsorblock=req.sponsorblock,
        )
        if self._db:
            self._db.save_preset(preset)
        return preset

    def delete_preset(self, preset_id: str) -> bool:
        if not self._db:
            return False
        return self._db.delete_preset(preset_id)

    def list_subscriptions(self) -> list[Subscription]:
        if not self._db:
            return []
        return self._db.list_subscriptions()

    def create_subscription(self, req: SubscriptionCreate) -> Subscription:
        sub = Subscription(
            id=f"sub-{uuid.uuid4().hex[:8]}",
            name=req.name.strip(),
            url=str(req.url),
            preset=req.preset,
            audio_format=req.audio_format,
            audio_bitrate=req.audio_bitrate,
            check_latest=req.check_latest,
        )
        if self._db:
            self._db.save_subscription(sub)
        return sub

    def update_subscription_stats(
        self, sub: Subscription, last_checked_at: float, last_item_count: int
    ) -> Subscription:
        updated = sub.model_copy(
            update={
                "last_checked_at": last_checked_at,
                "last_item_count": last_item_count,
            }
        )
        if self._db:
            self._db.save_subscription(updated)
        return updated

    def delete_subscription(self, sub_id: str) -> bool:
        if not self._db:
            return False
        return self._db.delete_subscription(sub_id)

    @property
    def download_dir(self) -> Path:
        return self._download_dir

    @property
    def cookies_file_path(self) -> Path | None:
        return self._cookies_file_path

    def set_download_dir(self, new_dir: Path) -> Path:
        new_dir.mkdir(parents=True, exist_ok=True)
        with self._lock:
            self._download_dir = new_dir
        if self._db:
            self._db.set_setting("download_dir", str(new_dir))
        return new_dir

    def get_network_settings(self) -> NetworkSettings:
        if not self._db:
            return NetworkSettings()
        raw_org = self._db.get_setting("folder_organization") or FolderOrganization.FLAT.value
        try:
            folder_org = FolderOrganization(raw_org)
        except ValueError:
            folder_org = FolderOrganization.FLAT
        raw_tpl = self._db.get_setting("filename_template") or FilenameTemplate.TITLE.value
        try:
            filename_tpl = FilenameTemplate(raw_tpl)
        except ValueError:
            filename_tpl = FilenameTemplate.TITLE
        raw_cleanup = self._db.get_setting("auto_cleanup_minutes")
        if raw_cleanup is not None:
            cleanup_mins = max(0, min(10080, int(raw_cleanup or 0)))
        else:
            from app.core.config import settings
            cleanup_mins = 60 if settings.server_mode else 0
        return NetworkSettings(
            proxy_url=self._db.get_setting("proxy_url") or "",
            cookies_browser=self._db.get_setting("cookies_browser") or "",
            rate_limit_mbps=float(self._db.get_setting("rate_limit_mbps") or 0.0),
            folder_organization=folder_org,
            filename_template=filename_tpl,
            max_concurrent=max(1, min(4, int(self._db.get_setting("max_concurrent") or 2))),
            auto_retry=(self._db.get_setting("auto_retry") or "1") == "1",
            auto_check_hours=max(0, min(168, int(self._db.get_setting("auto_check_hours") or 0))),
            auto_cleanup_minutes=cleanup_mins,
        )

    def set_network_settings(self, net: NetworkSettings) -> NetworkSettings:
        clamped_conc = max(1, min(4, net.max_concurrent))
        clamped_hours = max(0, min(168, net.auto_check_hours))
        clamped_cleanup = max(0, min(10080, net.auto_cleanup_minutes))
        if self._db:
            self._db.set_setting("proxy_url", net.proxy_url.strip())
            self._db.set_setting("cookies_browser", net.cookies_browser.strip())
            self._db.set_setting("rate_limit_mbps", str(max(0.0, net.rate_limit_mbps)))
            self._db.set_setting("folder_organization", net.folder_organization.value)
            self._db.set_setting("filename_template", net.filename_template.value)
            self._db.set_setting("max_concurrent", str(clamped_conc))
            self._db.set_setting("auto_retry", "1" if net.auto_retry else "0")
            self._db.set_setting("auto_check_hours", str(clamped_hours))
            self._db.set_setting("auto_cleanup_minutes", str(clamped_cleanup))
        with self._lock:
            self._active_slots = threading.Semaphore(clamped_conc)
        return self.get_network_settings()

    def cleanup_expired_files(self) -> int:
        """Delete files inside download_dir older than auto_cleanup_minutes (when > 0)."""
        net = self.get_network_settings()
        if net.auto_cleanup_minutes <= 0:
            return 0
        cutoff = time.time() - (net.auto_cleanup_minutes * 60)
        base_dir = self._download_dir.resolve()
        if not base_dir.exists():
            return 0
        with self._lock:
            active_paths = {
                str(Path(j.filename).resolve())
                for j in self._jobs.values()
                if j.filename
                and j.status in (DownloadStatus.QUEUED, DownloadStatus.DOWNLOADING, DownloadStatus.PROCESSING)
            }
        removed = 0
        for p in base_dir.rglob("*"):
            if not p.is_file():
                continue
            try:
                resolved = p.resolve()
                if not resolved.is_relative_to(base_dir):
                    continue
                if str(resolved) in active_paths:
                    continue
                if resolved.stat().st_mtime < cutoff:
                    resolved.unlink(missing_ok=True)
                    removed += 1
            except OSError:
                continue
        return removed

    def find_duplicate(
        self, req: DownloadRequest, owner_id: str | None = None
    ) -> DownloadJob | None:
        target_url = _normalize_url(str(req.url))
        with self._lock:
            for job in self._jobs.values():
                if owner_id is not None and job.owner_id != owner_id:
                    continue
                if _normalize_url(job.url) != target_url:
                    continue
                if job.preset != req.preset or job.format_id != req.format_id:
                    continue
                if req.preset == QualityPreset.AUDIO and job.audio_format != req.audio_format:
                    continue
                if job.subtitle_lang != req.subtitle_lang:
                    continue
                if job.status in (
                    DownloadStatus.QUEUED,
                    DownloadStatus.DOWNLOADING,
                    DownloadStatus.PROCESSING,
                ):
                    return job.model_copy()
                if job.status == DownloadStatus.COMPLETED:
                    if not job.filename or Path(job.filename).exists():
                        return job.model_copy()
        return None

    def create_job(
        self, req: DownloadRequest, owner_id: str | None = None
    ) -> DownloadJob:
        if not req.force:
            duplicate = self.find_duplicate(req, owner_id=owner_id)
            if duplicate:
                state = "already downloading" if duplicate.status != DownloadStatus.COMPLETED else "already downloaded"
                raise DuplicateDownloadError(
                    f"This media is {state} ({duplicate.title or duplicate.url})."
                )
        now = time.time()
        is_scheduled = req.scheduled_for is not None and req.scheduled_for > now + 1.0
        sched_label = (
            f"Scheduled {datetime.fromtimestamp(req.scheduled_for).strftime('%H:%M')}"
            if is_scheduled and req.scheduled_for is not None
            else None
        )
        job_id = uuid.uuid4().hex[:12]
        job = DownloadJob(
            id=job_id,
            url=str(req.url),
            preset=req.preset,
            format_id=req.format_id,
            audio_format=req.audio_format,
            audio_bitrate=req.audio_bitrate,
            subtitle_lang=req.subtitle_lang,
            embed_subtitles=req.embed_subtitles,
            embed_metadata=req.embed_metadata,
            clip_start=req.clip_start,
            clip_end=req.clip_end,
            sponsorblock=req.sponsorblock,
            status=DownloadStatus.QUEUED,
            eta=sched_label,
            scheduled_for=req.scheduled_for if is_scheduled else None,
            owner_id=owner_id,
        )
        with self._lock:
            self._jobs[job_id] = job
            if is_scheduled and req.scheduled_for is not None:
                delay = max(1.0, req.scheduled_for - now)
                timer = threading.Timer(delay, self._trigger_scheduled_job, args=(job_id,))
                timer.daemon = True
                self._scheduled_timers[job_id] = timer
                timer.start()
        if self._db:
            self._db.upsert_job(job)
        if not is_scheduled:
            self._executor.submit(self._run_job, job_id)
        return job

    def _trigger_scheduled_job(self, job_id: str) -> None:
        with self._lock:
            self._scheduled_timers.pop(job_id, None)
            job = self._jobs.get(job_id)
            if not job or job_id in self._cancelled_ids or job.status != DownloadStatus.QUEUED:
                return
            job.scheduled_for = None
            job.eta = None
        self._executor.submit(self._run_job, job_id)

    def convert_job(
        self, job_id: str, mode: str, owner_id: str | None = None
    ) -> DownloadJob:
        source_job = self.get_job(job_id, owner_id=owner_id)
        if not source_job or source_job.status != DownloadStatus.COMPLETED or not source_job.filename:
            raise ValueError("Only completed downloads with a local file can be converted.")
        src_path = Path(source_job.filename).resolve()
        base_dir = self._download_dir.resolve()
        if not src_path.is_file() or not src_path.is_relative_to(base_dir):
            raise FileNotFoundError("Source media file is not available in the download folder.")

        new_id = uuid.uuid4().hex[:12]
        label = "MP3 Audio" if mode == "mp3" else "Compressed MP4"
        new_job = DownloadJob(
            id=new_id,
            url=source_job.url,
            title=f"{source_job.title or src_path.stem} ({label})",
            platform=source_job.platform,
            preset=QualityPreset.AUDIO if mode == "mp3" else source_job.preset,
            audio_format=AudioFormat.MP3,
            status=DownloadStatus.PROCESSING,
            progress=10.0,
            owner_id=owner_id if owner_id is not None else source_job.owner_id,
        )
        with self._lock:
            self._jobs[new_id] = new_job
        if self._db:
            self._db.upsert_job(new_job)
        self._executor.submit(self._run_convert_job, new_id, src_path, mode)
        return new_job

    def _run_convert_job(self, job_id: str, src_path: Path, mode: str) -> None:
        with self._active_slots:
            try:
                out_path = convert_local_media(src_path, mode)
                size = out_path.stat().st_size if out_path.exists() else None
                self._update_job(
                    job_id,
                    status=DownloadStatus.COMPLETED,
                    progress=100.0,
                    speed=None,
                    eta=None,
                    downloaded_bytes=size,
                    total_bytes=size,
                    filename=str(out_path),
                )
            except Exception as exc:
                logger.exception("Conversion failed for job %s", job_id)
                self._update_job(
                    job_id,
                    status=DownloadStatus.FAILED,
                    speed=None,
                    eta=None,
                    error=str(exc),
                )

    def get_job(self, job_id: str, owner_id: str | None = None) -> DownloadJob | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return None
            if owner_id is not None and job.owner_id != owner_id:
                return None
            return job.model_copy()

    def list_jobs(self, owner_id: str | None = None) -> list[DownloadJob]:
        with self._lock:
            return [
                job.model_copy()
                for job in reversed(list(self._jobs.values()))
                if owner_id is None or job.owner_id == owner_id
            ]

    def cancel_job(
        self, job_id: str, owner_id: str | None = None
    ) -> DownloadJob | None:
        snapshot: DownloadJob | None = None
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or (owner_id is not None and job.owner_id != owner_id):
                return None
            timer = self._scheduled_timers.pop(job_id, None)
            if timer:
                timer.cancel()
            self._priority_ids.discard(job_id)
            if job.status in (DownloadStatus.QUEUED, DownloadStatus.DOWNLOADING, DownloadStatus.PROCESSING):
                self._cancelled_ids.add(job_id)
                job.status = DownloadStatus.CANCELLED
                job.speed = None
                job.eta = None
            snapshot = job.model_copy()
        if self._db and snapshot:
            self._db.upsert_job(snapshot)
        return snapshot

    def prioritize_job(
        self, job_id: str, owner_id: str | None = None
    ) -> DownloadJob | None:
        """Move a queued job to the front of the queue so it runs next."""
        snapshot: DownloadJob | None = None
        should_submit = False
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or (owner_id is not None and job.owner_id != owner_id):
                return None
            if job.status != DownloadStatus.QUEUED:
                return job.model_copy()
            self._priority_ids.add(job_id)
            self._jobs[job_id] = self._jobs.pop(job_id)
            job.eta = "Priority (Next)"
            timer = self._scheduled_timers.pop(job_id, None)
            if timer:
                timer.cancel()
                job.scheduled_for = None
                should_submit = True
            snapshot = job.model_copy()
        if self._db and snapshot:
            self._db.upsert_job(snapshot)
        if should_submit:
            self._executor.submit(self._run_job, job_id)
        return snapshot

    def retry_job(
        self, job_id: str, owner_id: str | None = None
    ) -> DownloadJob | None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or (owner_id is not None and job.owner_id != owner_id):
                return None
            timer = self._scheduled_timers.pop(job_id, None)
            if timer:
                timer.cancel()
            if job.status in (DownloadStatus.QUEUED, DownloadStatus.DOWNLOADING, DownloadStatus.PROCESSING):
                return job.model_copy()
            self._cancelled_ids.discard(job_id)
            job.status = DownloadStatus.QUEUED
            job.progress = 0.0
            job.speed = None
            job.eta = None
            job.downloaded_bytes = None
            job.total_bytes = None
            job.filename = None
            job.error = None
            snapshot = job.model_copy()
        if self._db:
            self._db.upsert_job(snapshot)
        self._executor.submit(self._run_job, job_id)
        return snapshot

    def _safe_unlink_file(self, filename: str | None) -> None:
        if not filename:
            return
        try:
            target = Path(filename).resolve()
            base = self._download_dir.resolve()
            if target.is_file() and target.is_relative_to(base):
                target.unlink(missing_ok=True)
        except Exception:
            logger.warning("Could not delete file on disk: %s", filename)

    def delete_job(
        self, job_id: str, delete_file: bool = False, owner_id: str | None = None
    ) -> bool:
        filename: str | None = None
        with self._lock:
            existing = self._jobs.get(job_id)
            if not existing or (owner_id is not None and existing.owner_id != owner_id):
                return False
            timer = self._scheduled_timers.pop(job_id, None)
            if timer:
                timer.cancel()
            self._cancelled_ids.discard(job_id)
            job = self._jobs.pop(job_id, None)
            removed = job is not None
            if job:
                filename = job.filename
        if removed and self._db:
            self._db.delete_job(job_id)
        if removed and delete_file:
            self._safe_unlink_file(filename)
        return removed

    def delete_jobs(
        self, job_ids: list[str], delete_files: bool = False, owner_id: str | None = None
    ) -> int:
        removed = 0
        deleted_ids: list[str] = []
        filenames: list[str | None] = []
        with self._lock:
            for job_id in job_ids:
                existing = self._jobs.get(job_id)
                if not existing or (owner_id is not None and existing.owner_id != owner_id):
                    continue
                self._cancelled_ids.discard(job_id)
                job = self._jobs.pop(job_id, None)
                if job is not None:
                    removed += 1
                    deleted_ids.append(job_id)
                    filenames.append(job.filename)
        if self._db:
            for job_id in deleted_ids:
                self._db.delete_job(job_id)
        if delete_files:
            for fname in filenames:
                self._safe_unlink_file(fname)
        return removed

    def clear_finished(self, owner_id: str | None = None) -> int:
        with self._lock:
            to_remove = [
                jid
                for jid, job in self._jobs.items()
                if (owner_id is None or job.owner_id == owner_id)
                and job.status in (DownloadStatus.COMPLETED, DownloadStatus.FAILED, DownloadStatus.CANCELLED)
            ]
            for jid in to_remove:
                self._jobs.pop(jid, None)
                self._cancelled_ids.discard(jid)
        if to_remove and self._db:
            if owner_id is None:
                self._db.delete_finished_jobs()
            else:
                for jid in to_remove:
                    self._db.delete_job(jid)
        return len(to_remove)

    def _update_job(self, job_id: str, persist: bool = False, **fields: Any) -> None:
        snapshot: DownloadJob | None = None
        with self._lock:
            timer = self._scheduled_timers.pop(job_id, None)
            if timer:
                timer.cancel()
            job = self._jobs.get(job_id)
            if not job:
                return
            for key, value in fields.items():
                setattr(job, key, value)
            if persist:
                snapshot = job.model_copy()
        if persist and self._db and snapshot:
            self._db.upsert_job(snapshot)

    def _run_job(self, job_id: str) -> None:
        job = self.get_job(job_id)
        if not job:
            return

        while True:
            with self._lock:
                if job_id in self._cancelled_ids:
                    return
                if not self._priority_ids or job_id in self._priority_ids:
                    break
            time.sleep(0.15)

        with self._active_slots:
            with self._lock:
                self._priority_ids.discard(job_id)
                if job_id in self._cancelled_ids:
                    return

            self._update_job(job_id, status=DownloadStatus.DOWNLOADING, progress=0.0)

            def progress_hook(d: dict[str, Any]) -> None:
                with self._lock:
                    if job_id in self._cancelled_ids:
                        raise DownloadCancelledError("Download cancelled by user.")
                status = d.get("status")
                if status == "downloading":
                    downloaded = d.get("downloaded_bytes") or 0
                    total = d.get("total_bytes") or d.get("total_bytes_estimate")
                    pct = round((downloaded / total) * 100, 1) if total else 0.0
                    self._update_job(
                        job_id,
                        status=DownloadStatus.DOWNLOADING,
                        progress=min(pct, 99.9),
                        downloaded_bytes=int(downloaded),
                        total_bytes=int(total) if total else None,
                        speed=_format_speed(d.get("speed")),
                        eta=_format_eta(d.get("eta")),
                    )
                elif status == "finished":
                    self._update_job(
                        job_id,
                        status=DownloadStatus.PROCESSING,
                        progress=99.9,
                        speed=None,
                        eta="0:00",
                    )

            net = self.get_network_settings()
            attempts = 2 if net.auto_retry else 1
            last_exc: Exception | None = None

            for attempt in range(attempts):
                try:
                    if job.preset == QualityPreset.IMAGE:
                        result = download_image(
                            url=job.url,
                            download_dir=self._download_dir,
                            progress_hook=progress_hook,
                            folder_organization=net.folder_organization.value,
                        )
                    elif job.preset in (QualityPreset.SUBTITLES, QualityPreset.TRANSCRIPT):
                        result = download_subtitles_only(
                            url=job.url,
                            download_dir=self._download_dir,
                            subtitle_lang=job.subtitle_lang,
                            as_text=(job.preset == QualityPreset.TRANSCRIPT),
                            proxy_url=net.proxy_url,
                            cookies_browser=net.cookies_browser,
                            cookies_file=self._cookies_file_path,
                            folder_organization=net.folder_organization,
                            filename_template=net.filename_template,
                        )
                    else:
                        result = download_video(
                            url=job.url,
                            download_dir=self._download_dir,
                            preset=job.preset,
                            format_id=job.format_id,
                            progress_hook=progress_hook,
                            audio_format=job.audio_format,
                            audio_bitrate=job.audio_bitrate,
                            subtitle_lang=job.subtitle_lang,
                            embed_subtitles=job.embed_subtitles,
                            embed_metadata=job.embed_metadata,
                            clip_start=job.clip_start,
                            clip_end=job.clip_end,
                            sponsorblock=job.sponsorblock,
                            proxy_url=net.proxy_url,
                            cookies_browser=net.cookies_browser,
                            cookies_file=self._cookies_file_path,
                            rate_limit_mbps=net.rate_limit_mbps,
                            folder_organization=net.folder_organization,
                            filename_template=net.filename_template,
                        )
                    self._update_job(
                        job_id,
                        persist=True,
                        status=DownloadStatus.COMPLETED,
                        progress=100.0,
                        title=result.get("title"),
                        platform=result.get("platform"),
                        filename=result.get("filename"),
                        speed=None,
                        eta=None,
                    )
                    return
                except DownloadCancelledError:
                    self._update_job(
                        job_id,
                        persist=True,
                        status=DownloadStatus.CANCELLED,
                        speed=None,
                        eta=None,
                    )
                    return
                except Exception as exc:
                    last_exc = exc
                    if attempt + 1 < attempts:
                        logger.warning("Retrying job %s after error: %s", job_id, exc)
                        time.sleep(1.5)
                        continue

            logger.exception("Download failed for job %s", job_id, exc_info=last_exc)
            self._update_job(
                job_id,
                persist=True,
                status=DownloadStatus.FAILED,
                error=str(last_exc),
                speed=None,
                eta=None,
            )
