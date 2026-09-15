"""
SL Academy Platform - Track Management Routes
Handles track CRUD operations with hospital isolation and RBAC
"""

import logging
from pathlib import Path
from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from postgrest.types import ReturnMethod
from supabase import Client

from core.cache import cached, invalidate_cache
from core.database import get_admin_db, get_db
from middleware.auth import require_role
from models.tracks import (
    Track,
    TrackAttachment,
    TrackCreate,
    TrackModule,
    TrackModuleCreate,
    TrackModuleUpdate,
    TrackUpdate,
    TrackWithLessons,
)
from utils.file_validation import file_validator
from utils.rate_limiter import _get_client_ip, rate_limiter
from utils.session import get_current_user

logger = logging.getLogger(__name__)
INTERNAL_ERROR_MESSAGE = "Erro interno ao processar a requisição. Tente novamente."

TRACK_DOCUMENTS_BUCKET = "track-documents"
ATTACHMENT_SIGNED_URL_TTL_SECONDS = 3600
ATTACHMENT_UPLOAD_MAX_PER_HOUR = 20
ATTACHMENT_UPLOAD_WINDOW_SECONDS = 60 * 60

router = APIRouter()


@router.get("", response_model=List[Track])
@cached(ttl=600, prefix="tracks")  # 10 minutes cache
async def get_tracks(
    request: Request,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get all tracks for current user's hospital

    Automatically filtered by hospital_id via RLS
    Cached for 10 minutes
    """
    try:
        # Query tracks with lesson count
        response = (
            db.table("tracks")
            .select("*, lessons(count)")
            .is_("deleted_at", "null")
            .order("created_at", desc=True)
            .execute()
        )

        tracks_data = []
        for track in response.data:
            # Map Supabase lessons(count) to lesson_count
            lessons_info = track.get("lessons")
            if isinstance(lessons_info, dict):
                track["lesson_count"] = lessons_info.get("count", 0)
            elif isinstance(lessons_info, list) and len(lessons_info) > 0:
                track["lesson_count"] = lessons_info[0].get("count", 0)
            else:
                track["lesson_count"] = 0

            tracks_data.append(Track(**track))

        return tracks_data

    except Exception as e:
        logger.error(f"Error fetching tracks: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.get("/{track_id}", response_model=TrackWithLessons)
async def get_track(
    track_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get track by ID with lessons

    Automatically filtered by hospital_id via RLS
    """
    try:
        response = (
            db.table("tracks")
            .select("*, lessons(*), track_modules(*)")
            .eq("id", str(track_id))
            .is_("deleted_at", "null")
            .single()
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
            )

        track_data = response.data
        if not track_data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
            )

        # Extract lessons and remove from track_data to avoid duplicate kwarg in Pydantic model
        raw_lessons = track_data.pop("lessons", [])
        lessons = [lesson for lesson in raw_lessons if lesson.get("deleted_at") is None]

        raw_modules = track_data.pop("track_modules", [])
        modules = [module for module in raw_modules if module.get("deleted_at") is None]
        modules.sort(key=lambda x: (x.get("position", 0), x.get("created_at") or ""))

        # Aulas sem módulo primeiro ("Geral"), depois cada módulo na sua ordem.
        # Espelha o ORDER BY de get_mandatory_campaign_next_lesson.
        module_rank = {module["id"]: index for index, module in enumerate(modules)}
        lessons.sort(
            key=lambda x: (
                module_rank.get(x.get("module_id"), -1),
                x.get("position", x.get("order", 0)),
            )
        )

        return TrackWithLessons(**track_data, modules=modules, lessons=lessons)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error fetching track {track_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.post("", response_model=Track, status_code=status.HTTP_201_CREATED)
async def create_track(
    track: TrackCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Create new track (manager only)

    Automatically assigns hospital_id from session via RLS
    """
    try:
        response = (
            db.table("tracks")
            .insert(
                {
                    "title": track.title,
                    "description": track.description,
                    "hospital_id": current_user["hospital_id"],
                }
            )
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to create track",
            )

        # Invalidate tracks cache for this hospital
        await invalidate_cache("tracks:get_tracks:*")

        logger.info(
            f"Track created: {response.data[0]['id']} by {current_user['email']}"
        )

        return Track(**response.data[0], lesson_count=0)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error creating track: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.patch("/{track_id}", response_model=Track)
async def update_track(
    track_id: UUID,
    track_update: TrackUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Update track (manager only)

    Automatically filtered by hospital_id via RLS
    """
    try:
        # Build update data
        update_data = {}
        if track_update.title is not None:
            update_data["title"] = track_update.title
        if track_update.description is not None:
            update_data["description"] = track_update.description

        if not update_data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update"
            )

        response = (
            db.table("tracks")
            .update(update_data)
            .eq("id", str(track_id))
            .is_("deleted_at", "null")
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
            )

        # Invalidate tracks and lessons cache
        await invalidate_cache("tracks:get_tracks:*")
        await invalidate_cache(f"lessons:get_track_lessons:*{track_id}*")

        logger.info(f"Track updated: {track_id} by {current_user['email']}")

        # Add lesson count (default to 0 for update response)
        track_resp = response.data[0]
        track_resp["lesson_count"] = 0

        return Track(**track_resp)

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating track {track_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.delete("/{track_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_track(
    track_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """
    Soft delete track (manager only)

    Sets deleted_at timestamp instead of permanent deletion
    Automatically filtered by hospital_id via RLS
    """
    try:
        from datetime import datetime

        existing = (
            db.table("tracks")
            .select("id")
            .eq("id", str(track_id))
            .is_("deleted_at", "null")
            .limit(1)
            .execute()
        )
        if not existing.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
            )

        (
            admin_db.table("tracks")
            .update(
                {"deleted_at": datetime.utcnow().isoformat()},
                returning=ReturnMethod.minimal,
            )
            .eq("id", str(track_id))
            .eq("hospital_id", current_user["hospital_id"])
            .is_("deleted_at", "null")
            .execute()
        )

        # Invalidate tracks and lessons cache
        await invalidate_cache("tracks:get_tracks:*")
        await invalidate_cache(f"lessons:get_track_lessons:*{track_id}*")

        logger.info(f"Track soft deleted: {track_id} by {current_user['email']}")

        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting track {track_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


def _get_visible_track_or_404(db: Client, track_id: UUID) -> dict:
    """Return the track if visible to the caller (RLS applies), else 404."""
    response = (
        db.table("tracks")
        .select("id, hospital_id")
        .eq("id", str(track_id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Track not found"
        )
    return response.data[0]


def _get_attachment_or_404(db: Client, track_id: UUID, attachment_id: UUID) -> dict:
    """Return the attachment if visible to the caller (RLS applies), else 404."""
    response = (
        db.table("track_attachments")
        .select("*")
        .eq("id", str(attachment_id))
        .eq("track_id", str(track_id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found"
        )
    return response.data[0]


def _get_module_or_404(db: Client, track_id: UUID, module_id: UUID) -> dict:
    """Return the module if visible to the caller (RLS applies), else 404."""
    response = (
        db.table("track_modules")
        .select("*")
        .eq("id", str(module_id))
        .eq("track_id", str(track_id))
        .is_("deleted_at", "null")
        .limit(1)
        .execute()
    )
    if not response.data:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Module not found"
        )
    return response.data[0]


@router.get("/{track_id}/modules", response_model=List[TrackModule])
async def list_track_modules(
    track_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """List the modules of a track, ordered by position."""
    try:
        _get_visible_track_or_404(db, track_id)

        response = (
            db.table("track_modules")
            .select("*")
            .eq("track_id", str(track_id))
            .is_("deleted_at", "null")
            .order("position", desc=False)
            .execute()
        )
        return [TrackModule(**module) for module in response.data]

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error listing modules for track {track_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.post(
    "/{track_id}/modules",
    response_model=TrackModule,
    status_code=status.HTTP_201_CREATED,
)
async def create_track_module(
    track_id: UUID,
    module: TrackModuleCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """Create a module inside a track (manager only)."""
    try:
        _get_visible_track_or_404(db, track_id)

        response = (
            db.table("track_modules")
            .insert(
                {
                    "track_id": str(track_id),
                    "title": module.title,
                    "description": module.description,
                    "position": module.position,
                }
            )
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=INTERNAL_ERROR_MESSAGE,
            )

        await invalidate_cache(f"lessons:get_track_lessons:*{track_id}*")

        logger.info(
            f"Track module created: {response.data[0]['id']} by {current_user['email']}"
        )

        return TrackModule(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error creating module for track {track_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.patch("/{track_id}/modules/{module_id}", response_model=TrackModule)
async def update_track_module(
    track_id: UUID,
    module_id: UUID,
    module_update: TrackModuleUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """Update a module (manager only)."""
    try:
        _get_visible_track_or_404(db, track_id)
        _get_module_or_404(db, track_id, module_id)

        update_data = module_update.model_dump(exclude_unset=True)
        if not update_data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update"
            )

        response = (
            db.table("track_modules")
            .update(update_data)
            .eq("id", str(module_id))
            .eq("track_id", str(track_id))
            .is_("deleted_at", "null")
            .execute()
        )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Module not found"
            )

        await invalidate_cache(f"lessons:get_track_lessons:*{track_id}*")

        logger.info(f"Track module updated: {module_id} by {current_user['email']}")

        return TrackModule(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error updating module {module_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.delete(
    "/{track_id}/modules/{module_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_track_module(
    track_id: UUID,
    module_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """
    Soft delete a module (manager only).

    As aulas do módulo não são apagadas: voltam para o grupo "Geral" da trilha.
    Excluir o agrupamento não pode custar o conteúdo.
    """
    try:
        from datetime import datetime

        _get_visible_track_or_404(db, track_id)
        _get_module_or_404(db, track_id, module_id)

        # Desvincula as aulas antes do soft delete: o trigger
        # validate_lesson_module_track rejeita module_id apontando para módulo
        # já deletado, e a FK é ON DELETE SET NULL, que não dispara em soft
        # delete.
        (
            admin_db.table("lessons")
            .update({"module_id": None}, returning=ReturnMethod.minimal)
            .eq("module_id", str(module_id))
            .eq("track_id", str(track_id))
            .execute()
        )

        # Soft delete com service role + return=minimal: um update RLS com o
        # return=representation padrão tentaria reler a linha, que a policy de
        # SELECT já esconde, resultando em 404/500 falso.
        (
            admin_db.table("track_modules")
            .update(
                {"deleted_at": datetime.utcnow().isoformat()},
                returning=ReturnMethod.minimal,
            )
            .eq("id", str(module_id))
            .eq("track_id", str(track_id))
            .is_("deleted_at", "null")
            .execute()
        )

        await invalidate_cache(f"lessons:get_track_lessons:*{track_id}*")

        logger.info(
            f"Track module soft deleted: {module_id} by {current_user['email']}"
        )

        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting module {module_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.get("/{track_id}/attachments", response_model=List[TrackAttachment])
async def list_track_attachments(
    track_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    List PDF attachments of a track

    Visible to any authenticated user of the hospital (RLS enforced)
    """
    try:
        _get_visible_track_or_404(db, track_id)
        response = (
            db.table("track_attachments")
            .select("*")
            .eq("track_id", str(track_id))
            .is_("deleted_at", "null")
            .order("created_at", desc=False)
            .execute()
        )
        return [TrackAttachment(**row) for row in response.data or []]
    except HTTPException:
        raise
    except Exception as e:
        logger.error(
            f"Error listing attachments for track {track_id}: {e}", exc_info=True
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.post(
    "/{track_id}/attachments",
    response_model=TrackAttachment,
    status_code=status.HTTP_201_CREATED,
)
async def upload_track_attachment(
    track_id: UUID,
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
):
    """
    Upload a PDF attachment to a track (manager only)

    Validates size/type, stores in private bucket and registers metadata
    """
    try:
        ip = _get_client_ip(request)
        is_allowed, retry_after = await rate_limiter.check_rate_limit(
            identifier=f"upload:{ip}:{current_user['user_id']}",
            max_requests=ATTACHMENT_UPLOAD_MAX_PER_HOUR,
            window_seconds=ATTACHMENT_UPLOAD_WINDOW_SECONDS,
        )
        if not is_allowed:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many upload requests. Please try again later.",
                headers={"Retry-After": str(retry_after)},
            )

        _get_visible_track_or_404(db, track_id)

        mime_type, random_filename = await file_validator.validate_pdf(file)
        file_content = await file.read()

        original_name = Path(file.filename or "documento.pdf").name.strip()[:200]
        storage_path = f"{current_user['hospital_id']}/{track_id}/{random_filename}"

        # Use service client for storage — user JWT client hits RLS on storage.objects
        from core.database import Database

        svc = Database.get_client()

        try:
            svc.storage.from_(TRACK_DOCUMENTS_BUCKET).upload(
                path=storage_path,
                file=file_content,
                file_options={"content-type": mime_type},
            )
        except Exception as e:
            logger.error(f"Supabase storage upload failed: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to upload attachment",
            )

        try:
            response = (
                db.table("track_attachments")
                .insert(
                    {
                        "hospital_id": current_user["hospital_id"],
                        "track_id": str(track_id),
                        "file_name": original_name or random_filename,
                        "storage_path": storage_path,
                        "file_size_bytes": len(file_content),
                        "content_type": mime_type,
                        "uploaded_by": current_user["user_id"],
                    }
                )
                .execute()
            )
        except Exception as e:
            # Best-effort cleanup so the bucket does not keep orphan files
            try:
                svc.storage.from_(TRACK_DOCUMENTS_BUCKET).remove([storage_path])
            except Exception:
                logger.warning(f"Orphan attachment left in storage: {storage_path}")
            logger.error(f"Failed to register track attachment: {e}", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to register attachment",
            )

        if not response.data:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to register attachment",
            )

        from utils.audit_logger import audit_logger

        await audit_logger.log_file_upload(
            db=db,
            user_id=current_user["user_id"],
            hospital_id=current_user["hospital_id"],
            filename=random_filename,
            file_type=mime_type,
            file_size=len(file_content),
        )

        logger.info(
            f"Track attachment uploaded to track {track_id} by {current_user['email']}"
        )

        return TrackAttachment(**response.data[0])

    except HTTPException:
        raise
    except Exception as e:
        logger.error(
            f"Error uploading attachment to track {track_id}: {e}", exc_info=True
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.delete(
    "/{track_id}/attachments/{attachment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def delete_track_attachment(
    track_id: UUID,
    attachment_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """
    Soft delete a track attachment (manager only)

    Removes the storage object and marks the row as deleted
    """
    try:
        from datetime import datetime

        attachment = _get_attachment_or_404(db, track_id, attachment_id)

        (
            admin_db.table("track_attachments")
            .update(
                {"deleted_at": datetime.utcnow().isoformat()},
                returning=ReturnMethod.minimal,
            )
            .eq("id", str(attachment_id))
            .eq("hospital_id", current_user["hospital_id"])
            .is_("deleted_at", "null")
            .execute()
        )

        from core.database import Database

        try:
            Database.get_client().storage.from_(TRACK_DOCUMENTS_BUCKET).remove(
                [attachment["storage_path"]]
            )
        except Exception:
            logger.warning(
                f"Failed to remove attachment object from storage: "
                f"{attachment['storage_path']}"
            )

        logger.info(
            f"Track attachment {attachment_id} deleted by {current_user['email']}"
        )

        return None

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting attachment {attachment_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )


@router.get("/{track_id}/attachments/{attachment_id}/download")
async def download_track_attachment(
    track_id: UUID,
    attachment_id: UUID,
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
):
    """
    Get a short-lived signed URL for a track attachment

    Visible to any authenticated user of the hospital (RLS enforced)
    """
    try:
        attachment = _get_attachment_or_404(db, track_id, attachment_id)

        from core.database import Database

        response = (
            Database.get_client()
            .storage.from_(TRACK_DOCUMENTS_BUCKET)
            .create_signed_url(
                path=attachment["storage_path"],
                expires_in=ATTACHMENT_SIGNED_URL_TTL_SECONDS,
            )
        )
        signed_url = response.get("signedURL") or response.get("signedUrl")
        if not signed_url:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to generate signed URL",
            )
        return {"url": signed_url}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error signing attachment {attachment_id}: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=INTERNAL_ERROR_MESSAGE,
        )
