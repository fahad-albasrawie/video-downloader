import time
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.image_downloader import _extract_meta_images, _is_direct_image_url

client = TestClient(app)


def test_is_direct_image_url():
    assert _is_direct_image_url("https://example.com/photo.jpg") is True
    assert _is_direct_image_url("https://example.com/pic.PNG?size=large") is True
    assert _is_direct_image_url("https://www.youtube.com/watch?v=123") is False


def test_extract_meta_images():
    sample_html = """
    <html>
      <head>
        <meta content="Sunset Photo" property="og:title" />
        <meta content="https://cdn.example.com/sunset.jpg" property="og:image" />
      </head>
    </html>
    """
    title, images = _extract_meta_images(sample_html, "https://example.com/post/1")
    assert title == "Sunset Photo"
    assert images == ["https://cdn.example.com/sunset.jpg"]


def test_extract_facebook_relay_viewer_image():
    fb_html = r"""
    <html><head><title>Facebook Photo</title></head><body>
    <script>
      {"viewer_image":{"height":1080,"width":1080,"uri":"https:\/\/scontent-iad3-1.xx.fbcdn.net\/v\/photo123.jpg?_nc_cat=1\u0026oh=abc"}}
    </script>
    </body></html>
    """
    title, images = _extract_meta_images(
        fb_html, "https://www.facebook.com/photo/?fbid=12345"
    )
    assert title == "Facebook Photo"
    assert images == [
        "https://scontent-iad3-1.xx.fbcdn.net/v/photo123.jpg?_nc_cat=1&oh=abc"
    ]


def test_image_download_lifecycle():
    def fake_image_download(url, download_dir, progress_hook, title_hint=None, **kwargs):
        progress_hook(
            {
                "status": "downloading",
                "downloaded_bytes": 1024,
                "total_bytes": 1024,
                "speed": None,
                "eta": 0,
            }
        )
        progress_hook({"status": "finished"})
        return {
            "title": "Sample Image",
            "platform": "Instagram",
            "filename": str(download_dir / "Sample Image.jpg"),
        }

    with patch("app.services.job_manager.download_image", side_effect=fake_image_download):
        res = client.post(
            "/api/v1/downloads",
            json={
                "url": "https://example.com/sample.jpg",
                "preset": "image",
            },
        )
        assert res.status_code == 202
        job_id = res.json()["id"]

        for _ in range(20):
            poll = client.get(f"/api/v1/downloads/{job_id}")
            assert poll.status_code == 200
            current = poll.json()
            if current["status"] == "completed":
                break
            time.sleep(0.05)

    assert current["status"] == "completed"
    assert current["progress"] == 100.0
    assert current["preset"] == "image"
    assert current["filename"].endswith("Sample Image.jpg")
