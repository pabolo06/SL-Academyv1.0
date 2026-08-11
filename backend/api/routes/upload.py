import logging
import re
from io import BytesIO

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from pydantic import BaseModel
from supabase import Client

from core.database import get_db
from utils.file_validation import file_validator
from utils.rate_limiter import _get_client_ip, rate_limiter
from utils.session import get_current_user

logger = logging.getLogger(__name__)

UPLOAD_MAX_PER_HOUR = 20
UPLOAD_WINDOW_SECONDS = 60 * 60

router = APIRouter()
STORAGE_PATH_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$")


class UploadResponse(BaseModel):
    """File upload response"""

    url: str
    filename: str


@router.post("/image", response_model=UploadResponse)
async def upload_image(
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Upload image file to Supabase Storage

    - **file**: Image file (JPEG, PNG, WebP, max 5MB)

    Validates file size and type using magic bytes
    Generates random filename for security
    Uploads to Supabase Storage with RLS
    Returns signed URL
    """
    try:
        ip = _get_client_ip(request)
        is_allowed, retry_after = await rate_limiter.check_rate_limit(
            identifier=f"upload:{ip}:{current_user['user_id']}",
            max_requests=UPLOAD_MAX_PER_HOUR,
            window_seconds=UPLOAD_WINDOW_SECONDS,
        )
        if not is_allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many upload requests. Please try again later.",
                headers={"Retry-After": str(retry_after)},
            )
        # Validate image
        mime_type, random_filename = await file_validator.validate_image(file)

        # Read file content
        file_content = await file.read()

        # Upload to Supabase Storage
        # Storage bucket: 'images'
        # Path: {hospital_id}/{random_filename}
        storage_path = f"{current_user['hospital_id']}/{random_filename}"

        # Use service client for storage — user JWT client hits RLS on storage.objects
        from core.database import Database

        svc = Database.get_client()

        try:
            svc.storage.from_("images").upload(
                path=storage_path,
                file=file_content,
                file_options={"content-type": mime_type},
            )
        except Exception as e:
            logger.error(f"Supabase storage upload failed: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to upload image",
            )

        # Log file upload
        from utils.audit_logger import audit_logger

        await audit_logger.log_file_upload(
            db=db,
            user_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            filename=random_filename,
            file_type=mime_type,
            file_size=len(file_content),
        )

        # Get signed URL (valid for 1 year)
        signed_url_response = svc.storage.from_("images").create_signed_url(
            path=storage_path, expires_in=31536000  # 1 year in seconds
        )

        signed_url = signed_url_response.get("signedURL")

        if not signed_url:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to generate signed URL",
            )

        logger.info(f"Image uploaded: {random_filename} by {current_user['email']}")

        return UploadResponse(url=signed_url, filename=random_filename)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error uploading image: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while uploading image",
        )


class VideoPathRequest(BaseModel):
    path: str


def _hospital_scoped_video_path(path: str, hospital_id: str) -> str:
    """Return a normalized video path scoped to the current hospital."""
    normalized = (path or "").strip().lstrip("/")
    if (
        not normalized
        or not STORAGE_PATH_PATTERN.fullmatch(normalized)
        or any(part in {"", ".", ".."} for part in normalized.split("/"))
    ):
        raise HTTPException(status_code=400, detail="Invalid video path")

    prefix = f"{hospital_id}/"
    if normalized.startswith(prefix):
        return normalized
    return f"{prefix}{normalized}"


@router.post("/video-presigned")
async def create_video_presigned_upload(
    body: VideoPathRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Generate a presigned upload URL for a video.
    Browser uploads directly to this URL (PUT, no auth header required).
    Bypasses RLS entirely — service client generates the signed URL.
    """
    if current_user.get("role") != "manager":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Managers only"
        )
    try:
        from core.database import Database

        svc = Database.get_client()
        storage_path = _hospital_scoped_video_path(
            body.path, current_user["hospital_id"]
        )
        result = svc.storage.from_("videos").create_signed_upload_url(storage_path)
        # storage3 v0.9.0 returns TypedDict with snake_case keys: path, signed_url, token
        # Older versions may use camelCase signedURL — check both
        token = result.get("token")
        signed_url = (
            result.get("signedURL") or result.get("signed_url") or result.get("url")
        )
        if not token:
            # Extract token from signed_url as fallback
            if signed_url and "token=" in signed_url:
                token = signed_url.split("token=")[-1]
        if not token:
            logger.error(f"create_signed_upload_url returned no token: {result}")
            raise HTTPException(
                status_code=500, detail="Failed to generate presigned URL"
            )
        # Return token + path so frontend can construct the URL itself
        # (avoids double-slash bug in storage3 httpx base_url construction)
        return {"token": token, "path": storage_path}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"video-presigned error: {type(e).__name__}: {e}")
        raise HTTPException(status_code=500, detail="Failed to generate presigned URL")


@router.post("/sign-video")
async def sign_video_url(
    body: VideoPathRequest,
    current_user: dict = Depends(get_current_user),
):
    """
    Generate a signed read URL for a video already uploaded.
    Uses service client to bypass RLS on storage.objects.
    """
    if current_user.get("role") != "manager":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Managers only"
        )
    try:
        from core.database import Database

        svc = Database.get_client()
        storage_path = _hospital_scoped_video_path(
            body.path, current_user["hospital_id"]
        )
        response = svc.storage.from_("videos").create_signed_url(
            path=storage_path,
            expires_in=31536000,
        )
        signed_url = response.get("signedURL") or response.get("signedUrl")
        if not signed_url:
            raise HTTPException(status_code=500, detail="Failed to generate signed URL")
        return {"url": signed_url}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"sign-video error: {e}")
        raise HTTPException(status_code=500, detail="Failed to generate signed URL")


@router.post("/spreadsheet")
async def upload_spreadsheet(
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    """
    Upload and parse spreadsheet file

    - **file**: Spreadsheet file (CSV, XLSX, max 10MB)

    Validates file size and type using magic bytes
    Parses file in sandboxed environment
    Limits to 10,000 rows
    Returns parsed data
    """
    try:
        ip = _get_client_ip(request)
        is_allowed, retry_after = await rate_limiter.check_rate_limit(
            identifier=f"upload:{ip}:{current_user['user_id']}",
            max_requests=UPLOAD_MAX_PER_HOUR,
            window_seconds=UPLOAD_WINDOW_SECONDS,
        )
        if not is_allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many upload requests. Please try again later.",
                headers={"Retry-After": str(retry_after)},
            )
        # Validate spreadsheet
        mime_type, random_filename = await file_validator.validate_spreadsheet(file)

        # Read file content
        file_content = await file.read()

        # Parse spreadsheet based on type
        try:
            import pandas as pd

            if mime_type == "text/csv":
                df = pd.read_csv(BytesIO(file_content))
            else:  # Excel files
                df = pd.read_excel(BytesIO(file_content))
        except Exception as e:
            logger.error(f"Failed to parse spreadsheet: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Failed to parse spreadsheet. Please check file format.",
            )

        # Limit to 10,000 rows
        if len(df) > 10000:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Spreadsheet exceeds 10,000 row limit",
            )

        # Convert to list of dicts
        data = df.to_dict(orient="records")

        logger.info(f"Spreadsheet parsed: {len(data)} rows by {current_user['email']}")

        return {"rows": len(data), "columns": list(df.columns), "data": data}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error processing spreadsheet: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An error occurred while processing spreadsheet",
        )
