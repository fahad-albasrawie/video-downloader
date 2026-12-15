import shutil
import subprocess
from pathlib import Path
import re
from typing import Any, Callable
from urllib.parse import urljoin
import httpx
import yt_dlp

from app.models.schemas import (
    AudioFormat,
    FilenameTemplate,
    FolderOrganization,
    FormatOption,
    PlaylistItem,
    QualityPreset,
    SubtitleOption,
    VideoMetadata,
)
from app.services.image_downloader import DEFAULT_HEADERS, _is_direct_image_url, inspect_image_url


def _detect_platform(info: dict[str, Any]) -> str:
    extractor = (info.get("extractor_key") or info.get("extractor") or "unknown").lower()
    if "youtube" in extractor:
        return "YouTube"
    if "instagram" in extractor:
        return "Instagram"
    if "facebook" in extractor:
        return "Facebook"
    return info.get("extractor_key") or "Other"


def _classify_format(fmt: dict[str, Any]) -> str:
    vcodec = fmt.get("vcodec") or "none"
    acodec = fmt.get("acodec") or "none"
    if vcodec != "none" and acodec != "none":
        return "video+audio"
    if vcodec != "none":
        return "video"
    return "audio"


def _format_resolution(fmt: dict[str, Any]) -> str | None:
    height = fmt.get("height")
    width = fmt.get("width")
    if height:
        return f"{height}p"
    if width:
        return f"{width}w"
    return fmt.get("resolution")


def _extract_subtitles(info: dict[str, Any]) -> list[SubtitleOption]:
    """Collect manual and auto-generated subtitle languages from yt-dlp info."""
    options: list[SubtitleOption] = []
    seen: set[str] = set()

    for is_auto, source_key in ((False, "subtitles"), (True, "automatic_captions")):
        raw_subs = info.get(source_key) or {}
        if not isinstance(raw_subs, dict):
            continue
        for lang, entries in raw_subs.items():
            if not lang or lang == "live_chat" or lang in seen:
                continue
            seen.add(lang)
            name = lang
            if isinstance(entries, list) and entries:
                first = entries[0]
                if isinstance(first, dict) and first.get("name"):
                    name = str(first["name"])
            options.append(SubtitleOption(lang=lang, name=name, is_auto=is_auto))

    return options[:40]


def _is_playlist_url(url: str) -> bool:
    lower = url.lower()
    if "/playlist" in lower or "/sets/" in lower:
        return True
    return "list=" in lower and "watch?v=" not in lower and "youtu.be/" not in lower


def _get_chrome_impersonate():
    """Return yt-dlp Chrome TLS impersonation target when curl_cffi is available."""
    try:
        from yt_dlp.networking.impersonate import ImpersonateTarget

        return ImpersonateTarget.from_str("chrome")
    except Exception:
        return None


def _parse_timestamp_seconds(ts: str | None, default: float) -> float:
    """Parse HH:MM:SS, MM:SS, or seconds string into float seconds."""
    if not ts or not ts.strip():
        return default
    parts = [p.strip() for p in ts.strip().split(":")]
    try:
        if len(parts) == 1:
            return max(0.0, float(parts[0]))
        if len(parts) == 2:
            return max(0.0, int(parts[0]) * 60 + float(parts[1]))
        if len(parts) == 3:
            return max(0.0, int(parts[0]) * 3600 + int(parts[1]) * 60 + float(parts[2]))
    except ValueError:
        pass
    return default


def _is_cookie_dpapi_error(msg: str) -> bool:
    lower = msg.lower()
    return any(
        tok in lower
        for tok in ("dpapi", "failed to load cookies", "cookie database", "cookiesfrombrowser")
    )


def _is_connection_reset_error(msg: str) -> bool:
    lower = msg.lower()
    return any(
        tok in lower
        for tok in ("10054", "forcibly closed", "curl: (35)", "connection was reset", "recv failure")
    )


def _base_ydl_opts(
    url: str,
    impersonate: bool = False,
    proxy_url: str = "",
    cookies_browser: str = "",
    cookies_file: Path | None = None,
    rate_limit_mbps: float = 0.0,
) -> dict[str, Any]:
    """Shared yt-dlp network options with realistic browser headers and retries."""
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "retries": 3,
        "fragment_retries": 3,
        "socket_timeout": 20,
        "http_headers": {
            **DEFAULT_HEADERS,
            "Referer": url,
        },
    }
    if proxy_url.strip():
        opts["proxy"] = proxy_url.strip()
    else:
        # Force IPv4 so Windows VPNs that don't tunnel IPv6 don't reset connections
        opts["source_address"] = "0.0.0.0"
    if cookies_file and cookies_file.is_file() and cookies_file.stat().st_size > 0:
        opts["cookiefile"] = str(cookies_file)
    elif cookies_browser.strip():
        opts["cookiesfrombrowser"] = (cookies_browser.strip().lower(),)
    if rate_limit_mbps > 0:
        opts["ratelimit"] = int(rate_limit_mbps * 1024 * 1024)
    if impersonate:
        target = _get_chrome_impersonate()
        if target is not None:
            opts["impersonate"] = target
    return opts


def _fetch_html_with_browser_tls(url: str, proxy_url: str = "") -> tuple[str, str, str]:
    """Fetch URL using curl_cffi Chrome TLS impersonation (fallback to httpx)."""
    proxies = {"http": proxy_url, "https": proxy_url} if proxy_url.strip() else None
    try:
        from curl_cffi import requests as cffi_requests

        resp = cffi_requests.get(
            url,
            impersonate="chrome",
            headers={"Referer": url},
            proxies=proxies,
            timeout=15,
            allow_redirects=True,
        )
        resp.raise_for_status()
        ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
        return str(resp.url), ctype, resp.text
    except Exception:
        with httpx.Client(
            follow_redirects=True,
            timeout=15.0,
            proxy=proxy_url.strip() or None,
            headers={**DEFAULT_HEADERS, "Referer": url},
        ) as client:
            resp = client.get(url)
            resp.raise_for_status()
            ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()
            return str(resp.url), ctype, resp.text


def _extract_html5_video_fallback(url: str, proxy_url: str = "") -> VideoMetadata | None:
    """Try extracting og:video or HTML5 <video>/<source> URLs when yt-dlp fails."""
    try:
        final_url, ctype, page_html = _fetch_html_with_browser_tls(url, proxy_url=proxy_url)
        if ctype.startswith("video/"):
            return VideoMetadata(
                url=final_url,
                title=Path(final_url.split("?")[0]).name or "Video",
                platform="Web Video",
                media_type="video",
                formats=[
                    FormatOption(
                        format_id="direct",
                        ext=ctype.split("/")[-1][:4] or "mp4",
                        kind="video+audio",
                    )
                ],
            )
    except Exception:
        return None

    video_urls: list[str] = []
    for pattern in (
        r'<meta[^>]+property=["\']og:video(?::secure_url|:url)?["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:video(?::secure_url|:url)?["\']',
        r'<(?:video|source)[^>]+src=["\']([^"\']+)["\']',
        r'["\'](https?://[^"\'\s<>]+?\.(?:mp4|m3u8|webm)(?:\?[^"\'\s<>]*)?)["\']',
    ):
        for m in re.findall(pattern, page_html, re.IGNORECASE):
            abs_u = urljoin(url, m.replace("\\/", "/"))
            if abs_u.startswith(("http://", "https://")) and abs_u not in video_urls:
                video_urls.append(abs_u)

    if not video_urls:
        return None

    title_match = re.search(r"<title[^>]*>([^<]+)</title>", page_html, re.IGNORECASE)
    title = title_match.group(1).strip() if title_match else "Web Video"
    return VideoMetadata(
        url=video_urls[0],
        title=title,
        platform="Web Video",
        media_type="video",
        formats=[
            FormatOption(
                format_id=f"web-{i}",
                ext="m3u8" if ".m3u8" in u.lower() else "mp4",
                kind="video+audio",
            )
            for i, u in enumerate(video_urls[:5])
        ],
    )


def _resolve_instagram_share_url(url: str, proxy_url: str = "") -> str:
    """Follow redirects on instagram.com/share/... links so yt-dlp's Instagram extractor handles them."""
    if "instagram.com/share/" not in url.lower():
        return url
    try:
        from urllib.parse import parse_qs, unquote, urlparse

        client_kwargs: dict[str, Any] = {
            "follow_redirects": True,
            "timeout": 10.0,
            "headers": DEFAULT_HEADERS,
        }
        if proxy_url and proxy_url.strip():
            client_kwargs["proxy"] = proxy_url.strip()
        with httpx.Client(**client_kwargs) as client:
            resp = client.get(url)
            resolved = str(resp.url)
            if "/accounts/login" in resolved:
                qs = parse_qs(urlparse(resolved).query)
                next_urls = qs.get("next") or []
                if next_urls:
                    candidate = unquote(next_urls[0])
                    if "instagram.com/" in candidate and "/share/" not in candidate:
                        return candidate
                return url
            if "instagram.com/" in resolved and "/share/" not in resolved:
                return resolved
    except Exception:
        pass
    return url


def inspect_url(
    url: str,
    include_playlist: bool = False,
    proxy_url: str = "",
    cookies_browser: str = "",
    cookies_file: Path | None = None,
) -> VideoMetadata:
    """Extract metadata and available formats for a video, image, or playlist URL."""
    url = _resolve_instagram_share_url(url, proxy_url=proxy_url)
    if _is_direct_image_url(url):
        img_info = inspect_image_url(url)
        return VideoMetadata(
            url=img_info["url"],
            title=img_info["title"],
            platform=img_info["platform"],
            thumbnail=img_info["thumbnail"],
            media_type="image",
            images=img_info["images"],
            formats=[],
        )

    want_playlist = include_playlist or _is_playlist_url(url)
    ydl_opts: dict[str, Any] = {
        **_base_ydl_opts(
            url,
            proxy_url=proxy_url,
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        ),
        "noplaylist": not want_playlist,
        "extract_flat": "in_playlist" if want_playlist else False,
        "playlistend": 100,
        "skip_download": True,
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
    except Exception as ydl_exc:
        err_lower = str(ydl_exc).lower()
        if cookies_browser and _is_cookie_dpapi_error(err_lower):
            try:
                no_cookie_opts = {k: v for k, v in ydl_opts.items() if k != "cookiesfrombrowser"}
                with yt_dlp.YoutubeDL(no_cookie_opts) as ydl:
                    info = ydl.extract_info(url, download=False)
                ydl_exc = None  # type: ignore[assignment]
            except Exception as nc_exc:
                ydl_exc = nc_exc
                err_lower = str(nc_exc).lower()
        # Retry with Chrome TLS impersonation if connection was reset, blocked, or rate-limited
        if ydl_exc is not None and (
            _is_connection_reset_error(err_lower)
            or "403" in err_lower
            or "429" in err_lower
            or "cloudflare" in err_lower
        ):
            try:
                imp_opts = {
                    **_base_ydl_opts(
                        url,
                        impersonate=True,
                        proxy_url=proxy_url,
                        cookies_browser=cookies_browser,
                        cookies_file=cookies_file,
                    ),
                    "noplaylist": not want_playlist,
                    "extract_flat": "in_playlist" if want_playlist else False,
                    "playlistend": 100,
                    "skip_download": True,
                }
                with yt_dlp.YoutubeDL(imp_opts) as ydl:
                    info = ydl.extract_info(url, download=False)
                ydl_exc = None  # type: ignore[assignment]
            except Exception as imp_exc:
                ydl_exc = imp_exc
        if ydl_exc is not None:
            # Try HTML5 <video> / og:video extraction before falling back to images
            html5_meta = _extract_html5_video_fallback(url, proxy_url=proxy_url)
            if html5_meta:
                return html5_meta
            try:
                img_info = inspect_image_url(url)
                return VideoMetadata(
                    url=img_info["url"],
                    title=img_info["title"],
                    platform=img_info["platform"],
                    thumbnail=img_info["thumbnail"],
                    media_type="image",
                    images=img_info["images"],
                    formats=[],
                )
            except Exception:
                msg = str(ydl_exc)
                if _is_connection_reset_error(msg):
                    raise ValueError(
                        "Connection reset by the remote host or network (TLS/SNI block or geo-restriction). "
                        "Try setting a Proxy in Engine Status or using a VPN."
                    ) from ydl_exc
                raise ydl_exc

    if not info:
        raise ValueError("Could not extract video metadata from the provided URL.")

    # Handle playlist / channel results
    if info.get("_type") == "playlist" or info.get("entries"):
        raw_entries = list(info.get("entries") or [])
        items: list[PlaylistItem] = []
        for idx, entry in enumerate(raw_entries, start=1):
            if not entry:
                continue
            entry_url = entry.get("url") or entry.get("webpage_url")
            if entry_url and not str(entry_url).startswith(("http://", "https://")) and entry.get("id"):
                entry_url = f"https://www.youtube.com/watch?v={entry['id']}"
            if not entry_url:
                continue
            thumbs = entry.get("thumbnails") or []
            thumb_url = entry.get("thumbnail") or (thumbs[-1].get("url") if thumbs else None)
            items.append(
                PlaylistItem(
                    index=idx,
                    id=str(entry.get("id")) if entry.get("id") else None,
                    title=entry.get("title") or f"Item {idx}",
                    url=str(entry_url),
                    duration=entry.get("duration"),
                    thumbnail=thumb_url,
                    uploader=entry.get("uploader") or entry.get("channel"),
                )
            )
        if items:
            return VideoMetadata(
                url=info.get("webpage_url") or url,
                title=info.get("title") or "Playlist",
                uploader=info.get("uploader") or info.get("channel"),
                thumbnail=items[0].thumbnail,
                platform=_detect_platform(info),
                media_type="playlist",
                playlist_items=items,
            )

    raw_formats = info.get("formats") or []
    formats: list[FormatOption] = []
    for fmt in raw_formats:
        vcodec = fmt.get("vcodec") or "none"
        acodec = fmt.get("acodec") or "none"
        if vcodec == "none" and acodec == "none":
            continue
        formats.append(
            FormatOption(
                format_id=str(fmt.get("format_id")),
                ext=str(fmt.get("ext") or "mp4"),
                resolution=_format_resolution(fmt),
                fps=fmt.get("fps"),
                vcodec=None if vcodec == "none" else vcodec,
                acodec=None if acodec == "none" else acodec,
                filesize=fmt.get("filesize") or fmt.get("filesize_approx"),
                format_note=fmt.get("format_note"),
                kind=_classify_format(fmt),
            )
        )

    thumb = info.get("thumbnail")
    return VideoMetadata(
        url=info.get("webpage_url") or url,
        title=info.get("title") or "Untitled Video",
        uploader=info.get("uploader") or info.get("channel"),
        duration=info.get("duration"),
        thumbnail=thumb,
        platform=_detect_platform(info),
        media_type="video",
        images=[thumb] if thumb else [],
        formats=formats,
        subtitles=_extract_subtitles(info),
    )


def build_format_selector(preset: QualityPreset, format_id: str | None) -> str:
    """Map a preset or explicit format_id to a yt-dlp format selector string."""
    if format_id:
        return format_id
    if preset == QualityPreset.P1080:
        return "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
    if preset == QualityPreset.P720:
        return "bestvideo[height<=720]+bestaudio/best[height<=720]/best"
    if preset == QualityPreset.P480 or preset == QualityPreset.GIF:
        return "bestvideo[height<=480]+bestaudio/best[height<=480]/best"
    if preset == QualityPreset.AUDIO:
        return "bestaudio/best"
    return "bestvideo+bestaudio/best"


def _build_output_template(
    download_dir: Path,
    folder_organization: FolderOrganization,
    filename_template: FilenameTemplate = FilenameTemplate.TITLE,
) -> str:
    """Build a safe yt-dlp output template according to folder organization and filename template."""
    if filename_template == FilenameTemplate.UPLOADER_TITLE:
        filename_tpl = "%(uploader,channel|Unknown).60s - %(title).100s [%(id)s].%(ext)s"
    elif filename_template == FilenameTemplate.DATE_TITLE:
        filename_tpl = "%(upload_date>%Y-%m-%d,release_date>%Y-%m-%d|Unknown)s - %(title).100s [%(id)s].%(ext)s"
    else:
        filename_tpl = "%(title).120s [%(id)s].%(ext)s"
    if folder_organization == FolderOrganization.PLATFORM:
        return str(download_dir / "%(extractor_key,extractor|Other).60s" / filename_tpl)
    if folder_organization == FolderOrganization.PLATFORM_UPLOADER:
        return str(
            download_dir
            / "%(extractor_key,extractor|Other).60s"
            / "%(uploader,channel|Unknown).80s"
            / filename_tpl
        )
    return str(download_dir / filename_tpl)


def convert_local_media(source_path: Path, mode: str) -> Path:
    """Convert or compress an already-downloaded media file using local FFmpeg."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("FFmpeg is required for local media conversion.")
    if mode == "mp3":
        out_path = source_path.with_suffix(".mp3")
        if out_path == source_path:
            out_path = source_path.with_name(f"{source_path.stem}_audio.mp3")
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i",
            str(source_path),
            "-vn",
            "-codec:a",
            "libmp3lame",
            "-b:a",
            "192k",
            str(out_path),
        ]
    elif mode == "compress_mp4":
        out_path = source_path.with_name(f"{source_path.stem}_compressed.mp4")
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i",
            str(source_path),
            "-c:v",
            "libx264",
            "-crf",
            "28",
            "-preset",
            "fast",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            str(out_path),
        ]
    else:
        raise ValueError(f"Unsupported conversion mode: {mode}")

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=600, check=False)
    if res.returncode != 0 or not out_path.exists():
        raise RuntimeError(res.stderr.strip() or "FFmpeg conversion failed.")
    return out_path


def _convert_video_to_gif(video_path: Path) -> Path:
    """Convert a video clip to an optimized animated GIF using FFmpeg palettegen."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("FFmpeg is required for GIF export.")
    gif_path = video_path.with_suffix(".gif")
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(video_path),
        "-vf",
        "fps=12,scale=480:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse",
        "-loop",
        "0",
        str(gif_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=180, check=False)
    if res.returncode != 0 or not gif_path.exists():
        raise RuntimeError(res.stderr.strip() or "FFmpeg GIF conversion failed.")
    return gif_path


def download_video(
    url: str,
    download_dir: Path,
    preset: QualityPreset,
    format_id: str | None,
    progress_hook: Callable[[dict[str, Any]], None],
    audio_format: AudioFormat = AudioFormat.MP3,
    audio_bitrate: str = "192",
    subtitle_lang: str | None = None,
    embed_subtitles: bool = True,
    embed_metadata: bool = True,
    clip_start: str | None = None,
    clip_end: str | None = None,
    sponsorblock: bool = False,
    proxy_url: str = "",
    cookies_browser: str = "",
    cookies_file: Path | None = None,
    rate_limit_mbps: float = 0.0,
    folder_organization: FolderOrganization = FolderOrganization.FLAT,
    filename_template: FilenameTemplate = FilenameTemplate.TITLE,
) -> dict[str, Any]:
    """Download a video or extract audio with optional trimming, SponsorBlock, subtitles, and metadata."""
    download_dir.mkdir(parents=True, exist_ok=True)
    url = _resolve_instagram_share_url(url, proxy_url=proxy_url)
    format_selector = build_format_selector(preset, format_id)

    postprocessors: list[dict[str, Any]] = []

    if preset == QualityPreset.AUDIO:
        postprocessors.append(
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": audio_format.value,
                "preferredquality": audio_bitrate,
            }
        )

    if sponsorblock and preset != QualityPreset.AUDIO:
        postprocessors.append(
            {
                "key": "SponsorBlock",
                "categories": ["sponsor", "intro", "outro", "selfpromo"],
            }
        )
        postprocessors.append(
            {
                "key": "ModifyChapters",
                "remove_sponsor_segments": ["sponsor", "intro", "outro", "selfpromo"],
            }
        )

    if subtitle_lang and preset != QualityPreset.AUDIO and embed_subtitles:
        postprocessors.append({"key": "FFmpegEmbedSubtitle"})

    if embed_metadata:
        postprocessors.append({"key": "FFmpegMetadata", "add_metadata": True})
        # Embed thumbnail for containers that support cover art cleanly
        if preset != QualityPreset.AUDIO or audio_format in (AudioFormat.MP3, AudioFormat.M4A, AudioFormat.FLAC):
            postprocessors.append({"key": "EmbedThumbnail"})

    ydl_opts: dict[str, Any] = {
        **_base_ydl_opts(
            url,
            proxy_url=proxy_url,
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
            rate_limit_mbps=rate_limit_mbps,
        ),
        "format": format_selector,
        "outtmpl": _build_output_template(
            download_dir, folder_organization, filename_template
        ),
        "windowsfilenames": True,
        "noplaylist": True,
        "continuedl": True,
        "progress_hooks": [progress_hook],
    }

    if (clip_start and clip_start.strip()) or (clip_end and clip_end.strip()):
        from yt_dlp.utils import download_range_func

        start_s = _parse_timestamp_seconds(clip_start, 0.0)
        end_s = _parse_timestamp_seconds(clip_end, float("inf"))
        ydl_opts["download_ranges"] = download_range_func(None, [(start_s, end_s)])
        ydl_opts["force_keyframes_at_cuts"] = True

    if preset != QualityPreset.AUDIO:
        ydl_opts["merge_output_format"] = "mp4"

    if subtitle_lang and preset != QualityPreset.AUDIO:
        ydl_opts["writesubtitles"] = True
        ydl_opts["writeautomaticsub"] = True
        ydl_opts["subtitleslangs"] = [subtitle_lang]
        ydl_opts["subtitlesformat"] = "srt/vtt/best"
        ydl_opts["sleep_interval_subtitles"] = 1

    if embed_metadata:
        ydl_opts["writethumbnail"] = True

    if postprocessors:
        ydl_opts["postprocessors"] = postprocessors

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
    except Exception as dl_exc:
        err_lower = str(dl_exc).lower()
        if cookies_browser and _is_cookie_dpapi_error(err_lower):
            # Chrome/Edge on Windows uses App-Bound Encryption; retry without browser cookies
            no_cookie_opts = {k: v for k, v in ydl_opts.items() if k != "cookiesfrombrowser"}
            with yt_dlp.YoutubeDL(no_cookie_opts) as ydl:
                info = ydl.extract_info(url, download=True)
        elif subtitle_lang and ("subtitle" in err_lower or "429" in err_lower):
            # YouTube frequently rate-limits timedtext subtitles (HTTP 429);
            # retry downloading the video without subtitles so the job still succeeds.
            fallback_opts = {
                k: v
                for k, v in ydl_opts.items()
                if k not in ("writesubtitles", "writeautomaticsub", "subtitleslangs", "subtitlesformat", "sleep_interval_subtitles")
            }
            if "postprocessors" in fallback_opts:
                fallback_opts["postprocessors"] = [
                    pp for pp in fallback_opts["postprocessors"] if pp.get("key") != "FFmpegEmbedSubtitle"
                ]
            with yt_dlp.YoutubeDL(fallback_opts) as ydl:
                info = ydl.extract_info(url, download=True)
        elif (
            _is_connection_reset_error(err_lower)
            or "403" in err_lower
            or "429" in err_lower
            or "cloudflare" in err_lower
        ):
            imp_opts = {
                **ydl_opts,
                **_base_ydl_opts(
                    url,
                    impersonate=True,
                    proxy_url=proxy_url,
                    cookies_browser=cookies_browser,
                    cookies_file=cookies_file,
                    rate_limit_mbps=rate_limit_mbps,
                ),
            }
            with yt_dlp.YoutubeDL(imp_opts) as ydl:
                info = ydl.extract_info(url, download=True)
        else:
            raise

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        req_downloads = info.get("requested_downloads") or []
        final_path = (
            req_downloads[0].get("filepath")
            if req_downloads and isinstance(req_downloads[0], dict)
            else None
        ) or ydl.prepare_filename(info)
        if preset == QualityPreset.AUDIO:
            audio_candidate = Path(final_path).with_suffix(f".{audio_format.value}")
            if audio_candidate.exists():
                final_path = str(audio_candidate)
        elif not Path(final_path).exists():
            for ext in (".mp4", ".mkv", ".webm"):
                candidate = Path(final_path).with_suffix(ext)
                if candidate.exists():
                    final_path = str(candidate)
                    break

    if preset == QualityPreset.GIF:
        src_path = Path(final_path)
        gif_path = _convert_video_to_gif(src_path)
        if src_path.exists() and src_path != gif_path:
            src_path.unlink(missing_ok=True)
        final_path = str(gif_path)

    return {
        "title": info.get("title") or "Untitled Video",
        "platform": _detect_platform(info),
        "filename": final_path,
    }


def _srt_to_clean_text(srt_content: str) -> str:
    """Convert SRT subtitle text into clean, deduplicated plain-text transcript lines."""
    lines: list[str] = []
    seen_last = ""
    ts_re = re.compile(r"^\d{2}:\d{2}:\d{2}[,\.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,\.]\d{3}")
    tag_re = re.compile(r"<[^>]+>")
    for raw in srt_content.splitlines():
        line = raw.strip()
        if not line or line.isdigit() or ts_re.match(line) or line.startswith("WEBVTT"):
            continue
        cleaned = tag_re.sub("", line).strip()
        if cleaned and cleaned != seen_last:
            lines.append(cleaned)
            seen_last = cleaned
    return "\n".join(lines)


def download_subtitles_only(
    url: str,
    download_dir: Path,
    subtitle_lang: str | None = None,
    as_text: bool = False,
    proxy_url: str = "",
    cookies_browser: str = "",
    cookies_file: Path | None = None,
    folder_organization: FolderOrganization = FolderOrganization.FLAT,
    filename_template: FilenameTemplate = FilenameTemplate.TITLE,
) -> dict[str, Any]:
    """Download only subtitles (.srt) or export a clean plain-text transcript (.txt)."""
    download_dir.mkdir(parents=True, exist_ok=True)
    lang = (subtitle_lang or "en").strip() or "en"
    ydl_opts: dict[str, Any] = {
        **_base_ydl_opts(
            url,
            proxy_url=proxy_url,
            cookies_browser=cookies_browser,
            cookies_file=cookies_file,
        ),
        "skip_download": True,
        "writesubtitles": True,
        "writeautomaticsub": True,
        "subtitleslangs": [lang],
        "subtitlesformat": "srt/vtt/best",
        "convertsubtitles": "srt",
        "outtmpl": _build_output_template(
            download_dir, folder_organization, filename_template
        ),
        "windowsfilenames": True,
        "noplaylist": True,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        base_path = Path(ydl.prepare_filename(info))

    # Find written subtitle file matching lang (e.g. stem.en.srt or stem.en.vtt)
    parent = base_path.parent
    stem = base_path.stem
    sub_file: Path | None = None
    for ext in ("srt", "vtt"):
        cand = parent / f"{stem}.{lang}.{ext}"
        if cand.exists():
            sub_file = cand
            break
    if sub_file is None:
        matches = sorted(parent.glob(f"{stem}.*.srt")) or sorted(parent.glob(f"{stem}.*.vtt"))
        if matches:
            sub_file = matches[0]

    if sub_file is None or not sub_file.exists():
        raise RuntimeError(f"No subtitles found for language '{lang}'.")

    final_path = sub_file
    if as_text:
        raw_text = sub_file.read_text(encoding="utf-8", errors="replace")
        clean_text = _srt_to_clean_text(raw_text)
        txt_path = sub_file.with_suffix(".txt")
        txt_path.write_text(clean_text + "\n", encoding="utf-8")
        sub_file.unlink(missing_ok=True)
        final_path = txt_path

    return {
        "title": f"{info.get('title') or 'Subtitles'} ({lang})",
        "platform": _detect_platform(info),
        "filename": str(final_path),
    }
