"""Verify the remote Supabase Auth OTP expiry before deployment."""

import argparse
import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


EXPECTED_OTP_EXPIRY = 604800
DEFAULT_ARTIFACT = Path("artifacts/supabase-auth-config-verification.json")
MANAGEMENT_API_BASE = "https://api.supabase.com/v1/projects"


class VerificationError(RuntimeError):
    """Raised when the remote configuration cannot be verified safely."""


def _parse_otp_expiry(payload: Any) -> Optional[int]:
    if not isinstance(payload, dict):
        return None
    value = payload.get("mailer_otp_exp")
    if value is None:
        value = payload.get("otp_expiry")
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def fetch_remote_otp_expiry(project_ref: str, access_token: str) -> int:
    """Read only the OTP expiry field from Supabase's Management API."""
    url = f"{MANAGEMENT_API_BASE}/{quote(project_ref, safe='')}/config/auth"
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            "Authorization": f"Bearer {access_token}",
        },
        method="GET",
    )
    try:
        with urlopen(request, timeout=20) as response:  # nosec B310: fixed HTTPS URL
            payload = json.loads(response.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
        raise VerificationError(
            "Supabase Auth configuration could not be read"
        ) from exc

    value = _parse_otp_expiry(payload)
    if value is None:
        raise VerificationError("Supabase Auth response did not contain OTP expiry")
    return value


def fetch_remote_project(project_ref: str, access_token: str) -> dict[str, Any]:
    """Read non-secret identity metadata for a Supabase project."""
    url = f"{MANAGEMENT_API_BASE}/{quote(project_ref, safe='')}"
    request = Request(
        url,
        headers={
            "Accept": "application/json",
            "Authorization": f"Bearer {access_token}",
        },
        method="GET",
    )
    try:
        with urlopen(request, timeout=20) as response:  # nosec B310: fixed HTTPS URL
            payload = json.loads(response.read().decode("utf-8"))
    except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
        raise VerificationError("Supabase project identity could not be read") from exc

    if not isinstance(payload, dict):
        raise VerificationError("Supabase project identity response was invalid")
    return payload


def _write_artifact(path: Path, found: Optional[int], result: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    artifact = {
        "expected": EXPECTED_OTP_EXPIRY,
        "found": found,
        "result": result,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    path.write_text(json.dumps(artifact, indent=2) + "\n", encoding="utf-8")


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--project-ref",
        default=os.getenv("SUPABASE_PROJECT_REF") or os.getenv("SUPABASE_PROJECT_ID"),
    )
    parser.add_argument("--access-token", default=os.getenv("SUPABASE_ACCESS_TOKEN"))
    parser.add_argument("--artifact", type=Path, default=DEFAULT_ARTIFACT)
    args = parser.parse_args(argv)

    found: Optional[int] = None
    result = "failed"
    try:
        if not args.project_ref or not args.access_token:
            raise VerificationError(
                "Supabase verification credentials are not configured"
            )
        found = fetch_remote_otp_expiry(args.project_ref, args.access_token)
        if found != EXPECTED_OTP_EXPIRY:
            raise VerificationError(
                "Supabase Auth OTP expiry does not match the required value"
            )
        result = "passed"
    except VerificationError:
        print("Supabase Auth configuration verification failed.", file=sys.stderr)
    finally:
        try:
            _write_artifact(args.artifact, found, result)
        except OSError:
            print(
                "Could not write Supabase Auth verification artifact.", file=sys.stderr
            )
            return 1

    if result != "passed":
        return 1
    print("Supabase Auth configuration verification passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
