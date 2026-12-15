from enum import Enum
from typing import Literal
from pydantic import BaseModel, Field, HttpUrl


class DownloadStatus(str, Enum):
    QUEUED = "queued"
    DOWNLOADING = "downloading"
    PROCESSING = "processing"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class QualityPreset(str, Enum):
    BEST = "best"
    P1080 = "1080p"
    P720 = "720p"
    P480 = "480p"
    AUDIO = "audio"
    IMAGE = "image"
    GIF = "gif"
    SUBTITLES = "subtitles"
    TRANSCRIPT = "transcript"


class AudioFormat(str, Enum):
    MP3 = "mp3"
    M4A = "m4a"
    FLAC = "flac"
    OPUS = "opus"
    WAV = "wav"


class SubtitleOption(BaseModel):
    lang: str
    name: str
    is_auto: bool = False


class InspectRequest(BaseModel):
    url: HttpUrl
    include_playlist: bool = False


class PlaylistItem(BaseModel):
    index: int
    id: str | None = None
    title: str
    url: str
    duration: float | None = None
    thumbnail: str | None = None
    uploader: str | None = None


class FormatOption(BaseModel):
    format_id: str
    ext: str
    resolution: str | None = None
    fps: float | None = None
    vcodec: str | None = None
    acodec: str | None = None
    filesize: int | None = None
    format_note: str | None = None
    kind: str = Field(description="video+audio, video, or audio")


class VideoMetadata(BaseModel):
    url: str
    title: str
    uploader: str | None = None
    duration: float | None = None
    thumbnail: str | None = None
    platform: str
    media_type: str = "video"
    images: list[str] = []
    formats: list[FormatOption] = []
    subtitles: list[SubtitleOption] = []
    playlist_items: list[PlaylistItem] = []


class DownloadRequest(BaseModel):
    url: HttpUrl
    preset: QualityPreset = QualityPreset.BEST
    format_id: str | None = None
    audio_format: AudioFormat = AudioFormat.MP3
    audio_bitrate: str = "192"
    subtitle_lang: str | None = None
    embed_subtitles: bool = True
    embed_metadata: bool = True
    clip_start: str | None = None
    clip_end: str | None = None
    sponsorblock: bool = False
    scheduled_for: float | None = None
    force: bool = False


class FolderOrganization(str, Enum):
    FLAT = "flat"
    PLATFORM = "platform"
    PLATFORM_UPLOADER = "platform_uploader"


class FilenameTemplate(str, Enum):
    TITLE = "title"
    UPLOADER_TITLE = "uploader_title"
    DATE_TITLE = "date_title"


class NetworkSettings(BaseModel):
    proxy_url: str = ""
    cookies_browser: str = ""
    rate_limit_mbps: float = 0.0
    folder_organization: FolderOrganization = FolderOrganization.FLAT
    filename_template: FilenameTemplate = FilenameTemplate.TITLE
    max_concurrent: int = Field(default=2, ge=1, le=4)
    auto_retry: bool = True
    auto_check_hours: int = Field(default=0, ge=0, le=168)
    auto_cleanup_minutes: int = Field(default=0, ge=0, le=10080)


class ConvertRequest(BaseModel):
    mode: Literal["mp3", "compress_mp4"]


class PresetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    preset: QualityPreset = QualityPreset.BEST
    audio_format: AudioFormat = AudioFormat.MP3
    audio_bitrate: str = "192"
    subtitle_lang: str | None = None
    embed_subtitles: bool = True
    embed_metadata: bool = True
    sponsorblock: bool = False


class DownloadPreset(PresetCreate):
    id: str


class SubscriptionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    url: HttpUrl
    preset: QualityPreset = QualityPreset.P1080
    audio_format: AudioFormat = AudioFormat.MP3
    audio_bitrate: str = "192"
    check_latest: int = Field(default=10, ge=1, le=50)


class Subscription(BaseModel):
    id: str
    name: str
    url: str
    preset: QualityPreset = QualityPreset.P1080
    audio_format: AudioFormat = AudioFormat.MP3
    audio_bitrate: str = "192"
    check_latest: int = 10
    last_checked_at: float | None = None
    last_item_count: int = 0


class BatchDownloadRequest(BaseModel):
    urls: list[HttpUrl]
    preset: QualityPreset = QualityPreset.BEST
    audio_format: AudioFormat = AudioFormat.MP3
    audio_bitrate: str = "192"
    subtitle_lang: str | None = None
    embed_subtitles: bool = True
    embed_metadata: bool = True


class DownloadJob(BaseModel):
    id: str
    url: str
    title: str | None = None
    platform: str | None = None
    preset: QualityPreset
    format_id: str | None = None
    audio_format: AudioFormat = AudioFormat.MP3
    audio_bitrate: str = "192"
    subtitle_lang: str | None = None
    embed_subtitles: bool = True
    embed_metadata: bool = True
    clip_start: str | None = None
    clip_end: str | None = None
    sponsorblock: bool = False
    status: DownloadStatus = DownloadStatus.QUEUED
    progress: float = 0.0
    speed: str | None = None
    eta: str | None = None
    downloaded_bytes: int | None = None
    total_bytes: int | None = None
    filename: str | None = None
    error: str | None = None
    scheduled_for: float | None = None
    owner_id: str | None = Field(default=None, exclude=True)
