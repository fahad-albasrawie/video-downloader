import time
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.database import Database
from app.main import app
from app.models.schemas import (
    AudioFormat,
    FolderOrganization,
    FormatOption,
    PlaylistItem,
    QualityPreset,
    VideoMetadata,
)
from app.services.downloader import (
    _build_output_template,
    _extract_subtitles,
    _parse_timestamp_seconds,
    build_format_selector,
    download_video,
)
from app.services.job_manager import JobManager

client = TestClient(app)


def test_build_format_selector():
    assert build_format_selector(QualityPreset.BEST, None) == "bestvideo+bestaudio/best"
    assert "height<=1080" in build_format_selector(QualityPreset.P1080, None)
    assert "height<=720" in build_format_selector(QualityPreset.P720, None)
    assert build_format_selector(QualityPreset.AUDIO, None) == "bestaudio/best"
    assert build_format_selector(QualityPreset.BEST, "137+140") == "137+140"


def test_inspect_endpoint_returns_metadata():
    mock_meta = VideoMetadata(
        url="https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        title="Sample Video",
        uploader="Sample Channel",
        duration=212,
        thumbnail="https://example.com/thumb.jpg",
        platform="YouTube",
        formats=[
            FormatOption(
                format_id="22",
                ext="mp4",
                resolution="720p",
                fps=30,
                vcodec="avc1",
                acodec="mp4a",
                filesize=10485760,
                format_note="720p",
                kind="video+audio",
            )
        ],
    )

    with patch("app.api.routes.inspect_url", return_value=mock_meta):
        res = client.post(
            "/api/v1/inspect",
            json={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
        )

    assert res.status_code == 200
    data = res.json()
    assert data["platform"] == "YouTube"
    assert data["title"] == "Sample Video"
    assert len(data["formats"]) == 1


def test_download_lifecycle():
    def fake_download(url, download_dir, preset, format_id, progress_hook, **kwargs):
        progress_hook(
            {
                "status": "downloading",
                "downloaded_bytes": 500,
                "total_bytes": 1000,
                "speed": 2048.0,
                "eta": 1,
            }
        )
        progress_hook({"status": "finished"})
        return {
            "title": "Sample Reel",
            "platform": "Instagram",
            "filename": str(download_dir / "Sample Reel.mp4"),
        }

    with patch("app.services.job_manager.download_video", side_effect=fake_download):
        res = client.post(
            "/api/v1/downloads",
            json={
                "url": "https://www.instagram.com/reel/ABC123/",
                "preset": "1080p",
            },
        )
        assert res.status_code == 202
        job = res.json()
        job_id = job["id"]

        for _ in range(20):
            poll = client.get(f"/api/v1/downloads/{job_id}")
            assert poll.status_code == 200
            current = poll.json()
            if current["status"] == "completed":
                break
            time.sleep(0.05)

    assert current["status"] == "completed"
    assert current["progress"] == 100.0
    assert current["platform"] == "Instagram"
    assert current["title"] == "Sample Reel"


def test_get_missing_download_returns_404():
    res = client.get("/api/v1/downloads/nonexistent-id")
    assert res.status_code == 404


def test_cancel_retry_and_delete_job():
    def slow_download(url, download_dir, preset, format_id, progress_hook, **kwargs):
        for _ in range(20):
            progress_hook(
                {
                    "status": "downloading",
                    "downloaded_bytes": 100,
                    "total_bytes": 1000,
                    "speed": 100.0,
                    "eta": 9,
                }
            )
            time.sleep(0.05)
        return {"title": "Slow Video", "platform": "YouTube", "filename": "slow.mp4"}

    with patch("app.services.job_manager.download_video", side_effect=slow_download):
        res = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=slow123", "preset": "best"},
        )
        assert res.status_code == 202
        job_id = res.json()["id"]

        cancel_res = client.post(f"/api/v1/downloads/{job_id}/cancel")
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "cancelled"

    with patch("app.services.job_manager.download_video", return_value={"title": "Retried", "platform": "YouTube", "filename": "retried.mp4"}):
        retry_res = client.post(f"/api/v1/downloads/{job_id}/retry")
        assert retry_res.status_code == 202
        retried_id = retry_res.json()["id"]
        assert retried_id == job_id

    del_res = client.delete(f"/api/v1/downloads/{job_id}")
    assert del_res.status_code == 200
    assert client.get(f"/api/v1/downloads/{job_id}").status_code == 404


def test_duplicate_download_is_rejected(tmp_path):
    target_file = tmp_path / "dup.mp4"
    target_file.write_bytes(b"video")

    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Dup Video", "platform": "YouTube", "filename": str(target_file)},
    ):
        first = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=dup999", "preset": "1080p"},
        )
        assert first.status_code == 202
        job_id = first.json()["id"]

        for _ in range(20):
            if client.get(f"/api/v1/downloads/{job_id}").json()["status"] == "completed":
                break
            time.sleep(0.05)

        second = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=dup999", "preset": "1080p"},
        )
        assert second.status_code == 409
        assert "already downloaded" in second.json()["detail"].lower()

        client.delete(f"/api/v1/downloads/{job_id}")


def test_update_download_dir(tmp_path):
    new_dir = tmp_path / "CustomVideos"
    res = client.put("/api/v1/system/download-dir", json={"download_dir": str(new_dir)})
    assert res.status_code == 200
    assert new_dir.is_dir()


def test_extract_subtitles_deduplicates_and_marks_auto():
    info = {
        "subtitles": {"en": [{"name": "English"}]},
        "automatic_captions": {
            "en": [{"name": "English (auto)"}],
            "ar": [{"name": "Arabic"}],
        },
    }
    subs = _extract_subtitles(info)
    assert [(s.lang, s.name, s.is_auto) for s in subs] == [
        ("en", "English", False),
        ("ar", "Arabic", True),
    ]


def test_download_video_builds_audio_and_metadata_postprocessors(tmp_path):
    captured_opts = {}

    class FakeYDL:
        def __init__(self, opts):
            captured_opts.update(opts)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def extract_info(self, url, download=True):
            return {"title": "Audio Track", "id": "abc", "extractor_key": "Youtube"}

        def prepare_filename(self, info):
            return str(tmp_path / "Audio Track [abc].webm")

    with patch("app.services.downloader.yt_dlp.YoutubeDL", FakeYDL):
        download_video(
            url="https://www.youtube.com/watch?v=abc",
            download_dir=tmp_path,
            preset=QualityPreset.AUDIO,
            format_id=None,
            progress_hook=lambda d: None,
            audio_format=AudioFormat.MP3,
            audio_bitrate="320",
            embed_metadata=True,
        )

    keys = [p["key"] for p in captured_opts["postprocessors"]]
    assert "FFmpegExtractAudio" in keys
    assert "FFmpegMetadata" in keys
    assert "EmbedThumbnail" in keys
    assert captured_opts["writethumbnail"] is True


def test_sqlite_persistence_across_restart(tmp_path):
    db_file = tmp_path / "test_history.db"
    custom_dir = tmp_path / "MyVideos"
    db1 = Database(db_file)
    jm1 = JobManager(download_dir=tmp_path, db=db1)
    jm1.set_download_dir(custom_dir)

    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Saved Video", "platform": "YouTube", "filename": str(custom_dir / "v.mp4")},
    ):
        from app.models.schemas import DownloadRequest

        job = jm1.create_job(DownloadRequest(url="https://www.youtube.com/watch?v=persist1"))
        for _ in range(20):
            if jm1.get_job(job.id).status.value == "completed":
                break
            time.sleep(0.05)

    # Simulate restart with a new Database & JobManager pointing to the same SQLite file
    db2 = Database(db_file)
    jm2 = JobManager(download_dir=tmp_path, db=db2)
    assert jm2.download_dir == custom_dir
    restored = jm2.get_job(job.id)
    assert restored is not None
    assert restored.title == "Saved Video"
    assert restored.status.value == "completed"


def test_batch_download_queues_and_skips_duplicates(tmp_path):
    out_file = tmp_path / "b.mp4"
    out_file.write_bytes(b"video")
    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Batch Item", "platform": "YouTube", "filename": str(out_file)},
    ):
        res = client.post(
            "/api/v1/downloads/batch",
            json={
                "urls": [
                    "https://www.youtube.com/watch?v=batch1",
                    "https://www.youtube.com/watch?v=batch2",
                    "https://www.youtube.com/watch?v=batch1",
                ],
                "preset": "720p",
            },
        )
        assert res.status_code == 202
        data = res.json()
        assert len(data["queued"]) == 2
        assert data["skipped_duplicates"] == 1
        for j in data["queued"]:
            client.delete(f"/api/v1/downloads/{j['id']}")


def test_parse_timestamp_seconds():
    assert _parse_timestamp_seconds("90", 0.0) == 90.0
    assert _parse_timestamp_seconds("01:30", 0.0) == 90.0
    assert _parse_timestamp_seconds("1:01:30", 0.0) == 3690.0
    assert _parse_timestamp_seconds("", 42.0) == 42.0


def test_network_settings_roundtrip():
    res = client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "http://127.0.0.1:7890",
            "cookies_browser": "chrome",
            "rate_limit_mbps": 2.0,
        },
    )
    assert res.status_code == 200
    assert res.json()["proxy_url"] == "http://127.0.0.1:7890"
    assert res.json()["cookies_browser"] == "chrome"
    assert res.json()["rate_limit_mbps"] == 2.0

    # Reset cleanly so other tests aren't affected
    client.put(
        "/api/v1/system/network",
        json={"proxy_url": "", "cookies_browser": "", "rate_limit_mbps": 0.0},
    )


def test_download_video_with_trim_sponsorblock_and_network(tmp_path):
    captured = {}

    class FakeYDL:
        def __init__(self, opts):
            captured.update(opts)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def extract_info(self, url, download=True):
            return {"title": "Clipped", "id": "xyz", "extractor_key": "Youtube"}

        def prepare_filename(self, info):
            return str(tmp_path / "Clipped [xyz].mp4")

    with patch("app.services.downloader.yt_dlp.YoutubeDL", FakeYDL):
        download_video(
            url="https://www.youtube.com/watch?v=xyz",
            download_dir=tmp_path,
            preset=QualityPreset.P1080,
            format_id=None,
            progress_hook=lambda d: None,
            clip_start="00:10",
            clip_end="00:45",
            sponsorblock=True,
            proxy_url="socks5://127.0.0.1:1080",
            cookies_browser="edge",
            rate_limit_mbps=5.0,
        )

    assert captured["proxy"] == "socks5://127.0.0.1:1080"
    assert captured["cookiesfrombrowser"] == ("edge",)
    assert captured["ratelimit"] == 5 * 1024 * 1024
    assert captured["force_keyframes_at_cuts"] is True
    assert callable(captured["download_ranges"])
    pp_keys = [p["key"] for p in captured["postprocessors"]]
    assert "SponsorBlock" in pp_keys
    assert "ModifyChapters" in pp_keys


def test_build_output_template_folder_organization(tmp_path):
    assert _build_output_template(tmp_path, FolderOrganization.FLAT).startswith(str(tmp_path))
    plat_tpl = _build_output_template(tmp_path, FolderOrganization.PLATFORM)
    assert "extractor_key" in plat_tpl
    creator_tpl = _build_output_template(tmp_path, FolderOrganization.PLATFORM_UPLOADER)
    assert "extractor_key" in creator_tpl
    assert "uploader" in creator_tpl


def test_presets_crud_and_folder_organization():
    # Default seeded presets exist
    list_res = client.get("/api/v1/presets")
    assert list_res.status_code == 200
    assert len(list_res.json()) >= 3

    # Create a custom preset
    create_res = client.post(
        "/api/v1/presets",
        json={
            "name": "My 720p Podcast",
            "preset": "720p",
            "audio_format": "mp3",
            "audio_bitrate": "192",
            "embed_metadata": True,
            "sponsorblock": True,
        },
    )
    assert create_res.status_code == 201
    preset_id = create_res.json()["id"]
    assert create_res.json()["name"] == "My 720p Podcast"

    # Delete custom preset
    del_res = client.delete(f"/api/v1/presets/{preset_id}")
    assert del_res.status_code == 200

    # Folder organization persists in network settings
    net_res = client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "",
            "cookies_browser": "",
            "rate_limit_mbps": 0.0,
            "folder_organization": "platform_uploader",
        },
    )
    assert net_res.status_code == 200
    assert net_res.json()["folder_organization"] == "platform_uploader"

    # Reset cleanly
    client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "",
            "cookies_browser": "",
            "rate_limit_mbps": 0.0,
            "folder_organization": "flat",
            "max_concurrent": 2,
            "auto_retry": True,
        },
    )


def test_concurrency_and_auto_retry_settings():
    res = client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "",
            "cookies_browser": "",
            "rate_limit_mbps": 0.0,
            "folder_organization": "flat",
            "max_concurrent": 4,
            "auto_retry": False,
        },
    )
    assert res.status_code == 200
    assert res.json()["max_concurrent"] == 4
    assert res.json()["auto_retry"] is False

    # Reset cleanly
    client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "",
            "cookies_browser": "",
            "rate_limit_mbps": 0.0,
            "folder_organization": "flat",
            "max_concurrent": 2,
            "auto_retry": True,
        },
    )


def test_gif_format_selector():
    assert "height<=480" in build_format_selector(QualityPreset.GIF, None)


def test_subscriptions_crud_and_check(tmp_path):
    create_res = client.post(
        "/api/v1/subscriptions",
        json={
            "name": "Test Channel",
            "url": "https://www.youtube.com/@testchannel",
            "preset": "1080p",
            "check_latest": 5,
        },
    )
    assert create_res.status_code == 201
    sub_id = create_res.json()["id"]

    list_res = client.get("/api/v1/subscriptions")
    assert list_res.status_code == 200
    assert any(s["id"] == sub_id for s in list_res.json())

    mock_playlist = VideoMetadata(
        url="https://www.youtube.com/@testchannel",
        title="Test Channel",
        platform="YouTube",
        media_type="playlist",
        playlist_items=[
            PlaylistItem(index=1, id="v1", title="Video 1", url="https://www.youtube.com/watch?v=subvid1"),
            PlaylistItem(index=2, id="v2", title="Video 2", url="https://www.youtube.com/watch?v=subvid2"),
        ],
    )
    out_file = tmp_path / "sub.mp4"
    out_file.write_bytes(b"video")

    with (
        patch("app.api.routes.inspect_url", return_value=mock_playlist),
        patch(
            "app.services.job_manager.download_video",
            return_value={"title": "Sub Video", "platform": "YouTube", "filename": str(out_file)},
        ),
    ):
        chk = client.post(f"/api/v1/subscriptions/{sub_id}/check")
        assert chk.status_code == 200
        chk_data = chk.json()
        assert len(chk_data["queued"]) == 2
        assert chk_data["skipped_duplicates"] == 0

        # Second check should skip both as duplicates
        chk2 = client.post(f"/api/v1/subscriptions/{sub_id}/check")
        assert chk2.status_code == 200
        assert len(chk2.json()["queued"]) == 0
        assert chk2.json()["skipped_duplicates"] == 2

        for j in chk_data["queued"]:
            client.delete(f"/api/v1/downloads/{j['id']}")

    del_res = client.delete(f"/api/v1/subscriptions/{sub_id}")
    assert del_res.status_code == 200


def test_cookies_file_and_export_backup():
    status_res = client.get("/api/v1/system/cookies-file")
    assert status_res.status_code == 200
    assert status_res.json()["loaded"] is False

    up_res = client.post(
        "/api/v1/system/cookies-file",
        json={"content": "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tabc"},
    )
    assert up_res.status_code == 200
    assert up_res.json()["loaded"] is True

    exp_res = client.get("/api/v1/system/export")
    assert exp_res.status_code == 200
    assert "video-downloader-backup.json" in exp_res.headers.get("content-disposition", "")
    data = exp_res.json()
    assert "presets" in data and "subscriptions" in data and "downloads" in data

    del_res = client.delete("/api/v1/system/cookies-file")
    assert del_res.status_code == 200
    assert del_res.json()["loaded"] is False


def test_system_status_includes_storage_stats():
    res = client.get("/api/v1/system/status")
    assert res.status_code == 200
    data = res.json()
    assert "storage_bytes" in data
    assert "file_count" in data
    assert isinstance(data["storage_bytes"], int)
    assert isinstance(data["file_count"], int)
    assert data["storage_bytes"] >= 0
    assert data["file_count"] >= 0


def test_delete_job_with_disk_file_and_traversal_guard(tmp_path):
    import time
    from app.api import routes

    download_dir = routes.job_manager._download_dir
    download_dir.mkdir(parents=True, exist_ok=True)
    inside_file = download_dir / "test_inside_delete.mp4"
    inside_file.write_bytes(b"1234567890")

    outside_file = tmp_path / "outside_secret.txt"
    outside_file.write_bytes(b"do_not_delete")

    def _wait_completed(job_id: str) -> None:
        for _ in range(40):
            j = client.get(f"/api/v1/downloads/{job_id}").json()
            if j["status"] == "completed":
                return
            time.sleep(0.05)
        raise AssertionError(f"Job {job_id} did not complete in time")

    # Job 1: inside download_dir -> should be deleted from disk
    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Mock Video", "platform": "YouTube", "filename": str(inside_file)},
    ):
        job1_res = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=del_inside_1", "preset": "best"},
        )
        assert job1_res.status_code == 202
        job1_id = job1_res.json()["id"]
        _wait_completed(job1_id)

        del1 = client.delete(f"/api/v1/downloads/{job1_id}?delete_file=true")
        assert del1.status_code == 200
        assert not inside_file.exists()

    # Job 2: outside download_dir -> DB record removed, but outside file MUST remain intact
    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Mock Outside", "platform": "YouTube", "filename": str(outside_file)},
    ):
        job2_res = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=del_outside_2", "preset": "best"},
        )
        assert job2_res.status_code == 202
        job2_id = job2_res.json()["id"]
        _wait_completed(job2_id)

        del2 = client.delete(f"/api/v1/downloads/{job2_id}?delete_file=true")
        assert del2.status_code == 200
        assert outside_file.exists()

    # Bulk delete with delete_files=true
    bulk_file = download_dir / "test_bulk_delete.mp4"
    bulk_file.write_bytes(b"bulk")
    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Mock Bulk", "platform": "YouTube", "filename": str(bulk_file)},
    ):
        job3_res = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=del_bulk_3", "preset": "best"},
        )
        assert job3_res.status_code == 202
        job3_id = job3_res.json()["id"]
        _wait_completed(job3_id)

        bulk_res = client.post(
            "/api/v1/downloads/bulk-delete",
            json={"ids": [job3_id], "delete_files": True},
        )
        assert bulk_res.status_code == 200
        assert bulk_res.json()["removed"] == 1
        assert not bulk_file.exists()


def test_lan_url_and_backup_import():
    lan_res = client.get("/api/v1/system/lan-url")
    assert lan_res.status_code == 200
    assert "ip" in lan_res.json()

    imp_res = client.post(
        "/api/v1/system/import",
        json={
            "presets": [{"id": "preset-imp-1", "name": "Imported 720p", "preset": "720p"}],
            "subscriptions": [
                {
                    "id": "sub-imp-1",
                    "name": "Imported Channel",
                    "url": "https://www.youtube.com/@imported_channel_test",
                    "preset": "1080p",
                    "check_latest": 5,
                }
            ],
            "downloads": [],
        },
    )
    assert imp_res.status_code == 200
    data = imp_res.json()
    assert data["imported_presets"] == 1
    assert data["imported_subscriptions"] == 1

    # Duplicate import skips cleanly
    imp_dup = client.post(
        "/api/v1/system/import",
        json={
            "presets": [{"id": "preset-imp-1", "name": "Imported 720p", "preset": "720p"}],
            "subscriptions": [],
            "downloads": [],
        },
    )
    assert imp_dup.status_code == 200
    assert imp_dup.json()["imported_presets"] == 0


def test_filename_template_auto_check_and_scheduled_download():
    from pathlib import Path
    import time
    from app.models.schemas import FilenameTemplate, FolderOrganization
    from app.services.downloader import _build_output_template

    tpl_uploader = _build_output_template(
        Path("/tmp/dl"), FolderOrganization.FLAT, FilenameTemplate.UPLOADER_TITLE
    )
    assert "%(uploader,channel|Unknown)" in tpl_uploader
    tpl_date = _build_output_template(
        Path("/tmp/dl"), FolderOrganization.FLAT, FilenameTemplate.DATE_TITLE
    )
    assert "%(upload_date>" in tpl_date

    net_res = client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "",
            "cookies_browser": "",
            "rate_limit_mbps": 0.0,
            "folder_organization": "flat",
            "filename_template": "uploader_title",
            "max_concurrent": 2,
            "auto_retry": True,
            "auto_check_hours": 6,
        },
    )
    assert net_res.status_code == 200
    assert net_res.json()["filename_template"] == "uploader_title"
    assert net_res.json()["auto_check_hours"] == 6

    future_ts = time.time() + 3600
    sched_res = client.post(
        "/api/v1/downloads",
        json={
            "url": "https://www.youtube.com/watch?v=sched_test_1",
            "preset": "best",
            "scheduled_for": future_ts,
        },
    )
    assert sched_res.status_code == 202
    job = sched_res.json()
    assert job["status"] == "queued"
    assert job["eta"] and job["eta"].startswith("Scheduled ")

    cancel_res = client.post(f"/api/v1/downloads/{job['id']}/cancel")
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"
    client.delete(f"/api/v1/downloads/{job['id']}")


def test_local_convert_job():
    import time
    from app.api import routes

    dl_dir = routes.job_manager._download_dir
    dl_dir.mkdir(parents=True, exist_ok=True)
    src_file = dl_dir / "convert_source.mp4"
    src_file.write_bytes(b"video_bytes")
    out_file = dl_dir / "convert_source.mp3"
    out_file.write_bytes(b"mp3_bytes")

    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Convert Source", "platform": "YouTube", "filename": str(src_file)},
    ):
        res = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=conv_src_1", "preset": "best"},
        )
        assert res.status_code == 202
        src_id = res.json()["id"]
        for _ in range(40):
            if client.get(f"/api/v1/downloads/{src_id}").json()["status"] == "completed":
                break
            time.sleep(0.05)

    with patch("app.services.job_manager.convert_local_media", return_value=out_file):
        conv_res = client.post(
            f"/api/v1/downloads/{src_id}/convert",
            json={"mode": "mp3"},
        )
        assert conv_res.status_code == 202
        conv_id = conv_res.json()["id"]
        for _ in range(40):
            j = client.get(f"/api/v1/downloads/{conv_id}").json()
            if j["status"] == "completed":
                assert j["filename"] == str(out_file)
                break
            time.sleep(0.05)
        else:
            raise AssertionError("Converted job did not complete")

        client.delete(f"/api/v1/downloads/{conv_id}?delete_file=true")
        client.delete(f"/api/v1/downloads/{src_id}?delete_file=true")


def test_auto_cleanup_ttl_and_server_mode_guards():
    import os
    import time
    from app.api import routes
    from app.core.config import settings

    status_res = client.get("/api/v1/system/status")
    assert status_res.status_code == 200
    assert "server_mode" in status_res.json()

    dl_dir = routes.job_manager._download_dir
    dl_dir.mkdir(parents=True, exist_ok=True)
    old_file = dl_dir / "expired_old.mp4"
    fresh_file = dl_dir / "fresh_recent.mp4"
    old_file.write_bytes(b"old")
    fresh_file.write_bytes(b"fresh")

    old_ts = time.time() - (30 * 60)
    os.utime(old_file, (old_ts, old_ts))

    net_res = client.put(
        "/api/v1/system/network",
        json={
            "proxy_url": "",
            "cookies_browser": "",
            "rate_limit_mbps": 0.0,
            "folder_organization": "flat",
            "filename_template": "title",
            "max_concurrent": 2,
            "auto_retry": True,
            "auto_check_hours": 0,
            "auto_cleanup_minutes": 15,
        },
    )
    assert net_res.status_code == 200
    assert net_res.json()["auto_cleanup_minutes"] == 15

    removed = routes.job_manager.cleanup_expired_files()
    assert removed >= 1
    assert not old_file.exists()
    assert fresh_file.exists()
    fresh_file.unlink(missing_ok=True)

    # Server mode disables desktop-only choose-folder and reveal
    prev_mode = settings.server_mode
    try:
        settings.server_mode = True
        assert client.post("/api/v1/system/choose-folder").status_code == 400
        assert client.post("/api/v1/downloads/anyid/reveal").status_code == 400
    finally:
        settings.server_mode = prev_mode
        client.put(
            "/api/v1/system/network",
            json={
                "proxy_url": "",
                "cookies_browser": "",
                "rate_limit_mbps": 0.0,
                "folder_organization": "flat",
                "filename_template": "title",
                "max_concurrent": 2,
                "auto_retry": True,
                "auto_check_hours": 0,
                "auto_cleanup_minutes": 0,
            },
        )


def test_srt_to_clean_text_and_subtitles_preset(tmp_path):
    import time
    from app.services.downloader import _srt_to_clean_text

    sample_srt = (
        "1\n00:00:01,000 --> 00:00:03,000\n<b>Hello world</b>\n\n"
        "2\n00:00:03,000 --> 00:00:05,000\nHello world\n\n"
        "3\n00:00:05,000 --> 00:00:07,000\nSecond line\n"
    )
    cleaned = _srt_to_clean_text(sample_srt)
    assert cleaned == "Hello world\nSecond line"

    txt_out = tmp_path / "sample.en.txt"
    txt_out.write_text(cleaned, encoding="utf-8")
    with patch(
        "app.services.job_manager.download_subtitles_only",
        return_value={"title": "Sample (en)", "platform": "YouTube", "filename": str(txt_out)},
    ):
        res = client.post(
            "/api/v1/downloads",
            json={
                "url": "https://www.youtube.com/watch?v=sub_only_1",
                "preset": "transcript",
                "subtitle_lang": "en",
            },
        )
        assert res.status_code == 202
        jid = res.json()["id"]
        for _ in range(40):
            j = client.get(f"/api/v1/downloads/{jid}").json()
            if j["status"] == "completed":
                assert j["filename"] == str(txt_out)
                break
            time.sleep(0.05)
        else:
            raise AssertionError("Transcript job did not complete")
        client.delete(f"/api/v1/downloads/{jid}")


def test_force_redownload_and_server_rate_limiter():
    from app.api import routes
    from app.core.config import settings

    with patch(
        "app.services.job_manager.download_video",
        return_value={"title": "Dup Test", "platform": "YouTube", "filename": None},
    ):
        first = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=force_dup_1", "preset": "best"},
        )
        assert first.status_code == 202
        dup = client.post(
            "/api/v1/downloads",
            json={"url": "https://www.youtube.com/watch?v=force_dup_1", "preset": "best"},
        )
        assert dup.status_code == 409
        forced = client.post(
            "/api/v1/downloads",
            json={
                "url": "https://www.youtube.com/watch?v=force_dup_1",
                "preset": "best",
                "force": True,
            },
        )
        assert forced.status_code == 202
        client.delete(f"/api/v1/downloads/{first.json()['id']}")
        client.delete(f"/api/v1/downloads/{forced.json()['id']}")

    prev_mode = settings.server_mode
    prev_limit = routes.SERVER_RATE_LIMIT_PER_MIN
    try:
        settings.server_mode = True
        routes.SERVER_RATE_LIMIT_PER_MIN = 2
        routes._rate_hits.clear()
        with patch("app.api.routes.inspect_url", side_effect=RuntimeError("skip")):
            r1 = client.post("/api/v1/inspect", json={"url": "https://www.youtube.com/watch?v=rl1"})
            r2 = client.post("/api/v1/inspect", json={"url": "https://www.youtube.com/watch?v=rl2"})
            r3 = client.post("/api/v1/inspect", json={"url": "https://www.youtube.com/watch?v=rl3"})
            assert r1.status_code == 400
            assert r2.status_code == 400
            assert r3.status_code == 429
    finally:
        settings.server_mode = prev_mode
        routes.SERVER_RATE_LIMIT_PER_MIN = prev_limit
        routes._rate_hits.clear()


def test_prioritize_queued_job():
    import time

    future_ts = time.time() + 3600
    res = client.post(
        "/api/v1/downloads",
        json={
            "url": "https://www.youtube.com/watch?v=prio_test_1",
            "preset": "best",
            "scheduled_for": future_ts,
        },
    )
    assert res.status_code == 202
    job_id = res.json()["id"]

    prio_res = client.post(f"/api/v1/downloads/{job_id}/prioritize")
    assert prio_res.status_code == 200
    assert prio_res.json()["eta"] == "Priority (Next)"

    client.post(f"/api/v1/downloads/{job_id}/cancel")
    client.delete(f"/api/v1/downloads/{job_id}")


def test_server_mode_isolates_downloads_per_session():
    from app.core.config import settings
    from app.main import app

    prev_mode = settings.server_mode
    try:
        settings.server_mode = True
        with (
            patch(
                "app.services.job_manager.download_video",
                return_value={"title": "Private Video", "platform": "YouTube", "filename": None},
            ),
            TestClient(app) as client_a,
            TestClient(app) as client_b,
        ):
            res_a = client_a.post(
                "/api/v1/downloads",
                json={"url": "https://www.youtube.com/watch?v=priv_sess_1", "preset": "best"},
            )
            assert res_a.status_code == 202
            job_a_id = res_a.json()["id"]
            assert "owner_id" not in res_a.json()

            # Client A sees its own job
            list_a = client_a.get("/api/v1/downloads").json()
            assert any(j["id"] == job_a_id for j in list_a)

            # Client B sees an empty/isolated list and cannot access or delete Client A's job
            list_b = client_b.get("/api/v1/downloads").json()
            assert all(j["id"] != job_a_id for j in list_b)
            assert client_b.get(f"/api/v1/downloads/{job_a_id}").status_code == 404
            assert client_b.delete(f"/api/v1/downloads/{job_a_id}").status_code == 404

            # Client B can download the same URL independently without hitting A's duplicate check
            res_b = client_b.post(
                "/api/v1/downloads",
                json={"url": "https://www.youtube.com/watch?v=priv_sess_1", "preset": "best"},
            )
            assert res_b.status_code == 202
            job_b_id = res_b.json()["id"]
            assert job_b_id != job_a_id

            client_a.delete(f"/api/v1/downloads/{job_a_id}")
            client_b.delete(f"/api/v1/downloads/{job_b_id}")
    finally:
        settings.server_mode = prev_mode
