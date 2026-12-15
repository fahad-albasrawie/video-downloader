import html
from html.parser import HTMLParser
from pathlib import Path
import re
from typing import Any, Callable
from urllib.parse import unquote, urljoin, urlparse
import uuid

import httpx

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"}
CONTENT_TYPE_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/bmp": ".bmp",
    "image/avif": ".avif",
}

DEFAULT_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
}


class _MetaTagParser(HTMLParser):
    """Attribute-order-independent HTML meta and title extractor."""

    def __init__(self) -> None:
        super().__init__()
        self.meta_tags: list[dict[str, str]] = []
        self._in_title = False
        self._title_parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        if tag_lower == "meta":
            attr_map = {k.lower(): (v or "") for k, v in attrs if k}
            self.meta_tags.append(attr_map)
        elif tag_lower == "title":
            self._in_title = True

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self._title_parts.append(data)

    @property
    def title_text(self) -> str | None:
        joined = "".join(self._title_parts).strip()
        return html.unescape(joined) if joined else None


def _sanitize_filename(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).strip(" .")
    return (cleaned or "image")[:120]


def _detect_platform_from_url(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if "instagram" in host:
        return "Instagram"
    if "facebook" in host or "fb.com" in host or "fb.watch" in host:
        return "Facebook"
    if "youtube" in host or "youtu.be" in host:
        return "YouTube"
    return "Image"


def _is_direct_image_url(url: str) -> bool:
    path = urlparse(url).path.lower()
    return any(path.endswith(ext) for ext in IMAGE_EXTENSIONS)


def _unescape_json_url(raw: str) -> str:
    return html.unescape(
        raw.replace("\\u0026", "&")
        .replace("\\u0025", "%")
        .replace("\\/", "/")
    )


def _is_relevant_facebook_cdn_url(url: str) -> bool:
    lower = url.lower()
    if "scontent" not in lower and "fbcdn.net" not in lower:
        return False
    # Skip static icons, emojis, and tiny square avatars
    skip_markers = ("rsrc.php", "emoji", "static.xx.fbcdn", "p50x50", "s50x50", "p64x64")
    return not any(marker in lower for marker in skip_markers)


def _extract_meta_images(page_html: str, base_url: str) -> tuple[str | None, list[str]]:
    parser = _MetaTagParser()
    parser.feed(page_html)

    og_title: str | None = None
    candidates: list[str] = []

    def add_candidate(raw_url: str) -> None:
        cleaned = _unescape_json_url(raw_url.strip())
        abs_url = urljoin(base_url, cleaned)
        if abs_url.startswith(("http://", "https://")) and abs_url not in candidates:
            candidates.append(abs_url)

    for attrs in parser.meta_tags:
        prop = (attrs.get("property") or attrs.get("name") or "").lower()
        content = attrs.get("content") or ""
        if not content:
            continue
        if prop in ("og:title", "twitter:title") and not og_title:
            og_title = html.unescape(content.strip())
        elif prop in ("og:image", "og:image:secure_url", "twitter:image", "twitter:image:src"):
            add_candidate(content)

    # Embedded JSON patterns (Facebook Relay viewer_image / image.uri & Instagram display_url)
    json_patterns = (
        r'"viewer_image"\s*:\s*\{[^}]*?"uri"\s*:\s*"([^"]+)"',
        r'"image"\s*:\s*\{[^}]*?"uri"\s*:\s*"([^"]+)"',
        r'"prefetch_uris_v2"\s*:\s*\[\s*\{[^}]*?"uri"\s*:\s*"([^"]+)"',
        r'"display_url"\s*:\s*"([^"]+)"',
        r'"image_versions2"[^}]*"url"\s*:\s*"([^"]+)"',
    )
    for pattern in json_patterns:
        for match in re.findall(pattern, page_html, re.IGNORECASE):
            unescaped = _unescape_json_url(match)
            if "facebook" in base_url.lower() and not _is_relevant_facebook_cdn_url(unescaped):
                continue
            add_candidate(unescaped)

    # Fallback: any high-res scontent image URL in Facebook HTML
    if not candidates and "facebook" in base_url.lower():
        for match in re.findall(r'https?:\\?/\\?/scontent[^"\'\s<>]+', page_html, re.IGNORECASE):
            unescaped = _unescape_json_url(match)
            if _is_relevant_facebook_cdn_url(unescaped):
                add_candidate(unescaped)

    title = og_title or parser.title_text
    return title, candidates


def inspect_image_url(url: str) -> dict[str, Any]:
    """Inspect a direct image URL or a webpage/social post containing images."""
    platform = _detect_platform_from_url(url)

    with httpx.Client(follow_redirects=True, timeout=15.0, headers=DEFAULT_HEADERS) as client:
        if _is_direct_image_url(url):
            head_resp = client.head(url)
            ctype = head_resp.headers.get("content-type", "").split(";")[0].strip().lower()
            if head_resp.status_code < 400 and (ctype.startswith("image/") or _is_direct_image_url(url)):
                filename = Path(unquote(urlparse(url).path)).name or "Image"
                return {
                    "url": str(head_resp.url),
                    "title": filename,
                    "platform": platform,
                    "thumbnail": str(head_resp.url),
                    "images": [str(head_resp.url)],
                }

        resp = client.get(url)
        resp.raise_for_status()
        ctype = resp.headers.get("content-type", "").split(";")[0].strip().lower()

        if ctype.startswith("image/"):
            filename = Path(unquote(urlparse(str(resp.url)).path)).name or "Image"
            return {
                "url": str(resp.url),
                "title": filename,
                "platform": platform,
                "thumbnail": str(resp.url),
                "images": [str(resp.url)],
            }

        title, images = _extract_meta_images(resp.text, str(resp.url))
        if not images:
            final_url = str(resp.url).lower()
            if platform == "Facebook" and ("/login" in final_url or "login_form" in resp.text.lower()):
                raise ValueError(
                    "Facebook requires login to view this photo (private or login-walled post)."
                )
            raise ValueError("No downloadable video or image found at this URL.")

        return {
            "url": str(resp.url),
            "title": title or f"{platform} Image",
            "platform": platform,
            "thumbnail": images[0],
            "images": images,
        }


def download_image(
    url: str,
    download_dir: Path,
    progress_hook: Callable[[dict[str, Any]], None],
    title_hint: str | None = None,
    folder_organization: str = "flat",
) -> dict[str, Any]:
    """Download an image (or first extracted image from a post) to download_dir."""
    platform = _detect_platform_from_url(url)
    target_dir = download_dir
    if folder_organization in ("platform", "platform_uploader"):
        safe_sub = _sanitize_filename(platform)
        candidate = (download_dir / safe_sub).resolve()
        if candidate.is_relative_to(download_dir.resolve()):
            target_dir = candidate
    target_dir.mkdir(parents=True, exist_ok=True)

    target_url = url
    resolved_title = title_hint

    with httpx.Client(follow_redirects=True, timeout=30.0, headers=DEFAULT_HEADERS) as client:
        if not _is_direct_image_url(url):
            probe = client.get(url)
            probe.raise_for_status()
            ctype = probe.headers.get("content-type", "").split(";")[0].strip().lower()
            if not ctype.startswith("image/"):
                page_title, images = _extract_meta_images(probe.text, str(probe.url))
                if not images:
                    raise ValueError("No downloadable image found at this URL.")
                target_url = images[0]
                resolved_title = resolved_title or page_title

        with client.stream("GET", target_url) as stream:
            stream.raise_for_status()
            ctype = stream.headers.get("content-type", "").split(";")[0].strip().lower()
            total_bytes = int(stream.headers.get("content-length") or 0) or None

            url_path = Path(unquote(urlparse(str(stream.url)).path))
            ext = url_path.suffix.lower()
            if ext not in IMAGE_EXTENSIONS:
                ext = CONTENT_TYPE_TO_EXT.get(ctype, ".jpg")

            base_name = _sanitize_filename(resolved_title or url_path.stem or "image")
            out_path = target_dir / f"{base_name} [{uuid.uuid4().hex[:6]}]{ext}"

            downloaded = 0
            with out_path.open("wb") as f:
                for chunk in stream.iter_bytes(chunk_size=65536):
                    if not chunk:
                        continue
                    f.write(chunk)
                    downloaded += len(chunk)
                    progress_hook(
                        {
                            "status": "downloading",
                            "downloaded_bytes": downloaded,
                            "total_bytes": total_bytes or downloaded,
                            "speed": None,
                            "eta": 0,
                        }
                    )

        progress_hook({"status": "finished"})

    return {
        "title": resolved_title or out_path.stem,
        "platform": platform,
        "filename": str(out_path),
    }
