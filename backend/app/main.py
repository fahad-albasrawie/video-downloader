import asyncio
from contextlib import asynccontextmanager
import logging
from pathlib import Path
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api.routes import auto_check_due_subscriptions, job_manager, router as downloads_router
from app.core.config import settings
from app.core.logging import setup_logging
from app.services.system_check import check_system_status

logger = logging.getLogger(__name__)


async def _background_maintenance_loop() -> None:
    while True:
        await asyncio.sleep(60)
        try:
            await asyncio.to_thread(auto_check_due_subscriptions)
            await asyncio.to_thread(job_manager.cleanup_expired_files)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Background maintenance loop failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Initialize logging and verify download directory on startup."""
    setup_logging(settings.log_level)
    settings.download_dir.mkdir(parents=True, exist_ok=True)
    logger.info("Starting %s v%s (server_mode=%s)", settings.app_name, settings.app_version, settings.server_mode)
    logger.info("Download directory: %s", settings.download_dir)
    task = asyncio.create_task(_background_maintenance_loop())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        logger.info("Shutting down %s", settings.app_name)


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def session_cookie_middleware(request: Request, call_next):
    """Ensure every browser visitor has a private HttpOnly session ID in server_mode."""
    sid = request.cookies.get("vd_session")
    created = False
    if not sid or len(sid) < 16:
        sid = uuid.uuid4().hex
        created = True
    request.state.session_id = sid
    response = await call_next(request)
    if created:
        response.set_cookie(
            key="vd_session",
            value=sid,
            httponly=True,
            samesite="lax",
            secure=(request.url.scheme == "https"),
            max_age=60 * 60 * 24 * 30,
        )
    return response


app.include_router(downloads_router)


@app.get("/health", tags=["system"])
def health_check() -> dict[str, str]:
    """Basic liveness probe."""
    return {"status": "ok", "version": settings.app_version}


@app.get(f"{settings.api_prefix}/system/status", tags=["system"])
def system_status() -> dict[str, object]:
    """Return runtime dependency status (yt-dlp, ffmpeg, download directory)."""
    active_dir = job_manager.download_dir
    status = check_system_status(active_dir)
    return {
        "app_name": settings.app_name,
        "app_version": settings.app_version,
        "yt_dlp_version": status.yt_dlp_version,
        "ffmpeg_available": status.ffmpeg_available,
        "ffmpeg_version": status.ffmpeg_version,
        "download_dir": str(active_dir),
        "download_dir_writable": status.download_dir_writable,
        "storage_bytes": status.storage_bytes,
        "file_count": status.file_count,
        "server_mode": settings.server_mode,
    }


FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if (FRONTEND_DIST / "index.html").is_file():
    if (FRONTEND_DIST / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST / "assets")), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "health":
            raise HTTPException(status_code=404, detail="Not found")
        base = FRONTEND_DIST.resolve()
        if full_path:
            candidate = (base / full_path).resolve()
            if candidate.is_relative_to(base) and candidate.is_file():
                return FileResponse(candidate)
        return FileResponse(base / "index.html")
