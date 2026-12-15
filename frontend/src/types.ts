export type DownloadStatus =
  | "queued"
  | "downloading"
  | "processing"
  | "completed"
  | "failed"
  | "cancelled";

export type QualityPreset =
  | "best"
  | "1080p"
  | "720p"
  | "480p"
  | "audio"
  | "image"
  | "gif"
  | "subtitles"
  | "transcript";

export type AudioFormat = "mp3" | "m4a" | "flac" | "opus" | "wav";

export interface SubtitleOption {
  lang: string;
  name: string;
  is_auto: boolean;
}

export interface PlaylistItem {
  index: number;
  id: string | null;
  title: string;
  url: string;
  duration: number | null;
  thumbnail: string | null;
  uploader: string | null;
}

export interface FormatOption {
  format_id: string;
  ext: string;
  resolution: string | null;
  fps: number | null;
  vcodec: string | null;
  acodec: string | null;
  filesize: number | null;
  format_note: string | null;
  kind: string;
}

export interface VideoMetadata {
  url: string;
  title: string;
  uploader: string | null;
  duration: number | null;
  thumbnail: string | null;
  platform: string;
  media_type: string;
  images: string[];
  formats: FormatOption[];
  subtitles: SubtitleOption[];
  playlist_items: PlaylistItem[];
}

export interface DownloadJob {
  id: string;
  url: string;
  title: string | null;
  platform: string | null;
  preset: QualityPreset;
  format_id: string | null;
  audio_format: AudioFormat;
  audio_bitrate: string;
  subtitle_lang: string | null;
  embed_subtitles: boolean;
  embed_metadata: boolean;
  status: DownloadStatus;
  progress: number;
  speed: string | null;
  eta: string | null;
  downloaded_bytes: number | null;
  total_bytes: number | null;
  filename: string | null;
  error: string | null;
  scheduled_for?: number | null;
}

export type FolderOrganization = "flat" | "platform" | "platform_uploader";
export type FilenameTemplate = "title" | "uploader_title" | "date_title";

export interface NetworkSettings {
  proxy_url: string;
  cookies_browser: string;
  rate_limit_mbps: number;
  folder_organization: FolderOrganization;
  filename_template: FilenameTemplate;
  max_concurrent: number;
  auto_retry: boolean;
  auto_check_hours: number;
  auto_cleanup_minutes: number;
}

export interface DownloadPreset {
  id: string;
  name: string;
  preset: QualityPreset;
  audio_format: AudioFormat;
  audio_bitrate: string;
  subtitle_lang: string | null;
  embed_subtitles: boolean;
  embed_metadata: boolean;
  sponsorblock: boolean;
}

export interface Subscription {
  id: string;
  name: string;
  url: string;
  preset: QualityPreset;
  audio_format: AudioFormat;
  audio_bitrate: string;
  check_latest: number;
  last_checked_at: number | null;
  last_item_count: number;
}

export interface SystemStatus {
  app_name: string;
  app_version: string;
  yt_dlp_version: string;
  ffmpeg_available: boolean;
  ffmpeg_version: string | null;
  download_dir: string;
  download_dir_writable: boolean;
  storage_bytes?: number;
  file_count?: number;
  server_mode?: boolean;
}
