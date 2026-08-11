"""
Unit tests for public YouTube metadata endpoints.
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from api.routes import youtube  # noqa: E402
from utils.rate_limiter import check_youtube_duration_rate_limit  # noqa: E402


def _make_client() -> TestClient:
    app = FastAPI()
    app.dependency_overrides[check_youtube_duration_rate_limit] = lambda: None
    app.include_router(youtube.router, prefix="/api")
    return TestClient(app)


def test_youtube_duration_rejects_invalid_video_id():
    client = _make_client()

    response = client.get(
        "/api/youtube/duration", params={"videoId": "../../etc/passwd"}
    )

    assert response.status_code == 422


def test_youtube_duration_accepts_valid_video_id(monkeypatch):
    async def fake_duration(video_id: str) -> int:
        assert video_id == "dQw4w9WgXcQ"
        return 213

    monkeypatch.setattr(youtube, "get_youtube_duration_simple", fake_duration)
    client = _make_client()

    response = client.get("/api/youtube/duration", params={"videoId": "dQw4w9WgXcQ"})

    assert response.status_code == 200
    assert response.json() == {
        "videoId": "dQw4w9WgXcQ",
        "duration": 213,
        "success": True,
    }
