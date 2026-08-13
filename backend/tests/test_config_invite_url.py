"""Configuration contracts for invite and recovery URLs."""

import os
import sys

import pytest
from pydantic import ValidationError

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

for _key, _value in {
    "SUPABASE_URL": "https://test-project-abc123.supabase.co",
    "SESSION_SECRET_KEY": "test-session-secret-key-at-least-32-chars-ok!",
    "FRONTEND_URL": "http://localhost:3000",
}.items():
    os.environ.setdefault(_key, _value)

from core.config import Settings  # noqa: E402


BASE_SETTINGS = {
    "supabase_url": "https://test-project-abc123.supabase.co",
    "session_secret_key": "test-session-secret-key-at-least-32-chars-ok!",
    "environment": "development",
}


def test_settings_reject_missing_invite_base_url():
    with pytest.raises(ValidationError, match="FRONTEND_URL or SITE_URL"):
        Settings(
            **BASE_SETTINGS,
            frontend_url="",
            site_url="",
            _env_file=None,
        )


@pytest.mark.parametrize(
    ("frontend_url", "site_url"),
    [
        ("https://app.example.test", ""),
        ("", "https://site.example.test"),
    ],
)
def test_settings_accept_each_invite_base_url(frontend_url: str, site_url: str):
    configured = Settings(
        **BASE_SETTINGS,
        frontend_url=frontend_url,
        site_url=site_url,
        _env_file=None,
    )

    assert configured.frontend_url == frontend_url
    assert configured.site_url == site_url
