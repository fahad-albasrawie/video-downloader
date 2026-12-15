import asyncio
from collections import defaultdict
import json
from pathlib import Path
import platform
import socket
import subprocess
import threading
import time

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, StreamingResponse

from app.core.config import settings
from app.core.database import Database
from app.models.schemas import (
    BatchDownloadRequest,
    ConvertRequest,
    DownloadJob,
    DownloadPreset,
    DownloadRequest,
    DownloadStatus,
    InspectRequest,
    NetworkSettings,
    PresetCreate,
    Subscription,
    SubscriptionCreate,
    VideoMetadata,
)
from app.services.downloader import inspect_url
from app.services.job_manager import DuplicateDownloadError, JobManager

router = APIRouter(prefix=settings.api_prefix, tags=["downloads"])
db = Database(settings.db_path)
job_manager = JobManager(
    download_dir=settings.download_dir,
    db=db,
    cookies_file_path=settings.cookies_file_path,
)


_rate_lock = threading.Lock()
_rate_hits: dict[str, list[float]] = defaultdict(list)
SERVER_RATE_LIMIT_PER_MIN = 25


def _owner_id(request: Request) -> str | None:
    """In server_mode, scope download jobs strictly to the caller's HttpOnly session cookie."""
    if not settings.server_mode:
        return None
    return getattr(request.state, "session_id", None) or request.cookies.get("vd_session") or "anon"


def _check_rate_limit(request: Request) -> None:
    """Enforce per-IP sliding-window rate limiting when running in public server_mode."""
    if not settings.server_mode:
        return
    forwarded = request.headers.get("x-forwarded-for")
    client_ip = (forwarded.split(",")[0].strip() if forwarded else None) or (
        request.client.host if request.client else "unknown"
    )
    now = time.time()
    cutoff = now - 60.0
    with _rate_lock:
        recent = [t for t in _rate_hits[client_ip] if t > cutoff]
        if len(recent) >= SERVER_RATE_LIMIT_PER_MIN:
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please wait a minute before trying again.",
            )
        recent.append(now)
        _rate_hits[client_ip] = recent


@router.post("/inspect", response_model=VideoMetadata)
def inspect_video(req: InspectRequest, request: Request) -> VideoMetadata:
    """Extract metadata and available formats for a video, image, or playlist URL."""
    _check_rate_limit(request)
    try:
        net = job_manager.get_network_settings()
        return inspect_url(
            str(req.url),
            include_playlist=req.include_playlist,
            proxy_url=net.proxy_url,
            cookies_browser=net.cookies_browser,
            cookies_file=job_manager.cookies_file_path,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/downloads", response_model=DownloadJob, status_code=202)
def start_download(req: DownloadRequest, request: Request) -> DownloadJob:
    """Queue a new single-video or image download job (rejects duplicates unless force=true)."""
    _check_rate_limit(request)
    try:
        return job_manager.create_job(req, owner_id=_owner_id(request))
    except DuplicateDownloadError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/downloads/batch", status_code=202)
def start_batch_download(req: BatchDownloadRequest, request: Request) -> dict[str, object]:
    """Queue multiple selected items (e.g. from a playlist), skipping duplicates."""
    _check_rate_limit(request)
    owner = _owner_id(request)
    queued: list[DownloadJob] = []
    skipped = 0
    for item_url in req.urls:
        single = DownloadRequest(
            url=item_url,
            preset=req.preset,
            audio_format=req.audio_format,
            audio_bitrate=req.audio_bitrate,
            subtitle_lang=req.subtitle_lang,
            embed_subtitles=req.embed_subtitles,
            embed_metadata=req.embed_metadata,
        )
        try:
            queued.append(job_manager.create_job(single, owner_id=owner))
        except DuplicateDownloadError:
            skipped += 1
    return {"queued": queued, "skipped_duplicates": skipped}


@router.get("/downloads", response_model=list[DownloadJob])
def list_downloads(request: Request) -> list[DownloadJob]:
    """List all download jobs (newest first)."""
    return job_manager.list_jobs(owner_id=_owner_id(request))


@router.get("/downloads/{job_id}", response_model=DownloadJob)
def get_download(job_id: str, request: Request) -> DownloadJob:
    """Get current status of a specific download job."""
    job = job_manager.get_job(job_id, owner_id=_owner_id(request))
    if not job:
        raise HTTPException(status_code=404, detail="Download job not found")
    return job


@router.get("/downloads/{job_id}/events")
async def stream_download_events(job_id: str, request: Request):
    """Stream real-time download job progress via Server-Sent Events (SSE)."""
    owner = _owner_id(request)
    if not job_manager.get_job(job_id, owner_id=owner):
        raise HTTPException(status_code=404, detail="Download job not found")

    async def event_generator():
        while True:
            job = job_manager.get_job(job_id, owner_id=owner)
            if not job:
                break
            payload = json.dumps(job.model_dump())
            yield f"data: {payload}\n\n"
            if job.status in (
                DownloadStatus.COMPLETED,
                DownloadStatus.FAILED,
                DownloadStatus.CANCELLED,
            ):
                break
            await asyncio.sleep(0.4)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        },
    )


@router.post("/downloads/{job_id}/cancel", response_model=DownloadJob)
def cancel_download(job_id: str, request: Request) -> DownloadJob:
    """Cancel an active or queued download job."""
    job = job_manager.cancel_job(job_id, owner_id=_owner_id(request))
    if not job:
        raise HTTPException(status_code=404, detail="Download job not found")
    return job


@router.post("/downloads/{job_id}/retry", response_model=DownloadJob, status_code=202)
def retry_download(job_id: str, request: Request) -> DownloadJob:
    """Re-queue a failed or cancelled download job."""
    job = job_manager.retry_job(job_id, owner_id=_owner_id(request))
    if not job:
        raise HTTPException(status_code=404, detail="Download job not found")
    return job


@router.get("/downloads/{job_id}/file")
def download_file(job_id: str, request: Request, inline: bool = False):
    """Serve the downloaded file as an attachment or inline for Quick Look preview."""
    job = job_manager.get_job(job_id, owner_id=_owner_id(request))
    if not job:
        raise HTTPException(status_code=404, detail="Download job not found")
    if not job.filename or not Path(job.filename).is_file():
        raise HTTPException(status_code=404, detail="Downloaded file not found on disk")
    path = Path(job.filename)
    disposition = "inline" if inline else "attachment"
    return FileResponse(
        path=path,
        filename=path.name,
        content_disposition_type=disposition,
    )


@router.post("/downloads/{job_id}/reveal")
def reveal_file(job_id: str) -> dict[str, str]:
    """Reveal the downloaded file in the host OS file explorer (Finder/Explorer)."""
    if settings.server_mode:
        raise HTTPException(
            status_code=400,
            detail="Reveal in Folder is only available when running locally on a desktop.",
        )
    job = job_manager.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Download job not found")
    if not job.filename:
        raise HTTPException(status_code=400, detail="File path not available")
    path = Path(job.filename)
    if not path.exists():
        raise HTTPException(status_code=404, detail="Downloaded file not found on disk")

    system = platform.system()
    if system == "Windows":
        subprocess.Popen(["explorer", "/select,", str(path)])
    elif system == "Darwin":
        subprocess.Popen(["open", "-R", str(path)])
    else:
        subprocess.Popen(["xdg-open", str(path.parent)])

    return {"status": "ok"}


@router.post("/downloads/{job_id}/prioritize", response_model=DownloadJob)
def prioritize_download(job_id: str, request: Request) -> DownloadJob:
    """Move a queued download to the front of the queue."""
    job = job_manager.prioritize_job(job_id, owner_id=_owner_id(request))
    if not job:
        raise HTTPException(status_code=404, detail="Download job not found")
    return job


@router.delete("/downloads/completed")
def clear_completed_downloads(request: Request) -> dict[str, int]:
    """Remove all completed, failed, and cancelled jobs from the list."""
    removed = job_manager.clear_finished(owner_id=_owner_id(request))
    return {"removed": removed}


@router.post("/downloads/bulk-delete")
def bulk_delete_downloads(payload: dict[str, object], request: Request) -> dict[str, int]:
    """Remove multiple download job entries in one request."""
    raw_ids = payload.get("ids") or []
    ids = [str(i) for i in raw_ids] if isinstance(raw_ids, list) else []
    delete_files = bool(payload.get("delete_files", False))
    removed = job_manager.delete_jobs(ids, delete_files=delete_files, owner_id=_owner_id(request))
    return {"removed": removed}


@router.delete("/downloads/{job_id}")
def delete_download(job_id: str, request: Request, delete_file: bool = False) -> dict[str, str]:
    """Remove a download job entry from the list (and optionally delete file on disk)."""
    if not job_manager.delete_job(job_id, delete_file=delete_file, owner_id=_owner_id(request)):
        raise HTTPException(status_code=404, detail="Download job not found")
    return {"status": "deleted"}


@router.put("/system/download-dir")
def update_download_dir(payload: dict[str, str]) -> dict[str, str]:
    """Update the active download folder on the host machine."""
    raw_path = (payload.get("download_dir") or "").strip()
    if not raw_path:
        raise HTTPException(status_code=400, detail="download_dir cannot be empty")
    try:
        target = Path(raw_path).expanduser().resolve()
        updated = job_manager.set_download_dir(target)
        settings.download_dir = updated
        return {"download_dir": str(updated)}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid folder path: {exc}") from exc


@router.post("/system/choose-folder")
def choose_download_folder() -> dict[str, str | None]:
    """Open native OS folder picker dialog on the host computer."""
    if settings.server_mode:
        raise HTTPException(
            status_code=400,
            detail="Folder picker is disabled in cloud server mode.",
        )
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        selected = filedialog.askdirectory(
            initialdir=str(job_manager.download_dir),
            title="Choose Download Folder",
        )
        root.destroy()
        if not selected:
            return {"download_dir": None}
        updated = job_manager.set_download_dir(Path(selected).resolve())
        settings.download_dir = updated
        return {"download_dir": str(updated)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Folder picker unavailable: {exc}") from exc


@router.get("/system/network", response_model=NetworkSettings)
def get_network_settings() -> NetworkSettings:
    """Get persisted proxy, browser cookies, and speed limit settings."""
    return job_manager.get_network_settings()


@router.get("/system/cookies-file")
def get_cookies_file_status() -> dict[str, object]:
    """Check whether a custom Netscape cookies.txt file is loaded."""
    cpath = job_manager.cookies_file_path
    loaded = bool(cpath and cpath.is_file() and cpath.stat().st_size > 0)
    return {"loaded": loaded, "size_bytes": cpath.stat().st_size if loaded and cpath else 0}


@router.post("/system/cookies-file")
def upload_cookies_file(payload: dict[str, str]) -> dict[str, object]:
    """Save a Netscape cookies.txt payload securely for yt-dlp authentication."""
    content = (payload.get("content") or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Cookies content cannot be empty.")
    if len(content.encode("utf-8")) > 2 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="cookies.txt exceeds 2 MB limit.")
    cpath = job_manager.cookies_file_path
    if not cpath:
        raise HTTPException(status_code=500, detail="Cookies path not configured.")
    cpath.parent.mkdir(parents=True, exist_ok=True)
    cpath.write_text(content + "\n", encoding="utf-8")
    return {"loaded": True, "size_bytes": cpath.stat().st_size}


@router.delete("/system/cookies-file")
def delete_cookies_file() -> dict[str, bool]:
    """Remove the stored cookies.txt file."""
    cpath = job_manager.cookies_file_path
    if cpath and cpath.exists():
        cpath.unlink()
    return {"loaded": False}


@router.get("/system/export")
def export_backup(request: Request) -> Response:
    """Export presets, subscriptions, settings, and download history as JSON."""
    payload = {
        "exported_at": __import__("time").time(),
        "settings": {
            "download_dir": str(job_manager.download_dir),
            **job_manager.get_network_settings().model_dump(),
        },
        "presets": [p.model_dump() for p in job_manager.list_presets()],
        "subscriptions": [s.model_dump() for s in job_manager.list_subscriptions()],
        "downloads": [j.model_dump() for j in job_manager.list_jobs(owner_id=_owner_id(request))],
    }
    return Response(
        content=json.dumps(payload, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="video-downloader-backup.json"'},
    )


@router.put("/system/network", response_model=NetworkSettings)
def update_network_settings(net: NetworkSettings) -> NetworkSettings:
    """Update persisted proxy, browser cookies, speed limit, and folder layout."""
    return job_manager.set_network_settings(net)


@router.get("/presets", response_model=list[DownloadPreset])
def list_presets() -> list[DownloadPreset]:
    """List saved quality presets."""
    return job_manager.list_presets()


@router.post("/presets", response_model=DownloadPreset, status_code=201)
def create_preset(req: PresetCreate) -> DownloadPreset:
    """Save a new quality preset."""
    return job_manager.create_preset(req)


@router.delete("/presets/{preset_id}")
def delete_preset(preset_id: str) -> dict[str, str]:
    """Delete a saved quality preset."""
    if not job_manager.delete_preset(preset_id):
        raise HTTPException(status_code=404, detail="Preset not found")
    return {"status": "deleted"}


def _check_single_subscription(sub: Subscription) -> dict[str, object]:
    import time

    net = job_manager.get_network_settings()
    meta = inspect_url(
        sub.url,
        include_playlist=True,
        proxy_url=net.proxy_url,
        cookies_browser=net.cookies_browser,
        cookies_file=job_manager.cookies_file_path,
    )
    items = meta.playlist_items[: sub.check_latest] if meta.playlist_items else []
    queued: list[DownloadJob] = []
    skipped = 0
    for item in items:
        try:
            req = DownloadRequest(
                url=item.url,  # type: ignore[arg-type]
                preset=sub.preset,
                audio_format=sub.audio_format,
                audio_bitrate=sub.audio_bitrate,
            )
            queued.append(job_manager.create_job(req))
        except DuplicateDownloadError:
            skipped += 1
    updated_sub = job_manager.update_subscription_stats(
        sub, last_checked_at=time.time(), last_item_count=len(meta.playlist_items)
    )
    return {
        "subscription": updated_sub,
        "queued": queued,
        "skipped_duplicates": skipped,
    }


@router.get("/subscriptions", response_model=list[Subscription])
def list_subscriptions() -> list[Subscription]:
    """List all followed channels and playlists."""
    return job_manager.list_subscriptions()


@router.post("/subscriptions", response_model=Subscription, status_code=201)
def create_subscription(req: SubscriptionCreate) -> Subscription:
    """Subscribe to a channel or playlist URL."""
    return job_manager.create_subscription(req)


@router.delete("/subscriptions/{sub_id}")
def delete_subscription(sub_id: str) -> dict[str, str]:
    """Unsubscribe from a channel or playlist."""
    if not job_manager.delete_subscription(sub_id):
        raise HTTPException(status_code=404, detail="Subscription not found")
    return {"status": "deleted"}


@router.post("/subscriptions/{sub_id}/check")
def check_subscription(sub_id: str) -> dict[str, object]:
    """Check a single subscription for new videos and queue non-duplicates."""
    sub = next((s for s in job_manager.list_subscriptions() if s.id == sub_id), None)
    if not sub:
        raise HTTPException(status_code=404, detail="Subscription not found")
    try:
        return _check_single_subscription(sub)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/subscriptions/check-all")
def check_all_subscriptions() -> dict[str, object]:
    """Check all subscriptions for new videos."""
    subs = job_manager.list_subscriptions()
    total_queued: list[DownloadJob] = []
    total_skipped = 0
    errors: list[str] = []
    for sub in subs:
        try:
            res = _check_single_subscription(sub)
            total_queued.extend(res["queued"])  # type: ignore[arg-type]
            total_skipped += int(res["skipped_duplicates"])  # type: ignore[arg-type]
        except Exception as exc:
            errors.append(f"{sub.name}: {exc}")
    return {
        "checked": len(subs),
        "queued": total_queued,
        "skipped_duplicates": total_skipped,
        "errors": errors,
    }


@router.post("/system/update-engine")
def update_ytdlp_engine() -> dict[str, str]:
    """Upgrade yt-dlp in the current Python environment."""
    import importlib
    import sys
    import yt_dlp

    result = subprocess.run(
        [sys.executable, "-m", "pip", "install", "--upgrade", "yt-dlp"],
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )
    if result.returncode != 0:
        raise HTTPException(
            status_code=500,
            detail=result.stderr.strip() or "Failed to update yt-dlp.",
        )
    importlib.reload(yt_dlp.version)
    new_ver = getattr(yt_dlp.version, "__version__", "updated")
    return {"status": "ok", "yt_dlp_version": new_ver}


@router.post("/downloads/{job_id}/convert", response_model=DownloadJob, status_code=202)
def convert_download_media(job_id: str, req: ConvertRequest, request: Request) -> DownloadJob:
    """Convert or compress an already-downloaded media file using local FFmpeg."""
    try:
        return job_manager.convert_job(job_id, req.mode, owner_id=_owner_id(request))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/system/lan-url")
def get_lan_ip() -> dict[str, str]:
    """Detect the host machine's local Wi-Fi/LAN IPv4 address for phone QR sharing."""
    lan_ip = "127.0.0.1"
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            lan_ip = s.getsockname()[0]
    except OSError:
        pass
    return {"ip": lan_ip}


@router.post("/system/import")
def import_backup(payload: dict[str, object]) -> dict[str, int]:
    """Restore presets, subscriptions, and download history from an exported JSON backup."""
    existing_presets = {p.name.lower() for p in job_manager.list_presets()}
    existing_subs = {s.url.strip().rstrip("/") for s in job_manager.list_subscriptions()}
    existing_job_ids = {j.id for j in job_manager.list_jobs()}

    imported_presets = 0
    raw_presets = payload.get("presets")
    if isinstance(raw_presets, list):
        for item in raw_presets:
            if not isinstance(item, dict):
                continue
            try:
                p = DownloadPreset(**item)
                if p.name.lower() in existing_presets:
                    continue
                db.save_preset(p)
                existing_presets.add(p.name.lower())
                imported_presets += 1
            except Exception:
                continue

    imported_subs = 0
    raw_subs = payload.get("subscriptions")
    if isinstance(raw_subs, list):
        for item in raw_subs:
            if not isinstance(item, dict):
                continue
            try:
                sub = Subscription(**item)
                norm = sub.url.strip().rstrip("/")
                if norm in existing_subs:
                    continue
                db.save_subscription(sub)
                existing_subs.add(norm)
                imported_subs += 1
            except Exception:
                continue

    imported_downloads = 0
    raw_downloads = payload.get("downloads")
    if isinstance(raw_downloads, list):
        for item in raw_downloads:
            if not isinstance(item, dict):
                continue
            try:
                job = DownloadJob(**item)
                if job.id in existing_job_ids:
                    continue
                with job_manager._lock:
                    job_manager._jobs[job.id] = job
                db.upsert_job(job)
                existing_job_ids.add(job.id)
                imported_downloads += 1
            except Exception:
                continue

    return {
        "imported_presets": imported_presets,
        "imported_subscriptions": imported_subs,
        "imported_downloads": imported_downloads,
    }


def auto_check_due_subscriptions() -> int:
    """Check any subscriptions due based on auto_check_hours setting."""
    import time

    net = job_manager.get_network_settings()
    if net.auto_check_hours <= 0:
        return 0
    interval_secs = net.auto_check_hours * 3600
    now = time.time()
    checked = 0
    for sub in job_manager.list_subscriptions():
        if sub.last_checked_at is None or (now - sub.last_checked_at) >= interval_secs:
            try:
                _check_single_subscription(sub)
                checked += 1
            except Exception:
                continue
    return checked
