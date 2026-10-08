"""Stateless, RLS-scoped preview service for on-call spreadsheet imports."""

import base64
import csv
import hashlib
import hmac
import io
import json
import logging
import re
import secrets
import unicodedata
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, time
from pathlib import Path
from typing import Any, Optional

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, status
from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Font
from supabase import Client

from core.config import settings
from models.on_call import (
    OnCallImportConfirmationResponse,
    OnCallImportErrorGroup,
    OnCallImportInterpretation,
    OnCallImportLineError,
    OnCallImportMissingContact,
    OnCallImportPreviewResponse,
    OnCallImportSheetSelectionResponse,
    OnCallImportValidLine,
    normalize_phone,
)
from services.on_call_service import OnCallService

logger = logging.getLogger(__name__)

_HEADERS = (
    "especialidade",
    "contato",
    "telefone",
    "data",
    "turno",
    "inicio",
    "fim",
    "observacoes",
)
_REQUIRED_TEMPLATE_HEADERS = {"especialidade", "contato", "data", "inicio", "fim"}
_PORTUGUESE_WEEKDAYS = (
    "segunda-feira",
    "terça-feira",
    "quarta-feira",
    "quinta-feira",
    "sexta-feira",
    "sábado",
    "domingo",
)
_PORTUGUESE_MONTHS = (
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
)


def create_on_call_import_template() -> bytes:
    """Create the static, formula-safe template without accessing domain data."""
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = "Sobreaviso"
    worksheet.append(list(_HEADERS))
    worksheet.append(
        [
            "Cardiologia",
            "Contato de exemplo",
            "+5511999999999",
            "2026-10-01",
            "Manhã",
            "08:00",
            "16:00",
            "Preencher somente se necessário",
        ]
    )
    for cell in worksheet[1]:
        header = str(cell.value)
        required = (
            "Campo obrigatório." if header in _REQUIRED_TEMPLATE_HEADERS else "Campo opcional."
        )
        cell.comment = Comment(required, "SL Academy")
        cell.font = Font(bold=True)
    for row in worksheet.iter_rows(min_row=2, max_row=2):
        for cell in row:
            cell.data_type = "s"
            cell.quotePrefix = True
    worksheet.freeze_panes = "A2"
    for column in "ABCDEFGH":
        worksheet.column_dimensions[column].width = 20
    output = io.BytesIO()
    workbook.save(output)
    return output.getvalue()


def _comparison_key(value: Any) -> str:
    """Normalize text for exact accent-insensitive domain matching."""
    if value is None:
        return ""
    rendered = str(value).strip()
    normalized = unicodedata.normalize("NFKD", rendered)
    without_accents = "".join(char for char in normalized if not unicodedata.combining(char))
    return " ".join(without_accents.casefold().split())


def _text(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if isinstance(value, (date, time)):
        return value.isoformat()
    return str(value).strip() or None


class OnCallImportService:
    """Parse and resolve a file without inserting or altering any database row."""

    def __init__(self, db: Client, on_call_service: Optional[OnCallService] = None):
        self.db = db
        # Both references deliberately point to the RLS client. This workflow
        # has no privileged fallback, even for a manager initiating a preview.
        self.on_call_service = on_call_service or OnCallService(db=db, admin_db=db)

    def preview(
        self,
        *,
        content: bytes,
        filename: str,
        hospital_id: str,
        actor_id: str,
        sheet_name: Optional[str] = None,
    ) -> OnCallImportPreviewResponse | OnCallImportSheetSelectionResponse:
        """Produce a read-only preview and log only safe failure metadata."""
        try:
            return self._preview(
                content=content,
                filename=filename,
                hospital_id=hospital_id,
                actor_id=actor_id,
                sheet_name=sheet_name,
            )
        except HTTPException as exc:
            self._log_rejection(content, self._error_type(exc))
            raise

    def _preview(
        self,
        *,
        content: bytes,
        filename: str,
        hospital_id: str,
        actor_id: str,
        sheet_name: Optional[str] = None,
        allow_single_sheet_name: bool = False,
        recovery: bool = False,
    ) -> OnCallImportPreviewResponse | OnCallImportSheetSelectionResponse:
        settings.require_on_call_import_config()
        file_type = self._detect_file_type(content=content, filename=filename)
        rows, interpretation = self._parse_rows(
            content=content,
            file_type=file_type,
            requested_sheet_name=sheet_name,
            allow_single_sheet_name=allow_single_sheet_name,
        )
        if isinstance(rows, OnCallImportSheetSelectionResponse):
            return rows
        # The configured capacity is the number of data rows. Empty rows have
        # already been ignored while preserving their physical line numbers;
        # the required header is not counted against this capacity.
        if len(rows) > int(settings.on_call_import_max_rows or 0):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A planilha excede o número máximo de linhas permitido para importação.",
            )
        if not rows:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="A planilha não possui linhas de dados.",
            )

        specialties = self._active_specialties(hospital_id)
        contacts = self._active_contacts(hospital_id)
        shifts = self._active_shifts(hospital_id)
        specialties_by_name = self._index_by_key(specialties, "name")
        contacts_by_specialty_and_name: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(
            list
        )
        for contact in contacts:
            contacts_by_specialty_and_name[
                (str(contact["specialty_id"]), _comparison_key(contact.get("full_name")))
            ].append(contact)
        shifts_by_name = self._shift_index(shifts)

        valid_lines: list[OnCallImportValidLine] = []
        resolved_references: list[dict[str, str]] = []
        line_errors: list[OnCallImportLineError] = []
        missing_specialties: set[str] = set()
        missing_contacts: set[tuple[str, str]] = set()

        for source_line, row in rows:
            errors_before = len(line_errors)
            specialty_value = _text(row.get("especialidade"))
            contact_value = _text(row.get("contato"))
            phone_value = _text(row.get("telefone"))
            specialty = self._resolve_specialty(
                source_line, specialty_value, specialties_by_name, line_errors, missing_specialties
            )
            contact = self._resolve_contact(
                source_line=source_line,
                specialty=specialty,
                specialty_value=specialty_value,
                contact_value=contact_value,
                phone_value=phone_value,
                contacts_by_specialty_and_name=contacts_by_specialty_and_name,
                errors=line_errors,
                missing_contacts=missing_contacts,
            )
            assignment_date = self._parse_date(source_line, row.get("data"), line_errors)
            period = self._resolve_period(
                source_line=source_line,
                assignment_date=assignment_date,
                shift_value=_text(row.get("turno")),
                start_value=row.get("inicio"),
                end_value=row.get("fim"),
                shifts_by_name=shifts_by_name,
                hospital_id=hospital_id,
                errors=line_errors,
            )

            if len(line_errors) != errors_before:
                continue
            if specialty is None or contact is None or assignment_date is None or period is None:
                # The guards above always append an error before returning None;
                # this is a defensive safeguard against a future resolver change.
                self._append_error(
                    line_errors,
                    source_line,
                    "linha",
                    "UNRESOLVED_LINE",
                    "Linha não pôde ser resolvida",
                    None,
                )
                continue

            starts_at, ends_at, shift_label = period
            valid_lines.append(
                OnCallImportValidLine(
                    source_line=source_line,
                    specialty=str(specialty["name"]),
                    contact=str(contact["full_name"]),
                    phone=str(contact["phone"]),
                    date_short=assignment_date.strftime("%d/%m/%Y"),
                    date_long=self._format_date_long(assignment_date),
                    shift=shift_label,
                    starts_at=starts_at,
                    ends_at=ends_at,
                    notes=_text(row.get("observacoes")),
                )
            )
            resolved_references.append(
                {
                    "contact_id": str(contact["id"]),
                    "source_line": str(source_line),
                    "specialty_id": str(specialty["id"]),
                }
            )

        error_rows = len({error.source_line for error in line_errors})
        canonical_result = self._canonical_result(
            file_type=file_type,
            interpretation=interpretation,
            total_rows=len(rows),
            valid_lines=valid_lines,
            line_errors=line_errors,
            resolved_references=resolved_references,
        )
        receipt = self._sign_receipt(
            hospital_id=hospital_id,
            actor_id=actor_id,
            content=content,
            file_type=file_type,
            interpretation=interpretation,
            canonical_result=canonical_result,
            recovery=recovery,
        )
        return OnCallImportPreviewResponse(
            file_type=file_type,
            interpretation=interpretation,
            total_rows=len(rows),
            valid_rows=len(valid_lines),
            error_rows=error_rows,
            valid_lines=valid_lines,
            line_errors=line_errors,
            error_groups=self._group_errors(line_errors),
            missing_specialties=sorted(missing_specialties, key=_comparison_key),
            missing_contacts=[
                OnCallImportMissingContact(specialty=specialty, contact=contact)
                for specialty, contact in sorted(
                    missing_contacts,
                    key=lambda value: (_comparison_key(value[0]), _comparison_key(value[1])),
                )
            ],
            preview_receipt=receipt,
        )

    def revalidate_confirmation(
        self,
        *,
        content: bytes,
        filename: str,
        preview_receipt: str,
        hospital_id: str,
        actor_id: str,
        recovery: bool = False,
    ) -> tuple[OnCallImportPreviewResponse, str]:
        """Verify an opaque receipt and prove the preview is still identical.

        The receipt is never trusted as a source of rows.  Its interpretation is
        used only to parse the submitted bytes again, then the freshly resolved
        canonical result must match before a write can be attempted.
        """
        claims = self._verify_receipt(
            preview_receipt=preview_receipt,
            hospital_id=hospital_id,
            actor_id=actor_id,
        )
        content_hash = hashlib.sha256(content).hexdigest()
        if not hmac.compare_digest(content_hash, claims["content_sha256"]):
            raise self._preview_diverged()

        try:
            interpretation = OnCallImportInterpretation.model_validate(claims["interpretation"])
            expected_file_type = str(claims["file_type"])
        except (TypeError, ValueError) as exc:
            raise self._preview_diverged() from exc
        if self._detect_file_type(content=content, filename=filename) != expected_file_type:
            raise self._preview_diverged()

        reparsed = self._preview(
            content=content,
            filename=filename,
            hospital_id=hospital_id,
            actor_id=actor_id,
            sheet_name=interpretation.sheet_name,
            # A receipt carries the internally selected worksheet for a
            # deterministic revalidation. It is not an API sheet_name input.
            allow_single_sheet_name=True,
            recovery=recovery,
        )
        if not isinstance(reparsed, OnCallImportPreviewResponse):
            raise self._preview_diverged()
        reparsed_claims = self._verify_receipt(
            preview_receipt=reparsed.preview_receipt,
            hospital_id=hospital_id,
            actor_id=actor_id,
        )
        if not hmac.compare_digest(
            self._canonical_json(claims["result"]), self._canonical_json(reparsed_claims["result"])
        ):
            raise self._preview_diverged()
        if reparsed.error_rows or not reparsed.valid_rows:
            raise self._preview_diverged()
        return reparsed, self._operation_key(claims)

    def confirm(
        self,
        *,
        content: bytes,
        filename: str,
        preview_receipt: str,
        hospital_id: str,
        actor_id: str,
        idempotency_service: Any,
    ) -> OnCallImportConfirmationResponse:
        """Revalidate and atomically materialize a preview exactly once."""
        preview, operation_key = self.revalidate_confirmation(
            content=content,
            filename=filename,
            preview_receipt=preview_receipt,
            hospital_id=hospital_id,
            actor_id=actor_id,
        )
        rows = self._assignment_rows_from_preview(preview, hospital_id, actor_id)
        response = idempotency_service.execute_import(
            hospital_id=hospital_id,
            actor_id=actor_id,
            idempotency_key=operation_key,
            requested_count=len(rows),
            handler=lambda: self.on_call_service.create_assignments_import(
                hospital_id=hospital_id,
                actor_id=actor_id,
                rows=rows,
            ),
        )
        return OnCallImportConfirmationResponse.model_validate(response)

    def reissue_preview_receipt(
        self,
        *,
        content: bytes,
        filename: str,
        preview_receipt: str,
        hospital_id: str,
        actor_id: str,
    ) -> tuple[OnCallImportPreviewResponse, str]:
        """Revalidate an original receipt without reserving or inserting anything.

        The returned operation key is the original one, used to inspect the pending
        reservation. The replacement receipt is marked as a recovery receipt, so a
        later confirmation derives a new key instead of hitting the same pending
        reservation forever. The route only hands it out after
        ``recovery_outcome`` proved that none of the rows were written.
        """
        return self.revalidate_confirmation(
            content=content,
            filename=filename,
            preview_receipt=preview_receipt,
            hospital_id=hospital_id,
            actor_id=actor_id,
            recovery=True,
        )

    def operation_key_for_receipt(
        self,
        *,
        content: bytes,
        filename: str,
        preview_receipt: str,
        hospital_id: str,
        actor_id: str,
    ) -> str:
        """Validate receipt ownership and bytes without issuing a replacement nonce."""
        claims = self._verify_receipt(
            preview_receipt=preview_receipt,
            hospital_id=hospital_id,
            actor_id=actor_id,
        )
        content_hash = hashlib.sha256(content).hexdigest()
        if not hmac.compare_digest(content_hash, claims["content_sha256"]):
            raise self._preview_diverged()
        if self._detect_file_type(content=content, filename=filename) != claims["file_type"]:
            raise self._preview_diverged()
        return self._operation_key(claims)

    def _detect_file_type(self, *, content: bytes, filename: str) -> str:
        suffix = Path(filename or "").suffix.casefold()
        if suffix == ".xls":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Arquivos .xls não são suportados. Salve como .xlsx ou CSV e envie novamente.",
            )
        if suffix == ".xlsx":
            return "xlsx"
        if suffix == ".csv":
            return "csv"
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Envie um arquivo CSV ou XLSX. O tipo MIME não decide a aceitação.",
        )

    def _parse_rows(
        self,
        *,
        content: bytes,
        file_type: str,
        requested_sheet_name: Optional[str],
        allow_single_sheet_name: bool = False,
    ) -> tuple[
        list[tuple[int, dict[str, Any]]] | OnCallImportSheetSelectionResponse,
        OnCallImportInterpretation,
    ]:
        if file_type == "csv":
            if requested_sheet_name is not None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="sheet_name é permitido somente para arquivos XLSX.",
                )
            rows, encoding, delimiter = self._parse_csv(content)
            return rows, OnCallImportInterpretation(encoding=encoding, delimiter=delimiter)
        return self._parse_xlsx(
            content,
            requested_sheet_name,
            allow_single_sheet_name=allow_single_sheet_name,
        )

    def _parse_csv(self, content: bytes) -> tuple[list[tuple[int, dict[str, Any]]], str, str]:
        """Select an encoding/delimiter only when one delimiter fits all headers."""
        utf8_encoding = "utf-8-sig" if content.startswith(b"\xef\xbb\xbf") else "utf-8"
        for encoding in (utf8_encoding, "cp1252", "latin-1"):
            try:
                decoded = content.decode(encoding)
            except UnicodeDecodeError:
                continue
            matches: list[str] = []
            structured_delimiters: list[str] = []
            for delimiter in (",", ";"):
                try:
                    reader = csv.reader(
                        io.StringIO(decoded, newline=""), delimiter=delimiter, strict=True
                    )
                    header = next(reader)
                except (StopIteration, csv.Error):
                    continue
                if len(header) > 1:
                    structured_delimiters.append(delimiter)
                if self._headers_are_exact(header):
                    matches.append(delimiter)
            if len(matches) == 1:
                delimiter = matches[0]
                return self._rows_from_csv(decoded, delimiter), encoding, delimiter
            if len(matches) > 1:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="O delimitador do CSV é ambíguo. Use apenas vírgula ou ponto e vírgula.",
                )
            if len(structured_delimiters) == 1:
                delimiter = structured_delimiters[0]
                # The delimiter is determinable even though the header itself is
                # malformed; return the complete category report below.
                return self._rows_from_csv(decoded, delimiter), encoding, delimiter
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Não foi possível identificar o delimitador do CSV. Use vírgula ou ponto e vírgula e os oito cabeçalhos exigidos.",
        )

    def _parse_xlsx(
        self,
        content: bytes,
        requested_sheet_name: Optional[str],
        *,
        allow_single_sheet_name: bool = False,
    ) -> tuple[
        list[tuple[int, dict[str, Any]]] | OnCallImportSheetSelectionResponse,
        OnCallImportInterpretation,
    ]:
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                entries = archive.infolist()
                names = {entry.filename for entry in entries}
                if any(entry.flag_bits & 0x1 for entry in entries):
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail="Arquivos XLSX criptografados não são suportados.",
                    )
                if sum(entry.file_size for entry in entries) > int(
                    settings.on_call_import_max_xlsx_uncompressed_bytes or 0
                ):
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail="O arquivo XLSX excede o limite de conteúdo descompactado permitido.",
                    )
                if "[Content_Types].xml" not in names or "xl/workbook.xml" not in names:
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail="O arquivo XLSX não possui uma estrutura ZIP/OOXML válida.",
                    )
            workbook = load_workbook(
                io.BytesIO(content), read_only=True, data_only=True, keep_links=False
            )
        except HTTPException:
            raise
        except (zipfile.BadZipFile, OSError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Não foi possível processar o arquivo XLSX dentro dos limites de segurança.",
            ) from exc

        sheet_names = workbook.sheetnames
        if (
            requested_sheet_name is not None
            and len(sheet_names) == 1
            and not allow_single_sheet_name
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="sheet_name é permitido somente para arquivos XLSX com múltiplas abas.",
            )
        if requested_sheet_name is None and len(sheet_names) > 1:
            return (
                OnCallImportSheetSelectionResponse(sheet_names=sheet_names),
                OnCallImportInterpretation(),
            )
        selected_name = requested_sheet_name or sheet_names[0]
        if selected_name not in sheet_names:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Aba selecionada não existe no arquivo.",
            )
        self._reject_formulas(content, selected_name)
        worksheet = workbook[selected_name]
        matrix: list[list[Any]] = []
        maximum_data_rows = int(settings.on_call_import_max_rows or 0)
        data_row_count = 0
        for row_index, row in enumerate(worksheet.iter_rows(values_only=True), start=1):
            values = list(row)
            matrix.append(values)
            if row_index > 1 and any(_text(value) is not None for value in values):
                data_row_count += 1
            if data_row_count > maximum_data_rows:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail="A planilha excede o número máximo de linhas permitido para importação.",
                )
        return self._rows_from_matrix(matrix), OnCallImportInterpretation(sheet_name=selected_name)

    def _rows_from_matrix(self, matrix: list[list[Any]]) -> list[tuple[int, dict[str, Any]]]:
        if not matrix:
            raise HTTPException(status_code=422, detail="A planilha não possui cabeçalho.")
        header_indexes = self._header_indexes(matrix[0])

        rows: list[tuple[int, dict[str, Any]]] = []
        for source_line, values in enumerate(matrix[1:], start=2):
            if not any(_text(value) is not None for value in values):
                continue
            if len(values) > len(_HEADERS):
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                    detail=f"Linha {source_line} possui mais de oito colunas.",
                )
            rows.append(
                (
                    source_line,
                    {
                        key: values[index] if index < len(values) else None
                        for key, index in header_indexes.items()
                    },
                ),
            )
        return rows

    def _rows_from_csv(self, decoded: str, delimiter: str) -> list[tuple[int, dict[str, Any]]]:
        reader = csv.reader(io.StringIO(decoded, newline=""), delimiter=delimiter, strict=True)
        try:
            header_indexes = self._header_indexes(next(reader))
        except StopIteration as exc:
            raise HTTPException(status_code=422, detail="A planilha não possui cabeçalho.") from exc
        rows: list[tuple[int, dict[str, Any]]] = []
        previous_end_line = reader.line_num
        try:
            for values in reader:
                source_line = previous_end_line + 1
                previous_end_line = reader.line_num
                if not any(_text(value) is not None for value in values):
                    continue
                if len(values) > len(_HEADERS):
                    raise HTTPException(
                        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                        detail=f"Linha inicial do registro: {source_line}. O registro possui mais de oito colunas.",
                    )
                rows.append(
                    (
                        source_line,
                        {
                            key: values[index] if index < len(values) else None
                            for key, index in header_indexes.items()
                        },
                    )
                )
        except csv.Error as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Linha inicial do registro: {previous_end_line + 1}. CSV inválido.",
            ) from exc
        return rows

    def _header_indexes(self, header: list[Any]) -> dict[str, int]:
        normalized = [_comparison_key(value) for value in header]
        known = set(_HEADERS)
        duplicates = sorted({key for key in normalized if key and normalized.count(key) > 1})
        missing = sorted(known - set(normalized))
        unknown = sorted({key or "(vazio)" for key in normalized if key not in known})
        extra_count = max(0, len(header) - len(_HEADERS))
        if missing or duplicates or unknown or extra_count or len(header) != len(_HEADERS):
            categories: list[str] = []
            if missing:
                categories.append("ausentes: " + ", ".join(missing))
            if duplicates:
                categories.append("duplicados: " + ", ".join(duplicates))
            if unknown:
                categories.append("desconhecidos: " + ", ".join(unknown))
            if extra_count:
                categories.append(f"extras: {extra_count}")
            if not categories:
                categories.append("quantidade de colunas diferente de oito")
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Cabeçalhos inválidos — " + "; ".join(categories) + ".",
            )
        return {key: index for index, key in enumerate(normalized)}

    @staticmethod
    def _headers_are_exact(header: list[str]) -> bool:
        normalized = [_comparison_key(value) for value in header]
        return len(normalized) == len(_HEADERS) and set(normalized) == set(_HEADERS)

    @staticmethod
    def _reject_formulas(content: bytes, sheet_name: str) -> None:
        """Perform the required second XLSX pass with formula preservation."""
        try:
            workbook = load_workbook(
                io.BytesIO(content), read_only=True, data_only=False, keep_links=False
            )
            worksheet = workbook[sheet_name]
            header_fields = {
                column_index: _comparison_key(cell.value)
                for column_index, cell in enumerate(next(worksheet.iter_rows(max_row=1)), start=1)
            }
            for row_index, row in enumerate(worksheet.iter_rows(), start=1):
                for column_index, cell in enumerate(row, start=1):
                    if cell.data_type == "f":
                        field = header_fields.get(column_index) or "coluna"
                        if row_index == 1:
                            field = "cabeçalho"
                        raise HTTPException(
                            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                            detail=(
                                f"Linha {row_index}, campo {field}: a célula contém fórmula; "
                                "salve a planilha com valores antes de importar."
                            ),
                        )
        except HTTPException:
            raise
        except (OSError, ValueError, zipfile.BadZipFile) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Não foi possível processar o arquivo XLSX dentro dos limites de segurança.",
            ) from exc

    def _active_specialties(self, hospital_id: str) -> list[dict[str, Any]]:
        return (
            self.db.table("on_call_specialties")
            .select("id, name")
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .execute()
            .data
            or []
        )

    def _active_contacts(self, hospital_id: str) -> list[dict[str, Any]]:
        return (
            self.db.table("on_call_contacts")
            .select("id, specialty_id, full_name, phone")
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .execute()
            .data
            or []
        )

    def _active_shifts(self, hospital_id: str) -> list[dict[str, Any]]:
        return (
            self.db.table("hospital_shifts")
            .select("id, key, label, start_time, end_time")
            .eq("hospital_id", hospital_id)
            .eq("is_active", True)
            .is_("deleted_at", "null")
            .execute()
            .data
            or []
        )

    @staticmethod
    def _index_by_key(rows: list[dict[str, Any]], field: str) -> dict[str, list[dict[str, Any]]]:
        result: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for row in rows:
            result[_comparison_key(row.get(field))].append(row)
        return result

    @staticmethod
    def _shift_index(shifts: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
        result: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for shift in shifts:
            result[_comparison_key(shift.get("key"))].append(shift)
            label_key = _comparison_key(shift.get("label"))
            if label_key != _comparison_key(shift.get("key")):
                result[label_key].append(shift)
        return result

    def _resolve_specialty(
        self,
        source_line: int,
        value: Optional[str],
        specialties_by_name: dict[str, list[dict[str, Any]]],
        errors: list[OnCallImportLineError],
        missing_specialties: set[str],
    ) -> Optional[dict[str, Any]]:
        if not value:
            self._append_error(
                errors,
                source_line,
                "especialidade",
                "SPECIALTY_REQUIRED",
                "Especialidade é obrigatória",
                value,
            )
            return None
        candidates = specialties_by_name.get(_comparison_key(value), [])
        if not candidates:
            missing_specialties.add(value)
            self._append_error(
                errors,
                source_line,
                "especialidade",
                "SPECIALTY_NOT_FOUND",
                "Especialidade não encontrada",
                value,
            )
            return None
        if len(candidates) != 1:
            self._append_error(
                errors,
                source_line,
                "especialidade",
                "SPECIALTY_AMBIGUOUS",
                "Especialidade ambígua",
                value,
            )
            return None
        return candidates[0]

    def _resolve_contact(
        self,
        *,
        source_line: int,
        specialty: Optional[dict[str, Any]],
        specialty_value: Optional[str],
        contact_value: Optional[str],
        phone_value: Optional[str],
        contacts_by_specialty_and_name: dict[tuple[str, str], list[dict[str, Any]]],
        errors: list[OnCallImportLineError],
        missing_contacts: set[tuple[str, str]],
    ) -> Optional[dict[str, Any]]:
        if not contact_value:
            self._append_error(
                errors,
                source_line,
                "contato",
                "CONTACT_REQUIRED",
                "Contato é obrigatório",
                contact_value,
            )
            return None
        if specialty is None:
            return None
        candidates = contacts_by_specialty_and_name.get(
            (str(specialty["id"]), _comparison_key(contact_value)), []
        )
        if not candidates:
            missing_contacts.add((specialty_value or str(specialty["name"]), contact_value))
            self._append_error(
                errors,
                source_line,
                "contato",
                "CONTACT_NOT_FOUND",
                "Contato não encontrado",
                contact_value,
            )
            return None
        if not phone_value:
            if len(candidates) == 1:
                return candidates[0]
            self._append_error(
                errors,
                source_line,
                "telefone",
                "PHONE_REQUIRED",
                "Telefone é obrigatório para este contato",
                phone_value,
            )
            return None
        try:
            normalized_phone = normalize_phone(phone_value)
        except ValueError:
            self._append_error(
                errors, source_line, "telefone", "INVALID_PHONE", "Telefone inválido", phone_value
            )
            return None
        matching = [
            candidate for candidate in candidates if candidate.get("phone") == normalized_phone
        ]
        if not matching:
            self._append_error(
                errors,
                source_line,
                "telefone",
                "PHONE_NOT_FOUND",
                "Telefone não encontrado para o contato",
                phone_value,
            )
            return None
        if len(matching) != 1:
            self._append_error(
                errors,
                source_line,
                "telefone",
                "PHONE_AMBIGUOUS",
                "Telefone ambíguo para o contato",
                phone_value,
            )
            return None
        return matching[0]

    def _parse_date(
        self, source_line: int, value: Any, errors: list[OnCallImportLineError]
    ) -> Optional[date]:
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, date):
            return value
        rendered = _text(value)
        if rendered:
            for pattern in ("%d/%m/%Y", "%Y-%m-%d"):
                try:
                    return datetime.strptime(rendered, pattern).date()
                except ValueError:
                    continue
        self._append_error(errors, source_line, "data", "INVALID_DATE", "Data inválida", rendered)
        return None

    def _resolve_period(
        self,
        *,
        source_line: int,
        assignment_date: Optional[date],
        shift_value: Optional[str],
        start_value: Any,
        end_value: Any,
        shifts_by_name: dict[str, list[dict[str, Any]]],
        hospital_id: str,
        errors: list[OnCallImportLineError],
    ) -> Optional[tuple[datetime, datetime, Optional[str]]]:
        has_start = _text(start_value) is not None
        has_end = _text(end_value) is not None
        if shift_value and (has_start or has_end):
            self._append_error(
                errors,
                source_line,
                "periodo",
                "AMBIGUOUS_PERIOD",
                "Informe turno ou início e fim",
                shift_value,
            )
            return None
        if not shift_value and not has_start and not has_end:
            self._append_error(
                errors,
                source_line,
                "periodo",
                "MISSING_PERIOD",
                "Informe um turno ou início e fim",
                None,
            )
            return None
        if not shift_value and has_start != has_end:
            self._append_error(
                errors,
                source_line,
                "periodo",
                "INCOMPLETE_PERIOD",
                "Início e fim devem ser informados juntos",
                _text(start_value) or _text(end_value),
            )
            return None
        if assignment_date is None:
            return None

        shift_label: Optional[str] = None
        if shift_value:
            candidates = shifts_by_name.get(_comparison_key(shift_value), [])
            unique_candidates = {str(candidate["id"]): candidate for candidate in candidates}
            if not unique_candidates:
                self._append_error(
                    errors,
                    source_line,
                    "turno",
                    "SHIFT_NOT_FOUND",
                    "Turno não encontrado",
                    shift_value,
                )
                return None
            if len(unique_candidates) != 1:
                self._append_error(
                    errors, source_line, "turno", "SHIFT_AMBIGUOUS", "Turno ambíguo", shift_value
                )
                return None
            shift = next(iter(unique_candidates.values()))
            start_time = self._parse_time(
                source_line, shift.get("start_time"), "turno", errors, allow_seconds=True
            )
            end_time = self._parse_time(
                source_line, shift.get("end_time"), "turno", errors, allow_seconds=True
            )
            shift_label = str(shift["label"])
        else:
            start_time = self._parse_time(source_line, start_value, "inicio", errors)
            end_time = self._parse_time(source_line, end_value, "fim", errors)
        if start_time is None or end_time is None:
            return None
        try:
            starts_at, ends_at = self.on_call_service.materialize_local_period(
                hospital_id=hospital_id,
                assignment_date=assignment_date,
                start_time=start_time,
                end_time=end_time,
            )
        except ValueError as exc:
            self._append_error(errors, source_line, "periodo", "INVALID_LOCAL_TIME", str(exc), None)
            return None
        return starts_at, ends_at, shift_label

    def _parse_time(
        self,
        source_line: int,
        value: Any,
        field: str,
        errors: list[OnCallImportLineError],
        allow_seconds: bool = False,
    ) -> Optional[time]:
        if isinstance(value, datetime):
            return value.time().replace(tzinfo=None)
        if isinstance(value, time):
            return value.replace(tzinfo=None)
        if isinstance(value, (float, int)) and not isinstance(value, bool) and 0 <= value < 1:
            total_seconds = round(float(value) * 24 * 60 * 60)
            return time(
                hour=(total_seconds // 3600) % 24,
                minute=(total_seconds % 3600) // 60,
                second=total_seconds % 60,
            )
        rendered = _text(value)
        if rendered:
            formats = ("%H:%M", "%H:%M:%S") if allow_seconds else ("%H:%M",)
            for pattern in formats:
                try:
                    return datetime.strptime(rendered, pattern).time()
                except ValueError:
                    continue
        self._append_error(errors, source_line, field, "INVALID_TIME", "Horário inválido", rendered)
        return None

    @staticmethod
    def _append_error(
        errors: list[OnCallImportLineError],
        source_line: int,
        field: str,
        code: str,
        message: str,
        received_value: Optional[str],
    ) -> None:
        errors.append(
            OnCallImportLineError(
                source_line=source_line,
                field=field,
                code=code,
                message=message,
                received_value=received_value,
            )
        )

    @staticmethod
    def _format_date_long(value: date) -> str:
        return f"{_PORTUGUESE_WEEKDAYS[value.weekday()]}, {value.day} de {_PORTUGUESE_MONTHS[value.month - 1]} de {value.year}"

    @staticmethod
    def _group_errors(errors: list[OnCallImportLineError]) -> list[OnCallImportErrorGroup]:
        groups: dict[tuple[str, str], list[OnCallImportLineError]] = defaultdict(list)
        for error in errors:
            groups[(error.code, error.message)].append(error)
        return [
            OnCallImportErrorGroup(
                code=code,
                message=message,
                source_lines=sorted({error.source_line for error in entries}),
                received_values=sorted(
                    {error.received_value for error in entries if error.received_value is not None}
                ),
            )
            for (code, message), entries in sorted(groups.items())
        ]

    def _assignment_rows_from_preview(
        self,
        preview: OnCallImportPreviewResponse,
        hospital_id: str,
        actor_id: str,
    ) -> list[dict[str, str | None]]:
        """Resolve current IDs once more immediately before the shared insert.

        The public preview deliberately has no internal identifiers.  This final
        lookup both keeps those IDs private and prevents a deleted/recreated
        contact or specialty from being silently written after confirmation.
        """
        specialties = self._index_by_key(self._active_specialties(hospital_id), "name")
        contacts_by_specialty_and_name: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(
            list
        )
        for contact in self._active_contacts(hospital_id):
            contacts_by_specialty_and_name[
                (str(contact["specialty_id"]), _comparison_key(contact.get("full_name")))
            ].append(contact)

        rows: list[dict[str, str | None]] = []
        for line in preview.valid_lines:
            specialty_matches = specialties.get(_comparison_key(line.specialty), [])
            if len(specialty_matches) != 1:
                raise self._preview_diverged()
            specialty = specialty_matches[0]
            contact_matches = contacts_by_specialty_and_name.get(
                (str(specialty["id"]), _comparison_key(line.contact)), []
            )
            if len(contact_matches) != 1:
                raise self._preview_diverged()
            contact = contact_matches[0]
            rows.append(
                {
                    "hospital_id": hospital_id,
                    "specialty_id": str(specialty["id"]),
                    "contact_id": str(contact["id"]),
                    "starts_at": line.starts_at.isoformat(),
                    "ends_at": line.ends_at.isoformat(),
                    "notes": line.notes,
                    "created_by": actor_id,
                }
            )
        if not rows:
            raise self._preview_diverged()
        return rows

    def recovery_outcome(
        self,
        preview: OnCallImportPreviewResponse,
        hospital_id: str,
        actor_id: str,
    ) -> tuple[str, int]:
        """Tell whether a pending import was already written: all, none or partial.

        A pending reservation also covers an insert that committed while its
        response was lost, and ``on_call_assignments`` has no uniqueness guard.
        The import is a single multi-row insert, so it either wrote every row or
        none; anything in between means coincident entries that need a human.
        """
        rows = self._assignment_rows_from_preview(preview, hospital_id, actor_id)
        needed = Counter(self._assignment_identity(row) for row in rows)
        existing = self._existing_assignment_identities(hospital_id, actor_id, rows)
        matched = {identity: min(existing[identity], count) for identity, count in needed.items()}
        if all(matched[identity] == count for identity, count in needed.items()):
            return "all", len(rows)
        if not any(matched.values()):
            return "none", len(rows)
        return "partial", len(rows)

    @staticmethod
    def _assignment_identity(row: dict[str, Any]) -> tuple[str, str, datetime, datetime]:
        return (
            str(row["specialty_id"]),
            str(row["contact_id"]),
            datetime.fromisoformat(str(row["starts_at"]).replace("Z", "+00:00")),
            datetime.fromisoformat(str(row["ends_at"]).replace("Z", "+00:00")),
        )

    def _existing_assignment_identities(
        self, hospital_id: str, actor_id: str, rows: list[dict[str, Any]]
    ) -> Counter:
        """Count this actor's live assignments inside the import window, page by page."""
        starts = [self._assignment_identity(row)[2] for row in rows]
        page_size = 1000
        found: Counter = Counter()
        offset = 0
        while True:
            page = (
                self.db.table("on_call_assignments")
                .select("specialty_id, contact_id, starts_at, ends_at")
                .eq("hospital_id", hospital_id)
                .eq("created_by", actor_id)
                .is_("deleted_at", "null")
                .gte("starts_at", min(starts).isoformat())
                .lte("starts_at", max(starts).isoformat())
                .order("id")
                .range(offset, offset + page_size - 1)
                .execute()
            ).data or []
            found.update(self._assignment_identity(row) for row in page)
            if len(page) < page_size:
                return found
            offset += page_size

    @staticmethod
    def _canonical_json(value: Any) -> str:
        return json.dumps(value, separators=(",", ":"), sort_keys=True, ensure_ascii=True)

    @classmethod
    def _canonical_result(
        cls,
        *,
        file_type: str,
        interpretation: OnCallImportInterpretation,
        total_rows: int,
        valid_lines: list[OnCallImportValidLine],
        line_errors: list[OnCallImportLineError],
        resolved_references: list[dict[str, str]],
    ) -> dict[str, Any]:
        """Return the fixed result fingerprint bound to a preview receipt."""
        value = {
            "file_type": file_type,
            "interpretation": interpretation.model_dump(mode="json"),
            "line_errors": [error.model_dump(mode="json") for error in line_errors],
            "resolved_references": resolved_references,
            "total_rows": total_rows,
            "valid_lines": [line.model_dump(mode="json") for line in valid_lines],
        }
        return {
            "error_rows": len({error.source_line for error in line_errors}),
            "sha256": hashlib.sha256(cls._canonical_json(value).encode("utf-8")).hexdigest(),
            "total_rows": total_rows,
            "valid_rows": len(valid_lines),
        }

    @staticmethod
    def _receipt_error(status_code: int, code: str, message: str) -> HTTPException:
        return HTTPException(status_code=status_code, detail={"code": code, "message": message})

    @classmethod
    def _preview_diverged(cls) -> HTTPException:
        return cls._receipt_error(
            status.HTTP_409_CONFLICT,
            "PREVIEW_DIVERGED",
            "A prévia não corresponde mais ao arquivo ou aos cadastros atuais.",
        )

    @classmethod
    def _verify_receipt(
        cls,
        *,
        preview_receipt: str,
        hospital_id: str,
        actor_id: str,
    ) -> dict[str, Any]:
        """Verify an opaque HMAC-authenticated receipt without logging its contents."""
        try:
            payload = json.loads(cls._receipt_fernet().decrypt(preview_receipt.encode("ascii")))
        except (
            AttributeError,
            UnicodeEncodeError,
            InvalidToken,
            ValueError,
            json.JSONDecodeError,
        ) as exc:
            raise cls._preview_diverged() from exc

        if not isinstance(payload, dict):
            raise cls._preview_diverged()

        expected_keys = {
            "actor_id",
            "content_sha256",
            "exp",
            "file_type",
            "hospital_id",
            "iat",
            "interpretation",
            "nonce",
            "result",
            "ttl",
            "v",
        }
        if payload.get("v") != 1:
            raise cls._preview_diverged()
        if set(payload) == expected_keys | {"recovery"}:
            if payload["recovery"] is not True:
                raise cls._preview_diverged()
        elif set(payload) != expected_keys:
            raise cls._preview_diverged()
        if payload.get("hospital_id") != hospital_id or payload.get("actor_id") != actor_id:
            raise cls._preview_diverged()
        if (
            not isinstance(payload.get("exp"), int)
            or not isinstance(payload.get("iat"), int)
            or not isinstance(payload.get("ttl"), int)
            or payload["ttl"] < 60
            or payload["exp"] != payload["iat"] + payload["ttl"]
        ):
            raise cls._preview_diverged()
        if payload["exp"] <= int(datetime.now().timestamp()):
            raise cls._receipt_error(
                status.HTTP_410_GONE,
                "PREVIEW_RECEIPT_EXPIRED",
                "O comprovante da prévia expirou. Gere uma nova prévia.",
            )
        if (
            payload.get("file_type") not in {"csv", "xlsx"}
            or not isinstance(payload.get("content_sha256"), str)
            or not re.fullmatch(r"[0-9a-f]{64}", payload["content_sha256"])
            or not isinstance(payload.get("nonce"), str)
            or len(payload["nonce"]) < 32
            or not isinstance(payload.get("result"), dict)
        ):
            raise cls._preview_diverged()
        try:
            interpretation = OnCallImportInterpretation.model_validate(payload["interpretation"])
        except (TypeError, ValueError) as exc:
            raise cls._preview_diverged() from exc
        if interpretation.model_dump(mode="json") != payload["interpretation"]:
            raise cls._preview_diverged()
        result = payload["result"]
        expected_result_keys = {"error_rows", "sha256", "total_rows", "valid_rows"}
        if (
            set(result) != expected_result_keys
            or any(
                not isinstance(result[key], int) or result[key] < 0
                for key in expected_result_keys - {"sha256"}
            )
            or not isinstance(result["sha256"], str)
            or not re.fullmatch(r"[0-9a-f]{64}", result["sha256"])
            or result["total_rows"] != result["valid_rows"] + result["error_rows"]
        ):
            raise cls._preview_diverged()
        return payload

    @classmethod
    def _operation_key(cls, claims: dict[str, Any]) -> str:
        """Derive a server-side import operation key; clients never provide one."""
        stable_context = {
            "actor_id": claims["actor_id"],
            "content_sha256": claims["content_sha256"],
            "hospital_id": claims["hospital_id"],
            "interpretation": claims["interpretation"],
            "result": claims["result"],
        }
        if claims.get("recovery") is True:
            # Only a recovery receipt carries its nonce into the key. Previewing
            # the same file again keeps the same key and therefore cannot duplicate.
            stable_context["recovery_nonce"] = claims["nonce"]
        secret = str(settings.on_call_import_receipt_hmac_secret or "").encode("utf-8")
        return hmac.new(
            secret, cls._canonical_json(stable_context).encode("utf-8"), hashlib.sha256
        ).hexdigest()

    @classmethod
    def _sign_receipt(
        cls,
        *,
        hospital_id: str,
        actor_id: str,
        content: bytes,
        file_type: str,
        interpretation: OnCallImportInterpretation,
        canonical_result: dict[str, Any],
        recovery: bool = False,
    ) -> str:
        now = int(datetime.now().timestamp())
        ttl_seconds = int(settings.on_call_import_receipt_ttl_seconds or 0)
        payload = {
            "actor_id": actor_id,
            "content_sha256": hashlib.sha256(content).hexdigest(),
            "exp": now + ttl_seconds,
            "file_type": file_type,
            "hospital_id": hospital_id,
            "iat": now,
            "interpretation": interpretation.model_dump(mode="json"),
            "nonce": secrets.token_urlsafe(24),
            "result": canonical_result,
            "ttl": ttl_seconds,
            "v": 1,
        }
        if recovery:
            payload["recovery"] = True
        # Fernet combines AES encryption and an HMAC. The receipt therefore keeps
        # the signed context opaque to the client while retaining stateless
        # verification on the server. Raw hashes, nonce and identity remain inside
        # the authenticated envelope and never enter logs or response fields.
        return (
            cls._receipt_fernet()
            .encrypt(cls._canonical_json(payload).encode("utf-8"))
            .decode("ascii")
        )

    @staticmethod
    def _receipt_fernet() -> Fernet:
        """Derive a stable Fernet key from the server-only receipt secret."""
        secret = str(settings.on_call_import_receipt_hmac_secret or "").encode("utf-8")
        return Fernet(base64.urlsafe_b64encode(hashlib.sha256(secret).digest()))

    @staticmethod
    def _error_type(exc: HTTPException) -> str:
        """Derive a bounded error category without putting request data in logs."""
        detail = exc.detail
        if isinstance(detail, dict):
            return str(detail.get("code", "IMPORT_REJECTED"))[:80]
        return f"HTTP_{exc.status_code}"

    @staticmethod
    def _log_rejection(content: bytes, error_type: str) -> None:
        """Log only error kind plus a non-reversible HMAC correlation value."""
        secret = str(settings.on_call_import_receipt_hmac_secret or "").encode("utf-8")
        correlation = hmac.new(secret, content, hashlib.sha256).hexdigest()[:16]
        logger.info(
            "On-call import rejected",
            extra={"error_type": error_type, "import_correlation": correlation},
        )
