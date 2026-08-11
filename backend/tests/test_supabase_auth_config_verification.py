"""Contract tests for the remote Supabase Auth deployment gate."""

import json
from pathlib import Path
from unittest.mock import patch

from scripts.verify_supabase_auth_config import (
    EXPECTED_OTP_EXPIRY,
    VerificationError,
    _parse_otp_expiry,
    fetch_remote_otp_expiry,
    fetch_remote_project,
    main,
)


def test_parse_otp_expiry_accepts_supported_management_api_shapes():
    assert (
        _parse_otp_expiry({"mailer_otp_exp": EXPECTED_OTP_EXPIRY})
        == EXPECTED_OTP_EXPIRY
    )
    assert (
        _parse_otp_expiry({"otp_expiry": str(EXPECTED_OTP_EXPIRY)})
        == EXPECTED_OTP_EXPIRY
    )
    assert _parse_otp_expiry({"mailer_otp_exp": "invalid"}) is None
    assert _parse_otp_expiry([]) is None


def test_fetch_remote_otp_expiry_uses_project_ref_and_bearer_token_without_logging_it():
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def read(self):
            return json.dumps({"mailer_otp_exp": EXPECTED_OTP_EXPIRY}).encode()

    with patch(
        "scripts.verify_supabase_auth_config.urlopen", return_value=Response()
    ) as mocked:
        assert (
            fetch_remote_otp_expiry("project-ref", "access-token")
            == EXPECTED_OTP_EXPIRY
        )

    request = mocked.call_args.args[0]
    assert request.full_url.endswith("/v1/projects/project-ref/config/auth")
    assert request.get_header("Authorization") == "Bearer access-token"


def test_main_fails_closed_and_writes_secret_free_artifact_on_mismatch(tmp_path: Path):
    artifact = tmp_path / "artifacts" / "supabase-auth-config-verification.json"
    with patch(
        "scripts.verify_supabase_auth_config.fetch_remote_otp_expiry",
        return_value=EXPECTED_OTP_EXPIRY - 1,
    ):
        assert (
            main(
                [
                    "--project-ref",
                    "project-ref",
                    "--access-token",
                    "access-token",
                    "--artifact",
                    str(artifact),
                ]
            )
            == 1
        )

    payload = json.loads(artifact.read_text(encoding="utf-8"))
    assert payload == {
        "expected": EXPECTED_OTP_EXPIRY,
        "found": EXPECTED_OTP_EXPIRY - 1,
        "result": "failed",
        "timestamp": payload["timestamp"],
    }
    assert "access-token" not in artifact.read_text(encoding="utf-8")


def test_main_fails_when_remote_verification_credentials_are_missing(tmp_path: Path):
    artifact = tmp_path / "verification.json"
    with patch.dict("os.environ", {}, clear=True):
        assert main(["--artifact", str(artifact)]) == 1
    assert json.loads(artifact.read_text(encoding="utf-8"))["result"] == "failed"


def test_fetch_remote_otp_expiry_rejects_missing_expiry():
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def read(self):
            return b"{}"

    with patch("scripts.verify_supabase_auth_config.urlopen", return_value=Response()):
        try:
            fetch_remote_otp_expiry("project-ref", "access-token")
        except VerificationError as error:
            assert str(error) == "Supabase Auth response did not contain OTP expiry"
        else:
            raise AssertionError("missing OTP expiry must fail closed")


def test_fetch_remote_project_reads_identity_without_logging_credentials():
    class Response:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc_value, traceback):
            return False

        def read(self):
            return b'{"ref":"project-ref","name":"SL Academy CI Staging"}'

    with patch(
        "scripts.verify_supabase_auth_config.urlopen", return_value=Response()
    ) as mocked:
        assert fetch_remote_project("project-ref", "access-token") == {
            "ref": "project-ref",
            "name": "SL Academy CI Staging",
        }

    request = mocked.call_args.args[0]
    assert request.full_url.endswith("/v1/projects/project-ref")
    assert request.get_header("Authorization") == "Bearer access-token"
