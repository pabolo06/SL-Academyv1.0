"""
On-call (sobreaviso) roster routes.

Reads are open to any authenticated user of the hospital — the whole point is the
doctor on duty reaching the specialist at 3am. Writes are manager-only.

Prefixo próprio /api/on-call, fora de /api/schedule: sobreaviso não é plantão e
não deve herdar nada do fluxo de escala.
"""

import logging
from io import BytesIO
from datetime import datetime, timedelta, timezone
from typing import Optional
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from supabase import Client

from core.config import settings
from core.database import get_admin_db, get_db
from middleware.auth import require_role
from models.on_call import (
    OnCallAssignmentCreate,
    OnCallAssignmentsBulkCreate,
    OnCallAssignmentsBulkResponse,
    OnCallAssignmentResponse,
    OnCallAssignmentUpdate,
    OnCallContactCreate,
    OnCallContactResponse,
    OnCallContactsListResponse,
    OnCallContactUpdate,
    OnCallImportConfirmationResponse,
    OnCallImportConfirmRequest,
    OnCallImportPreviewRequest,
    OnCallImportPreviewResponse,
    OnCallImportRecoveryCompletedResponse,
    OnCallImportRecoveryNotFoundResponse,
    OnCallImportRetryPreviewRequest,
    OnCallImportSheetSelectionResponse,
    OnCallNowResponse,
    OnCallRosterResponse,
    OnCallSpecialtiesListResponse,
    OnCallSpecialtyCreate,
    OnCallSpecialtyResponse,
    OnCallSpecialtyUpdate,
)
from services.on_call_service import OnCallService
from services.on_call_bulk_idempotency_service import OnCallBulkIdempotencyService
from services.on_call_import_service import OnCallImportService, create_on_call_import_template
from utils.session import get_current_user
from utils.csrf import validate_mutation_source
from utils.rate_limiter import rate_limit_by_user_and_hospital
from utils.file_validation import FileValidator

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/on-call", tags=["On Call"])

DEFAULT_ROSTER_DAYS = 14
require_manager = require_role("manager")
check_on_call_bulk_assignments_rate_limit = rate_limit_by_user_and_hospital(
    max_requests=10,
    window_seconds=60,
    prefix="on_call_bulk_assignments",
    message="Muitos lançamentos em lote. Tente novamente em breve.",
    user_dependency=require_manager,
)


async def check_on_call_import_preview_rate_limit(
    current_user: dict = Depends(require_manager),
) -> None:
    """Apply the separately configured, fail-closed import-preview quota."""
    settings.require_on_call_import_config()
    max_requests = settings.on_call_import_preview_rate_limit
    window_seconds = settings.on_call_import_preview_rate_window_seconds
    if max_requests is None or window_seconds is None:
        # The configuration guard above makes this unreachable, but keeps the
        # limiter call type-safe if a Settings instance is changed at runtime.
        raise HTTPException(status_code=503, detail="Importação indisponível.")
    limiter = rate_limit_by_user_and_hospital(
        max_requests=max_requests,
        window_seconds=window_seconds,
        prefix="on_call_import_preview",
        message="Muitas prévias de importação. Tente novamente em breve.",
        user_dependency=require_manager,
    )
    await limiter(current_user)


async def _check_on_call_import_rate_limit(
    current_user: dict,
    *,
    limit: Optional[int],
    window_seconds: Optional[int],
    prefix: str,
    message: str,
) -> None:
    """Apply a dedicated fail-closed quota for one mutating import action."""
    settings.require_on_call_import_config()
    if limit is None or window_seconds is None:
        raise HTTPException(status_code=503, detail="Importação indisponível.")
    limiter = rate_limit_by_user_and_hospital(
        max_requests=limit,
        window_seconds=window_seconds,
        prefix=prefix,
        message=message,
        user_dependency=require_manager,
    )
    await limiter(current_user)


async def check_on_call_import_confirm_rate_limit(
    current_user: dict = Depends(require_manager),
) -> None:
    await _check_on_call_import_rate_limit(
        current_user,
        limit=settings.on_call_import_confirm_rate_limit,
        window_seconds=settings.on_call_import_confirm_rate_window_seconds,
        prefix="on_call_import_confirm",
        message="Muitas confirmações de importação. Tente novamente em breve.",
    )


async def check_on_call_import_retry_rate_limit(
    current_user: dict = Depends(require_manager),
) -> None:
    await _check_on_call_import_rate_limit(
        current_user,
        limit=settings.on_call_import_retry_rate_limit,
        window_seconds=settings.on_call_import_retry_rate_window_seconds,
        prefix="on_call_import_retry",
        message="Muitas recuperações de importação. Tente novamente em breve.",
    )


def _service(db: Client, admin_db: Client) -> OnCallService:
    return OnCallService(db=db, admin_db=admin_db)


def _parse_boundary(value: Optional[str], field: str) -> Optional[datetime]:
    if value is None:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(
            status_code=422,
            detail=f"Parâmetro '{field}' inválido. Use ISO 8601 (YYYY-MM-DD ou completo).",
        )
    return parsed


def _require_bulk_idempotency_key(value: Optional[str]) -> str:
    """Require a syntactically valid key before the bulk service can write."""
    key = value.strip() if value else ""
    if not key:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "REQUEST_VALIDATION_ERROR",
                "message": "Idempotency-Key é obrigatória.",
            },
        )
    if len(key) > 255:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "REQUEST_VALIDATION_ERROR",
                "message": "Idempotency-Key excede 255 caracteres.",
            },
        )
    return key


def _validate_bulk_mutation_source(request: Request) -> None:
    """Apply origin and CSRF checks for both cookie and bearer sessions."""
    validate_mutation_source(request, getattr(request.state, "session", None))


def _validate_import_upload(request: Request, file: UploadFile) -> None:
    """Validate the multipart envelope before an import endpoint reads its file."""
    content_type = request.headers.get("content-type", "")
    if not content_type.lower().startswith("multipart/form-data"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A importação aceita somente multipart/form-data.",
        )
    if file.filename is None or not file.filename.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Arquivo de importação é obrigatório."
        )


async def _validate_import_confirmation_form(request: Request) -> None:
    """Reject client-supplied tenant, rows, nonce or idempotency state fields."""
    form = await request.form()
    allowed_fields = {"file", "preview_receipt"}
    if set(form.keys()) != allowed_fields or any(
        len(form.getlist(key)) != 1 for key in allowed_fields
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "code": "REQUEST_VALIDATION_ERROR",
                "message": "A confirmação aceita somente file e preview_receipt.",
            },
        )


# ── Doctor-facing reads ──────────────────────────────────────────────────────


@router.get("/now", response_model=OnCallNowResponse)
async def get_on_call_now(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """Who is on call right now, grouped by specialty, in the hospital timezone."""
    service = _service(db, admin_db)
    return service.get_now(hospital_id=current_user["hospital_id"])


@router.get("/roster", response_model=OnCallRosterResponse)
async def get_on_call_roster(
    start: Optional[str] = Query(None, description="ISO 8601; default: agora"),
    end: Optional[str] = Query(None, description="ISO 8601; default: start + 14 dias"),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """On-call assignments overlapping the requested window."""
    service = _service(db, admin_db)
    hospital_id = current_user["hospital_id"]
    tz = service.get_timezone(hospital_id)

    start_at = _parse_boundary(start, "start") or datetime.now(timezone.utc)
    if start_at.tzinfo is None:
        start_at = start_at.replace(tzinfo=tz)
    end_at = _parse_boundary(end, "end") or (start_at + timedelta(days=DEFAULT_ROSTER_DAYS))
    if end_at.tzinfo is None:
        end_at = end_at.replace(tzinfo=tz)

    assignments = service.list_assignments(hospital_id=hospital_id, start=start_at, end=end_at)
    return {
        "start": start_at,
        "end": end_at,
        "timezone": str(tz),
        "assignments": assignments,
    }


@router.get("/specialties", response_model=OnCallSpecialtiesListResponse)
async def list_specialties(
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """List specialties; doctors only see the active ones."""
    service = _service(db, admin_db)
    specialties = service.list_specialties(
        hospital_id=current_user["hospital_id"],
        include_inactive=current_user.get("role") == "manager",
    )
    return {"specialties": specialties}


@router.get("/contacts", response_model=OnCallContactsListResponse)
async def list_contacts(
    specialty_id: Optional[UUID] = Query(None),
    current_user: dict = Depends(get_current_user),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """List on-call contacts; doctors only see the active ones."""
    service = _service(db, admin_db)
    contacts = service.list_contacts(
        hospital_id=current_user["hospital_id"],
        specialty_id=specialty_id,
        include_inactive=current_user.get("role") == "manager",
    )
    return {"contacts": contacts}


# ── Manager writes: specialties ──────────────────────────────────────────────


@router.post(
    "/specialties",
    response_model=OnCallSpecialtyResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_specialty(
    payload: OnCallSpecialtyCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    created = service.create_specialty(hospital_id=current_user["hospital_id"], payload=payload)
    logger.info("On-call specialty created by %s", current_user["email"])
    return created


@router.patch("/specialties/{specialty_id}", response_model=OnCallSpecialtyResponse)
async def update_specialty(
    specialty_id: UUID,
    payload: OnCallSpecialtyUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.update_specialty(
        specialty_id=specialty_id,
        hospital_id=current_user["hospital_id"],
        payload=payload,
    )


@router.delete("/specialties/{specialty_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_specialty(
    specialty_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """Soft delete a specialty, cascading to its contacts and assignments."""
    service = _service(db, admin_db)
    service.delete_specialty(specialty_id=specialty_id, hospital_id=current_user["hospital_id"])
    logger.info("On-call specialty deleted by %s", current_user["email"])
    return None


# ── Manager writes: contacts ─────────────────────────────────────────────────


@router.post(
    "/contacts",
    response_model=OnCallContactResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_contact(
    payload: OnCallContactCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    created = service.create_contact(hospital_id=current_user["hospital_id"], payload=payload)
    logger.info("On-call contact created by %s", current_user["email"])
    return created


@router.patch("/contacts/{contact_id}", response_model=OnCallContactResponse)
async def update_contact(
    contact_id: UUID,
    payload: OnCallContactUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.update_contact(
        contact_id=contact_id,
        hospital_id=current_user["hospital_id"],
        payload=payload,
    )


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(
    contact_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    """Soft delete a contact and the assignments pointing at it."""
    service = _service(db, admin_db)
    service.delete_contact(contact_id=contact_id, hospital_id=current_user["hospital_id"])
    logger.info("On-call contact deleted by %s", current_user["email"])
    return None


# ── Manager writes: assignments ──────────────────────────────────────────────


@router.get("/import/template")
async def download_on_call_import_template(
    _: dict = Depends(require_manager),
) -> StreamingResponse:
    """Download the fixed XLSX model without reading or mutating domain data."""
    return StreamingResponse(
        BytesIO(create_on_call_import_template()),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="modelo-sobreaviso.xlsx"'},
    )


@router.post(
    "/import/preview",
    response_model=OnCallImportPreviewResponse | OnCallImportSheetSelectionResponse,
)
async def preview_on_call_import(
    request: Request,
    file: UploadFile = File(...),
    sheet_name: Optional[str] = Form(default=None),
    current_user: dict = Depends(require_manager),
    _: None = Depends(check_on_call_import_preview_rate_limit),
    db: Client = Depends(get_db),
):
    """Validate and materialize an import preview without any database write."""
    _validate_import_upload(request, file)

    content = await file.read()
    if len(content) > FileValidator.MAX_SPREADSHEET_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Arquivo excede o tamanho máximo permitido.",
        )
    normalized_sheet_name = OnCallImportPreviewRequest(sheet_name=sheet_name).sheet_name
    service = OnCallImportService(db=db)
    return service.preview(
        content=content,
        filename=file.filename,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        sheet_name=normalized_sheet_name,
    )


@router.post("/import/confirm", response_model=OnCallImportConfirmationResponse)
async def confirm_on_call_import(
    request: Request,
    file: UploadFile = File(...),
    preview_receipt: str = Form(...),
    current_user: dict = Depends(require_manager),
    _: None = Depends(check_on_call_import_confirm_rate_limit),
    db: Client = Depends(get_db),
):
    """Atomically materialize only an unchanged, signed and error-free preview."""
    _validate_bulk_mutation_source(request)
    await _validate_import_confirmation_form(request)
    _validate_import_upload(request, file)
    content = await file.read()
    if len(content) > FileValidator.MAX_SPREADSHEET_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Arquivo excede o tamanho máximo permitido.",
        )
    receipt = OnCallImportConfirmRequest(preview_receipt=preview_receipt).preview_receipt
    service = OnCallImportService(db=db)
    try:
        return service.confirm(
            content=content,
            filename=file.filename or "",
            preview_receipt=receipt,
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            idempotency_service=OnCallBulkIdempotencyService(db),
        )
    except HTTPException as exc:
        if (
            exc.status_code == status.HTTP_409_CONFLICT
            and isinstance(exc.detail, dict)
            and exc.detail.get("code") == "IDEMPOTENCY_OPERATION_UNRESOLVED"
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "IMPORT_OPERATION_PENDING",
                    "message": "A confirmação anterior ainda aguarda recuperação explícita.",
                },
            ) from exc
        raise


@router.post(
    "/import/retry-preview",
    response_model=(
        OnCallImportPreviewResponse
        | OnCallImportRecoveryCompletedResponse
        | OnCallImportRecoveryNotFoundResponse
    ),
)
async def retry_on_call_import_preview(
    request: Request,
    file: UploadFile = File(...),
    preview_receipt: str = Form(...),
    current_user: dict = Depends(require_manager),
    _: None = Depends(check_on_call_import_retry_rate_limit),
    db: Client = Depends(get_db),
):
    """Explicitly inspect a pending import reservation without confirming it."""
    _validate_bulk_mutation_source(request)
    await _validate_import_confirmation_form(request)
    _validate_import_upload(request, file)
    content = await file.read()
    if len(content) > FileValidator.MAX_SPREADSHEET_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Arquivo excede o tamanho máximo permitido.",
        )
    receipt = OnCallImportRetryPreviewRequest(preview_receipt=preview_receipt).preview_receipt
    service = OnCallImportService(db=db)
    # Recovery is read-only, but it still must prove that the original file,
    # parser interpretation and current domain references reproduce the signed
    # preview before it reveals a durable operation state.
    preview, operation_key = service.reissue_preview_receipt(
        content=content,
        filename=file.filename or "",
        preview_receipt=receipt,
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
    )
    idempotency = OnCallBulkIdempotencyService(db)
    operation = idempotency.get_import_state(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        idempotency_key=operation_key,
    )
    if operation["state"] == "completed":
        return OnCallImportRecoveryCompletedResponse.model_validate(operation["response"])
    if operation["state"] == "not_found":
        return OnCallImportRecoveryNotFoundResponse(
            message="Nenhuma reserva de importação foi encontrada para este comprovante."
        )
    # Pending can also mean the insert committed and only its response was lost,
    # so the rows decide: written -> resolve without inserting; absent -> hand out
    # the recovery receipt, whose key is new; partial -> keep blocked for review.
    outcome, row_count = service.recovery_outcome(
        preview, current_user["hospital_id"], current_user["user_id"]
    )
    if outcome == "all":
        if idempotency.complete_import(
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            idempotency_key=operation_key,
            created_count=row_count,
        ):
            return OnCallImportRecoveryCompletedResponse(created_count=row_count)
        operation = idempotency.get_import_state(
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            idempotency_key=operation_key,
        )
        if operation["state"] == "completed":
            return OnCallImportRecoveryCompletedResponse.model_validate(operation["response"])
    if outcome == "none":
        return preview
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "IMPORT_OPERATION_PENDING",
            "message": (
                "Parte das linhas desta planilha já está na escala de sobreaviso. "
                "Revise a escala antes de importar de novo."
            ),
        },
    )


@router.post("/assignments/bulk", response_model=OnCallAssignmentsBulkResponse)
async def create_assignments_bulk(
    request: Request,
    payload: OnCallAssignmentsBulkCreate,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    current_user: dict = Depends(require_manager),
    _: None = Depends(check_on_call_bulk_assignments_rate_limit),
    db: Client = Depends(get_db),
):
    """Materialize a batch exactly once for a hospital-scoped manager key."""
    _validate_bulk_mutation_source(request)
    key = _require_bulk_idempotency_key(idempotency_key)
    # Bulk creation needs no privileged operation.  Passing the caller's RLS
    # client for both dependencies prevents an accidental service-role fallback.
    service = OnCallService(db=db, admin_db=db)
    response = OnCallBulkIdempotencyService(db).execute(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        idempotency_key=key,
        requested_count=len(payload.dates) * len(payload.shift_ids),
        handler=lambda: service.create_assignments_bulk(
            hospital_id=current_user["hospital_id"],
            actor_id=current_user["user_id"],
            payload=payload,
        ),
    )
    return response


@router.post(
    "/assignments",
    response_model=OnCallAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_assignment(
    payload: OnCallAssignmentCreate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.create_assignment(
        hospital_id=current_user["hospital_id"],
        actor_id=current_user["user_id"],
        payload=payload,
    )


@router.patch("/assignments/{assignment_id}", response_model=OnCallAssignmentResponse)
async def update_assignment(
    assignment_id: UUID,
    payload: OnCallAssignmentUpdate,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    return service.update_assignment(
        assignment_id=assignment_id,
        hospital_id=current_user["hospital_id"],
        payload=payload,
    )


@router.delete("/assignments/{assignment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_assignment(
    assignment_id: UUID,
    current_user: dict = Depends(require_role("manager")),
    db: Client = Depends(get_db),
    admin_db: Client = Depends(get_admin_db),
):
    service = _service(db, admin_db)
    service.delete_assignment(assignment_id=assignment_id, hospital_id=current_user["hospital_id"])
    return None
