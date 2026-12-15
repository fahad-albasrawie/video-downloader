from pathlib import Path
import sqlite3
import threading
import time

from app.models.schemas import (
    AudioFormat,
    DownloadJob,
    DownloadPreset,
    DownloadStatus,
    QualityPreset,
    Subscription,
)


class Database:
    """Lightweight SQLite store for download jobs and user settings."""

    def __init__(self, db_path: Path) -> None:
        self._db_path = db_path
        self._db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    url TEXT NOT NULL,
                    title TEXT,
                    platform TEXT,
                    preset TEXT NOT NULL,
                    format_id TEXT,
                    audio_format TEXT NOT NULL DEFAULT 'mp3',
                    audio_bitrate TEXT NOT NULL DEFAULT '192',
                    subtitle_lang TEXT,
                    embed_subtitles INTEGER NOT NULL DEFAULT 1,
                    embed_metadata INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL,
                    progress REAL NOT NULL DEFAULT 0.0,
                    filename TEXT,
                    error TEXT,
                    owner_id TEXT,
                    created_at REAL NOT NULL
                )
                """
            )
            cols = {
                row["name"]
                for row in conn.execute("PRAGMA table_info(jobs)").fetchall()
            }
            if "owner_id" not in cols:
                conn.execute("ALTER TABLE jobs ADD COLUMN owner_id TEXT")
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS presets (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    preset TEXT NOT NULL,
                    audio_format TEXT NOT NULL DEFAULT 'mp3',
                    audio_bitrate TEXT NOT NULL DEFAULT '192',
                    subtitle_lang TEXT,
                    embed_subtitles INTEGER NOT NULL DEFAULT 1,
                    embed_metadata INTEGER NOT NULL DEFAULT 1,
                    sponsorblock INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS subscriptions (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    url TEXT NOT NULL,
                    preset TEXT NOT NULL DEFAULT '1080p',
                    audio_format TEXT NOT NULL DEFAULT 'mp3',
                    audio_bitrate TEXT NOT NULL DEFAULT '192',
                    check_latest INTEGER NOT NULL DEFAULT 10,
                    last_checked_at REAL,
                    last_item_count INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL
                )
                """
            )
            # Mark any unfinished jobs from a previous run as cancelled so user can resume
            conn.execute(
                """
                UPDATE jobs
                SET status = ?, error = COALESCE(error, 'Interrupted by restart')
                WHERE status IN (?, ?, ?)
                """,
                (
                    DownloadStatus.CANCELLED.value,
                    DownloadStatus.QUEUED.value,
                    DownloadStatus.DOWNLOADING.value,
                    DownloadStatus.PROCESSING.value,
                ),
            )

    def get_setting(self, key: str) -> str | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
            return str(row["value"]) if row else None

    def set_setting(self, key: str, value: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, value),
            )

    def upsert_job(self, job: DownloadJob, created_at: float | None = None) -> None:
        ts = created_at or time.time()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO jobs (
                    id, url, title, platform, preset, format_id,
                    audio_format, audio_bitrate, subtitle_lang,
                    embed_subtitles, embed_metadata, status, progress,
                    filename, error, owner_id, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    platform = excluded.platform,
                    status = excluded.status,
                    progress = excluded.progress,
                    filename = excluded.filename,
                    error = excluded.error,
                    owner_id = COALESCE(jobs.owner_id, excluded.owner_id)
                """,
                (
                    job.id,
                    job.url,
                    job.title,
                    job.platform,
                    job.preset.value,
                    job.format_id,
                    job.audio_format.value,
                    job.audio_bitrate,
                    job.subtitle_lang,
                    1 if job.embed_subtitles else 0,
                    1 if job.embed_metadata else 0,
                    job.status.value,
                    job.progress,
                    job.filename,
                    job.error,
                    job.owner_id,
                    ts,
                ),
            )

    def load_jobs(self) -> list[DownloadJob]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM jobs ORDER BY created_at ASC").fetchall()
        jobs: list[DownloadJob] = []
        for r in rows:
            jobs.append(
                DownloadJob(
                    id=r["id"],
                    url=r["url"],
                    title=r["title"],
                    platform=r["platform"],
                    preset=QualityPreset(r["preset"]),
                    format_id=r["format_id"],
                    audio_format=AudioFormat(r["audio_format"]),
                    audio_bitrate=r["audio_bitrate"],
                    subtitle_lang=r["subtitle_lang"],
                    embed_subtitles=bool(r["embed_subtitles"]),
                    embed_metadata=bool(r["embed_metadata"]),
                    status=DownloadStatus(r["status"]),
                    progress=float(r["progress"]),
                    filename=r["filename"],
                    error=r["error"],
                    owner_id=r["owner_id"] if "owner_id" in r.keys() else None,
                )
            )
        return jobs

    def delete_job(self, job_id: str) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))

    def delete_finished_jobs(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                "DELETE FROM jobs WHERE status IN (?, ?, ?)",
                (
                    DownloadStatus.COMPLETED.value,
                    DownloadStatus.FAILED.value,
                    DownloadStatus.CANCELLED.value,
                ),
            )

    def list_presets(self) -> list[DownloadPreset]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM presets ORDER BY created_at ASC").fetchall()
        return [
            DownloadPreset(
                id=r["id"],
                name=r["name"],
                preset=QualityPreset(r["preset"]),
                audio_format=AudioFormat(r["audio_format"]),
                audio_bitrate=r["audio_bitrate"],
                subtitle_lang=r["subtitle_lang"],
                embed_subtitles=bool(r["embed_subtitles"]),
                embed_metadata=bool(r["embed_metadata"]),
                sponsorblock=bool(r["sponsorblock"]),
            )
            for r in rows
        ]

    def save_preset(self, preset: DownloadPreset) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO presets (
                    id, name, preset, audio_format, audio_bitrate,
                    subtitle_lang, embed_subtitles, embed_metadata,
                    sponsorblock, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    preset = excluded.preset,
                    audio_format = excluded.audio_format,
                    audio_bitrate = excluded.audio_bitrate,
                    subtitle_lang = excluded.subtitle_lang,
                    embed_subtitles = excluded.embed_subtitles,
                    embed_metadata = excluded.embed_metadata,
                    sponsorblock = excluded.sponsorblock
                """,
                (
                    preset.id,
                    preset.name,
                    preset.preset.value,
                    preset.audio_format.value,
                    preset.audio_bitrate,
                    preset.subtitle_lang,
                    1 if preset.embed_subtitles else 0,
                    1 if preset.embed_metadata else 0,
                    1 if preset.sponsorblock else 0,
                    time.time(),
                ),
            )

    def delete_preset(self, preset_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM presets WHERE id = ?", (preset_id,))
            return cur.rowcount > 0

    def list_subscriptions(self) -> list[Subscription]:
        with self._lock, self._connect() as conn:
            rows = conn.execute("SELECT * FROM subscriptions ORDER BY created_at DESC").fetchall()
        return [
            Subscription(
                id=r["id"],
                name=r["name"],
                url=r["url"],
                preset=QualityPreset(r["preset"]),
                audio_format=AudioFormat(r["audio_format"]),
                audio_bitrate=r["audio_bitrate"],
                check_latest=int(r["check_latest"]),
                last_checked_at=r["last_checked_at"],
                last_item_count=int(r["last_item_count"]),
            )
            for r in rows
        ]

    def save_subscription(self, sub: Subscription) -> None:
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO subscriptions (
                    id, name, url, preset, audio_format, audio_bitrate,
                    check_latest, last_checked_at, last_item_count, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    last_checked_at = excluded.last_checked_at,
                    last_item_count = excluded.last_item_count
                """,
                (
                    sub.id,
                    sub.name,
                    sub.url,
                    sub.preset.value,
                    sub.audio_format.value,
                    sub.audio_bitrate,
                    sub.check_latest,
                    sub.last_checked_at,
                    sub.last_item_count,
                    time.time(),
                ),
            )

    def delete_subscription(self, sub_id: str) -> bool:
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM subscriptions WHERE id = ?", (sub_id,))
            return cur.rowcount > 0
