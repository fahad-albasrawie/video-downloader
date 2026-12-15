import shutil
import subprocess
from dataclasses import dataclass

import yt_dlp


@dataclass
class SystemStatus:
    """Runtime dependency status for the video downloader engine."""

    yt_dlp_version: str
    ffmpeg_available: bool
    ffmpeg_version: str | None
    download_dir_writable: bool
    storage_bytes: int = 0
    file_count: int = 0


def get_ffmpeg_version() -> tuple[bool, str | None]:
    """Check whether ffmpeg is available on PATH and return its first version line."""
    ffmpeg_path = shutil.which("ffmpeg")
    if not ffmpeg_path:
        return False, None
    try:
        result = subprocess.run(
            [ffmpeg_path, "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        first_line = result.stdout.splitlines()[0] if result.stdout else None
        return result.returncode == 0, first_line
    except Exception:
        return False, None


def check_system_status(download_dir) -> SystemStatus:
    """Inspect core runtime dependencies and storage readiness."""
    download_dir.mkdir(parents=True, exist_ok=True)
    writable = download_dir.is_dir()

    ffmpeg_available, ffmpeg_version = get_ffmpeg_version()
    yt_dlp_version = getattr(yt_dlp.version, "__version__", "unknown")

    storage_bytes = 0
    file_count = 0
    try:
        for p in download_dir.rglob("*"):
            if p.is_file():
                storage_bytes += p.stat().st_size
                file_count += 1
    except Exception:
        pass

    return SystemStatus(
        yt_dlp_version=yt_dlp_version,
        ffmpeg_available=ffmpeg_available,
        ffmpeg_version=ffmpeg_version,
        download_dir_writable=writable,
        storage_bytes=storage_bytes,
        file_count=file_count,
    )
