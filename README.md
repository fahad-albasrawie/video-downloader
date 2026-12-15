# Video Downloader

A full-featured video, audio, and image downloader built with **Python (FastAPI + yt-dlp + FFmpeg + SQLite)** and **React**, featuring a responsive **Apple macOS** desktop/tablet experience and **iPhone iOS** mobile interface with frosted Liquid Glass UI.

## Features
- **Platforms**: YouTube (videos, Shorts, playlists), Instagram (Reels, posts, photos), Facebook (videos, Reels, public photos), and 1,000+ other sites (plus HTML5 `<video>` / `og:video` / direct image fallback and `curl_cffi` Chrome TLS impersonation).
- **Video, Audio & Image Control**:
  - Video presets (`Best`, `1080p`, `720p`, `480p`) and individual stream format picker.
  - Audio-only extraction (`MP3`, `M4A`, `FLAC`, `OPUS`, `WAV`) with selectable bitrate (`320`, `192`, `128` kbps).
  - Direct image & cover thumbnail downloading.
- **Subtitles & Metadata**: Creator and auto-generated subtitle selection with optional embedding, plus ID3/MP4 metadata and cover art embedding.
- **Playlist & Batch Downloads**: Inspect playlists, select all/none or by range (`1-5, 8`), and queue in batch with automatic duplicate prevention.
- **Pro & Network Controls**:
  - Timestamp clipping/trimming (`Start` → `End`) and SponsorBlock segment removal.
  - Browser cookie import (`Chrome`, `Edge`, `Firefox`, `Brave`), HTTP/SOCKS5 Proxy, and bandwidth speed limiter.
- **Built-in Convenience**:
  - Persistent SQLite download history and search.
  - Custom computer save folder picker + optional Auto-Save to Phone/Browser.
  - Liquid Glass Quick Look media preview (video, audio, image), transfer actions (cancel with confirmation, retry/resume, reveal in folder, copy link), and one-click `yt-dlp` updater.

## Running Locally

### 1. Backend
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

### 2. Frontend
```powershell
cd frontend
npm.cmd run dev
```
Open `http://localhost:5173` in your browser.

### 3. Run Tests & Production Build
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v

cd ..\frontend
npm.cmd run build
```
