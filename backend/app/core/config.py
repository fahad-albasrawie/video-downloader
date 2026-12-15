from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application configuration loaded from environment variables or defaults."""

    app_name: str = "Video Downloader"
    app_version: str = "0.1.0"
    api_prefix: str = "/api/v1"
    debug: bool = True
    server_mode: bool = False

    # Storage paths (defaults to user's Downloads/Albasrawie Video Downloader folder)
    download_dir: Path = Path.home() / "Downloads" / "Albasrawie Video Downloader"
    db_path: Path = Path.home() / ".video-downloader" / "history.db"
    cookies_file_path: Path = Path.home() / ".video-downloader" / "cookies.txt"
    log_level: str = "INFO"

    # CORS origins for local React frontend
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    model_config = SettingsConfigDict(
        env_prefix="VD_",
        env_file=".env",
        extra="ignore",
    )


settings = Settings()
