"""RLS-aware service for the managerial PA context endpoints."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import logging
from dataclasses import dataclass
from datetime import date, datetime, timezone, tzinfo
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Iterable
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from supabase import Client

from core.config import settings
from models.pa_results import (
    PA_COUNTER_FIELDS,
    PAContextListQuery,
    PAEntriesQuery,
    PAHistoryQuery,
    PAInsurancePlanCreate,
    PAInsurancePlanStatusUpdate,
    PAOperationalEntryCorrection,
    PAOperationalEntryCreate,
    PAOperationalEntryReopen,
    PAOperationalEntryVoid,
)
from services.audit_logger import audit_logger

logger = logging.getLogger(__name__)

CURSOR_VERSION = 1
CURSOR_SECRET = settings.session_secret_key.encode("utf-8")


class PACursorError(ValueError):
    """Raised when a PA list cursor is malformed or has been tampered with."""


@dataclass(frozen=True)
class PAAuditContext:
    """Technical context needed to write an audit event."""

    actor_id: str
    hospital_id: str
    ip_address: str | None = None
    user_agent: str | None = None


class PAResultsService:
    """Read PA context with an authenticated Supabase client.

    Args:
        db: Supabase client authenticated with the current user's JWT. The
            service intentionally has no default client and never creates an
            administrative fallback.
    """

    def __init__(self, db: Client) -> None:
        self.db = db

    def list_campaigns(
        self,
        hospital_id: str,
        query_params: PAContextListQuery,
    ) -> dict[str, Any]:
        """List active campaigns and eligible historical campaigns."""
        campaigns = self._rows(
            self.db.table("mandatory_track_campaigns")
            .select("id, hospital_id, track_id, status, created_at")
            .eq("hospital_id", hospital_id)
        )
        t0_campaign_ids = self._value_set(
            self._rows(
                self.db.table("pa_campaign_sector_t0")
                .select("campaign_id")
                .eq("hospital_id", hospital_id)
            ),
            "campaign_id",
        )
        has_history = bool(
            self._rows(
                self.db.table("pa_operational_entries")
                .select("id")
                .eq("hospital_id", hospital_id)
                .limit(1)
            )
        )
        track_ids = {str(row["track_id"]) for row in campaigns if row.get("track_id")}
        track_titles = self._track_titles(hospital_id, track_ids)

        items = []
        for row in campaigns:
            campaign_id = str(row["id"])
            campaign_status = str(row.get("status") or "")
            campaign_has_t0 = campaign_id in t0_campaign_ids
            if campaign_status == "draft":
                continue
            if campaign_status == "archived" and not (
                query_params.include_inactive and (has_history or campaign_has_t0)
            ):
                continue
            items.append(
                {
                    "id": campaign_id,
                    "track_title": track_titles.get(str(row.get("track_id")), ""),
                    "status": campaign_status,
                    "is_active": campaign_status == "active",
                    "has_history": has_history,
                    "has_t0": campaign_has_t0,
                    "created_at": str(row.get("created_at") or ""),
                }
            )
        return self._paginate(items, query_params, sort_field="created_at")

    def list_sectors(
        self,
        hospital_id: str,
        campaign_id: UUID,
        query_params: PAContextListQuery,
    ) -> dict[str, Any]:
        """List sectors selected by campaign scope or historical context."""
        campaign = self._campaign_or_404(hospital_id, campaign_id)
        t0_rows = self._rows(
            self.db.table("pa_campaign_sector_t0")
            .select("sector_id")
            .eq("hospital_id", hospital_id)
            .eq("campaign_id", str(campaign_id))
        )
        t0_sector_ids = self._value_set(t0_rows, "sector_id")
        history_rows = self._rows(
            self.db.table("pa_operational_entries")
            .select("sector_id")
            .eq("hospital_id", hospital_id)
        )
        history_sector_ids = self._value_set(history_rows, "sector_id")

        effective_sector_ids = self._campaign_sector_scope_ids(hospital_id, campaign_id)
        explicit_sector_ids = self._campaign_include_sector_ids(
            hospital_id, campaign_id
        )
        source_ids = (
            effective_sector_ids
            | explicit_sector_ids
            | history_sector_ids
            | t0_sector_ids
        )

        if str(campaign.get("status")) == "draft":
            raise HTTPException(status_code=404, detail="Campaign not found")
        if str(campaign.get("status")) == "archived" and not (
            query_params.include_inactive and (history_sector_ids or t0_sector_ids)
        ):
            raise HTTPException(status_code=404, detail="Campaign not found")

        sectors = self._rows(
            self.db.table("hospital_sectors")
            .select("id, name, is_active, created_at")
            .eq("hospital_id", hospital_id)
            .is_("deleted_at", "null")
        )
        items = []
        for row in sectors:
            sector_id = str(row["id"])
            if sector_id not in source_ids:
                continue
            is_active = bool(row.get("is_active"))
            has_history = sector_id in history_sector_ids
            has_t0 = sector_id in t0_sector_ids
            if not is_active and not (
                query_params.include_inactive and (has_history or has_t0)
            ):
                continue
            sources = [
                source
                for source, source_set in (
                    ("effective_scope", effective_sector_ids),
                    ("explicit_inclusion", explicit_sector_ids),
                    ("history", history_sector_ids),
                    ("t0", t0_sector_ids),
                )
                if sector_id in source_set
            ]
            items.append(
                {
                    "id": sector_id,
                    "name": str(row.get("name") or ""),
                    "is_active": is_active,
                    "selection_sources": sources,
                    "has_history": has_history,
                    "has_t0": has_t0,
                    "created_at": str(row.get("created_at") or ""),
                }
            )
        return self._paginate(items, query_params, sort_field="created_at")

    def list_insurance_plans(
        self,
        hospital_id: str,
        include_inactive: bool = False,
    ) -> dict[str, list[dict[str, Any]]]:
        """List plans belonging only to the session hospital."""
        query = (
            self.db.table("pa_insurance_plans")
            .select("id, display_name, is_active, created_at, updated_at")
            .eq("hospital_id", hospital_id)
            .order("display_name", desc=False)
            .limit(100)
        )
        if not include_inactive:
            query = query.eq("is_active", True)
        rows = self._rows(query)
        return {"items": rows}

    def list_entries(
        self,
        hospital_id: str,
        query_params: PAEntriesQuery,
    ) -> dict[str, Any]:
        """List one current version per operational context.

        The entry pointer is the source of truth for active contexts. When a
        context has no pointer, ``include_void`` exposes only its latest void
        version so that it can be found and reopened without making an old
        version look current.
        """
        entry_query = (
            self.db.table("pa_operational_entries")
            .select(
                "id, hospital_id, sector_id, competence_month, insurance_plan_id, "
                "current_version_id"
            )
            .eq("hospital_id", hospital_id)
        )
        if query_params.sector_id is not None:
            entry_query = entry_query.eq("sector_id", str(query_params.sector_id))
        if query_params.insurance_plan_id is not None:
            entry_query = entry_query.eq(
                "insurance_plan_id", str(query_params.insurance_plan_id)
            )
        entry_rows = self._rows(entry_query)
        entry_rows = self._filter_competence_range(
            entry_rows,
            query_params.competence_from,
            query_params.competence_to,
        )
        if not entry_rows:
            return {"items": [], "next_cursor": None}

        version_select = (
            "id, hospital_id, entry_id, previous_version_id, version_type, status, "
            "pa_visits, pa_originated_admissions, ward_originated_requests, "
            "ward_denials, icu_originated_requests, icu_as_ward_cases, reason, "
            "created_by, created_at"
        )
        active_version_ids = {
            str(row["current_version_id"])
            for row in entry_rows
            if row.get("current_version_id") is not None
        }
        version_rows: list[dict[str, Any]] = []
        if active_version_ids:
            version_rows.extend(
                self._rows(
                    self.db.table("pa_operational_entry_versions")
                    .select(version_select)
                    .eq("hospital_id", hospital_id)
                    .in_("id", sorted(active_version_ids))
                )
            )
        if query_params.include_void:
            void_entry_ids = {
                str(row["id"])
                for row in entry_rows
                if row.get("current_version_id") is None
            }
            if void_entry_ids:
                version_rows.extend(
                    self._rows(
                        self.db.table("pa_operational_entry_versions")
                        .select(version_select)
                        .eq("hospital_id", hospital_id)
                        .eq("status", "void")
                        .in_("entry_id", sorted(void_entry_ids))
                    )
                )
        versions_by_id = {str(row["id"]): row for row in version_rows if row.get("id")}
        latest_void_by_entry = self._latest_versions_by_entry(
            (row for row in version_rows if row.get("status") == "void")
        )
        created_by_names = self._created_by_names(hospital_id, version_rows)
        items: list[dict[str, Any]] = []

        for entry in entry_rows:
            entry_id = str(entry["id"])
            current_version_id = entry.get("current_version_id")
            version = (
                versions_by_id.get(str(current_version_id))
                if current_version_id
                else None
            )
            if version is None:
                if not query_params.include_void:
                    continue
                version = latest_void_by_entry.get(entry_id)
            if version is None:
                continue
            items.append(
                self._entry_list_item(
                    entry,
                    version,
                    created_by_names.get(str(version.get("created_by")), "Gestor"),
                )
            )

        result = self._paginate(
            items,
            query_params,
            sort_field="created_at",
            preserve_created_at=True,
        )
        for item in result["items"]:
            item.pop("id", None)
        return result

    def list_operational_entries(
        self,
        hospital_id: str,
        query_params: PAEntriesQuery,
    ) -> dict[str, Any]:
        """Backward-compatible descriptive alias for ``list_entries``."""
        return self.list_entries(hospital_id, query_params)

    def list_history(
        self,
        hospital_id: str,
        query_params: PAHistoryQuery,
    ) -> dict[str, Any]:
        """List append-only versions and compare each one to its predecessor.

        Status and mutation-type filters are applied after differences are
        calculated. This preserves the predecessor context needed to produce
        correct ``changed_fields`` even when the predecessor is filtered out.
        """
        self._validate_context_resource(
            "hospital_sectors", query_params.sector_id, hospital_id
        )
        self._validate_context_resource(
            "pa_insurance_plans",
            query_params.insurance_plan_id,
            hospital_id,
        )

        selected_entry_id = (
            str(query_params.entry_id) if query_params.entry_id else None
        )
        if query_params.entry_id is not None:
            self._validate_context_resource(
                "pa_operational_entries",
                query_params.entry_id,
                hospital_id,
            )
        if query_params.version_id is not None:
            version_context = self._rows(
                self.db.table("pa_operational_entry_versions")
                .select("id, entry_id")
                .eq("id", str(query_params.version_id))
                .eq("hospital_id", hospital_id)
                .limit(1)
            )
            if not version_context:
                raise HTTPException(status_code=404, detail="PA version not found")
            selected_entry_id = str(version_context[0]["entry_id"])

        entry_query = (
            self.db.table("pa_operational_entries")
            .select(
                "id, hospital_id, sector_id, competence_month, insurance_plan_id, "
                "current_version_id"
            )
            .eq("hospital_id", hospital_id)
            .eq("sector_id", str(query_params.sector_id))
            .eq("insurance_plan_id", str(query_params.insurance_plan_id))
        )
        if selected_entry_id:
            entry_query = entry_query.eq("id", selected_entry_id)
        entry_rows = self._rows(entry_query)
        if query_params.competence_month is not None:
            entry_rows = [
                row
                for row in entry_rows
                if self._row_month(row.get("competence_month"))
                == query_params.competence_month
            ]
        if not entry_rows:
            return {"items": [], "next_cursor": None}

        entry_by_id = {str(row["id"]): row for row in entry_rows}
        version_rows = self._rows(
            self.db.table("pa_operational_entry_versions")
            .select(
                "id, hospital_id, entry_id, previous_version_id, version_type, status, "
                "pa_visits, pa_originated_admissions, ward_originated_requests, "
                "ward_denials, icu_originated_requests, icu_as_ward_cases, reason, "
                "created_by, created_at"
            )
            .eq("hospital_id", hospital_id)
            .in_("entry_id", sorted(entry_by_id))
        )
        versions_by_id = {str(row["id"]): row for row in version_rows if row.get("id")}
        created_by_names = self._created_by_names(hospital_id, version_rows)
        items: list[dict[str, Any]] = []

        for version in version_rows:
            entry = entry_by_id.get(str(version.get("entry_id")))
            if entry is None:
                continue
            if query_params.version_id and str(version.get("id")) != str(
                query_params.version_id
            ):
                continue
            if (
                query_params.version_type
                and version.get("version_type") != query_params.version_type
            ):
                continue
            if query_params.status and version.get("status") != query_params.status:
                continue
            predecessor = versions_by_id.get(str(version.get("previous_version_id")))
            items.append(
                self._history_item(
                    entry,
                    version,
                    predecessor,
                    created_by_names.get(str(version.get("created_by")), "Gestor"),
                )
            )

        result = self._paginate(
            items,
            query_params,
            sort_field="created_at",
            preserve_created_at=True,
        )
        for item in result["items"]:
            item.pop("id", None)
        return result

    def list_operational_history(
        self,
        hospital_id: str,
        query_params: PAHistoryQuery,
    ) -> dict[str, Any]:
        """Backward-compatible descriptive alias for ``list_history``."""
        return self.list_history(hospital_id, query_params)

    def analyze(
        self,
        hospital_id: str,
        campaign_id: UUID,
        sector_id: UUID,
        insurance_plan_id: UUID,
        window_days: int,
    ) -> dict[str, Any]:
        """Build the authoritative monthly analysis for one hospital context.

        The service reads only the current version pointer for each operational
        context. It keeps missing and void contexts distinct and performs all
        rate arithmetic after summing the raw counters for a comparison period.
        """
        if window_days not in (30, 60, 90):
            raise HTTPException(
                status_code=422, detail="window_days must be 30, 60 or 90"
            )

        campaign, sector, plan = self._analysis_context(
            hospital_id,
            campaign_id,
            sector_id,
            insurance_plan_id,
        )
        t0 = self._analysis_t0(hospital_id, campaign_id, sector_id)
        entries = self._analysis_entries(hospital_id, sector_id, insurance_plan_id)
        timezone_name = self._hospital_timezone(hospital_id)

        if t0["status"] == "fixed" and t0.get("effective_at"):
            t0_month = self._local_month(t0["effective_at"], timezone_name)
            period_size = window_days // 30
            before_months, after_months = self._comparison_months(t0_month, period_size)
            monthly_months = before_months + [t0_month] + after_months
        else:
            before_months = []
            after_months = []
            monthly_months = sorted(entries)

        monthly, pending, void = self._monthly_response(
            entries, monthly_months, t0, timezone_name
        )
        comparison = self._comparison(
            t0=t0,
            before_months=before_months,
            after_months=after_months,
            entries=entries,
            pending_competences=pending,
            void_competences=void,
            context_active=bool(
                campaign.get("status") == "active"
                and sector.get("is_active") is True
                and plan.get("is_active") is True
            ),
            timezone_name=timezone_name,
        )
        return {
            "context": {
                "campaign_id": str(campaign_id),
                "sector_id": str(sector_id),
                "insurance_plan_id": str(insurance_plan_id),
                "window_days": window_days,
                "campaign_active": campaign.get("status") == "active",
                "sector_active": sector.get("is_active") is True,
                "insurance_plan_active": plan.get("is_active") is True,
            },
            "t0": t0,
            "monthly": monthly,
            "comparison": comparison,
            "pending_competences": pending,
            "void_competences": void,
        }

    @classmethod
    def _comparison_months(
        cls,
        t0_month: date,
        period_size: int,
    ) -> tuple[list[date], list[date]]:
        """Return complete calendar months immediately around the local T0 month.

        ``competence_month`` is always normalized to the first day of its month.
        Building both sides from that boundary prevents elapsed-day arithmetic
        from introducing partial periods around a timestamp near a month edge.
        """
        before_months = [
            cls._add_months(t0_month, -offset) for offset in range(period_size, 0, -1)
        ]
        after_months = [
            cls._add_months(t0_month, offset) for offset in range(1, period_size + 1)
        ]
        return before_months, after_months

    def _analysis_context(
        self,
        hospital_id: str,
        campaign_id: UUID,
        sector_id: UUID,
        insurance_plan_id: UUID,
    ) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
        """Validate all analytical identifiers and campaign-sector scope."""
        campaign_rows = self._rows(
            self.db.table("mandatory_track_campaigns")
            .select("id, hospital_id, track_id, status, activated_at")
            .eq("id", str(campaign_id))
            .eq("hospital_id", hospital_id)
            .limit(1)
        )
        sector_rows = self._rows(
            self.db.table("hospital_sectors")
            .select("id, hospital_id, is_active, deleted_at")
            .eq("id", str(sector_id))
            .eq("hospital_id", hospital_id)
            .limit(1)
        )
        plan_rows = self._rows(
            self.db.table("pa_insurance_plans")
            .select("id, hospital_id, is_active")
            .eq("id", str(insurance_plan_id))
            .eq("hospital_id", hospital_id)
            .limit(1)
        )
        if not campaign_rows or not sector_rows or not plan_rows:
            raise HTTPException(status_code=404, detail="PA analysis context not found")
        campaign, sector, plan = campaign_rows[0], sector_rows[0], plan_rows[0]
        if campaign.get("status") == "draft" or not campaign.get("track_id"):
            raise HTTPException(
                status_code=404, detail="PA analysis campaign not available"
            )
        if sector.get("deleted_at") is not None:
            raise HTTPException(status_code=404, detail="PA analysis sector not found")

        historical_t0 = self._rows(
            self.db.table("pa_campaign_sector_t0")
            .select("sector_id")
            .eq("hospital_id", hospital_id)
            .eq("campaign_id", str(campaign_id))
            .eq("sector_id", str(sector_id))
            .limit(1)
        )
        scoped_sector_ids = self._campaign_sector_scope_ids(hospital_id, campaign_id)
        scoped_sector_ids |= self._campaign_include_sector_ids(hospital_id, campaign_id)
        historical_context = bool(
            campaign.get("status") != "active"
            or sector.get("is_active") is not True
            or plan.get("is_active") is not True
        )
        if str(sector_id) not in scoped_sector_ids and not (
            historical_t0 and historical_context
        ):
            raise HTTPException(
                status_code=404,
                detail="PA analysis sector is outside campaign scope",
            )
        return campaign, sector, plan

    def _analysis_t0(
        self,
        hospital_id: str,
        campaign_id: UUID,
        sector_id: UUID,
    ) -> dict[str, Any]:
        """Return the immutable snapshot or the current pending T0 metrics."""
        rows = self._rows(
            self.db.table("pa_campaign_sector_t0")
            .select(
                "effective_at, fixed_at, eligible_count, completed_count, adherence_percentage"
            )
            .eq("hospital_id", hospital_id)
            .eq("campaign_id", str(campaign_id))
            .eq("sector_id", str(sector_id))
            .limit(1)
        )
        if rows:
            row = rows[0]
            eligible_count = int(row.get("eligible_count") or 0)
            return {
                "status": "fixed",
                "pending_reason": None,
                "effective_at": self._row_datetime(row.get("effective_at")),
                "fixed_at": self._row_datetime(row.get("fixed_at")),
                "eligible_count": eligible_count,
                "completed_count": int(row.get("completed_count") or 0),
                **self._adherence(
                    eligible_count,
                    self._percentage(row.get("adherence_percentage")),
                ),
            }

        raw_state = self._rpc(
            "get_pa_analysis_t0_state",
            {"p_campaign_id": str(campaign_id), "p_sector_id": str(sector_id)},
        )
        # A missing RPC result in a local/test database means that no temporal
        # event has made an eligible population observable yet. Database and
        # authorization errors are intentionally not swallowed here.
        state = (
            self._single_dict(raw_state, "Invalid PA T0 state")
            if raw_state not in (None, [])
            else {}
        )
        eligible_count = int(state.get("eligible_count") or 0)
        completed_count = int(state.get("completed_count") or 0)
        adherence = self._adherence(
            eligible_count,
            self._percentage(state.get("adherence_percentage")),
        )
        if state.get("status") == "fixed":
            return {
                "status": "fixed",
                "pending_reason": None,
                "effective_at": self._row_datetime(state.get("effective_at")),
                "fixed_at": self._row_datetime(state.get("fixed_at")),
                "eligible_count": eligible_count,
                "completed_count": completed_count,
                **adherence,
            }
        return {
            "status": "pending",
            "pending_reason": (
                "completion_below_threshold"
                if eligible_count
                else "no_eligible_doctors"
            ),
            "effective_at": None,
            "fixed_at": None,
            "eligible_count": eligible_count,
            "completed_count": completed_count,
            **adherence,
        }

    @staticmethod
    def _adherence(eligible_count: int, percentage: float | None) -> dict[str, Any]:
        """Apply the not-applicable rule when the eligible population is zero.

        The eligible count is the denominator of the adherence rate, so a zero
        population hides the percentage instead of publishing a misleading one.
        """
        if not eligible_count:
            return {"adherence_state": "not_applicable", "adherence_percentage": None}
        return {"adherence_state": "available", "adherence_percentage": percentage}

    def _analysis_entries(
        self,
        hospital_id: str,
        sector_id: UUID,
        insurance_plan_id: UUID,
    ) -> dict[date, dict[str, Any]]:
        """Load current and void contexts, then map active versions by month."""
        entry_rows = self._rows(
            self.db.table("pa_operational_entries")
            .select(
                "id, competence_month, current_version_id, sector_id, insurance_plan_id"
            )
            .eq("hospital_id", hospital_id)
            .eq("sector_id", str(sector_id))
            .eq("insurance_plan_id", str(insurance_plan_id))
        )
        current_ids = {
            str(row["current_version_id"])
            for row in entry_rows
            if row.get("current_version_id") is not None
        }
        versions: dict[str, dict[str, Any]] = {}
        if current_ids:
            version_rows = self._rows(
                self.db.table("pa_operational_entry_versions")
                .select(
                    "id, entry_id, status, pa_visits, pa_originated_admissions, "
                    "ward_originated_requests, ward_denials, icu_originated_requests, "
                    "icu_as_ward_cases"
                )
                .eq("hospital_id", hospital_id)
                .in_("id", sorted(current_ids))
            )
            versions = {str(row["id"]): row for row in version_rows if row.get("id")}

        result: dict[date, dict[str, Any]] = {}
        for row in entry_rows:
            month = self._row_month(row.get("competence_month"))
            if month is None:
                continue
            version_id = row.get("current_version_id")
            if version_id is None:
                result[month] = {"availability": "void"}
                continue
            version = versions.get(str(version_id))
            if version is None or version.get("status") != "active":
                result[month] = {"availability": "missing"}
                continue
            result[month] = {
                "availability": "available",
                **{field: int(version.get(field) or 0) for field in PA_COUNTER_FIELDS},
            }
        return result

    def _monthly_response(
        self,
        entries: dict[date, dict[str, Any]],
        months: list[date],
        t0: dict[str, Any],
        timezone_name: str,
    ) -> tuple[list[dict[str, Any]], list[date], list[date]]:
        """Materialize ordered monthly values and explicit completeness lists."""
        pending: list[date] = []
        void: list[date] = []
        monthly: list[dict[str, Any]] = []
        t0_month = (
            self._local_month(t0["effective_at"], timezone_name)
            if t0.get("effective_at")
            else None
        )
        for month in sorted(set(months)):
            if t0_month and month == t0_month:
                monthly.append(self._monthly_item(month, "excluded", None))
                continue
            value = entries.get(month)
            availability = str(value.get("availability")) if value else "missing"
            if availability in ("missing", "void"):
                pending.append(month)
                if availability == "void":
                    void.append(month)
                monthly.append(self._monthly_item(month, availability, None))
            else:
                monthly.append(self._monthly_item(month, "available", value))
        return monthly, pending, void

    @classmethod
    def _monthly_item(
        cls,
        month: date,
        availability: str,
        value: dict[str, Any] | None,
    ) -> dict[str, Any]:
        """Build a monthly response item without converting missing data to zero."""
        if availability != "available" or value is None:
            return {
                "competence_month": month,
                "availability": availability,
                **{field: None for field in PA_COUNTER_FIELDS},
                "rates": cls._empty_rates(),
            }
        counters = {field: int(value[field]) for field in PA_COUNTER_FIELDS}
        return {
            "competence_month": month,
            "availability": "available",
            **counters,
            "rates": cls._rates(counters),
        }

    def _comparison(
        self,
        *,
        t0: dict[str, Any],
        before_months: list[date],
        after_months: list[date],
        entries: dict[date, dict[str, Any]],
        pending_competences: list[date],
        void_competences: list[date],
        context_active: bool,
        timezone_name: str,
    ) -> dict[str, Any]:
        """Calculate comparison state, weighted periods and observed deltas."""
        before: dict[str, Any] = {"months": before_months, "consolidated": None}
        after: dict[str, Any] = {"months": after_months, "consolidated": None}
        unavailable = {
            "state": "t0_pending" if t0["status"] == "pending" else "window_incomplete",
            "before": before,
            "after": after,
            "absolute_differences": None,
            "percentage_point_differences": None,
            "label": "variação observada",
        }
        if not context_active:
            unavailable["state"] = "inactive_context"
            return unavailable
        if t0["status"] != "fixed":
            return unavailable
        required = before_months + after_months
        if (
            pending_competences
            or void_competences
            or any(
                month not in entries
                or entries[month].get("availability") != "available"
                for month in required
            )
            or not self._after_window_ended(after_months, timezone_name)
        ):
            return unavailable

        before_period = self._consolidate(before_months, entries)
        after_period = self._consolidate(after_months, entries)
        before["consolidated"] = before_period
        after["consolidated"] = after_period
        return {
            "state": "available",
            "before": before,
            "after": after,
            "absolute_differences": {
                field: after_period[field] - before_period[field]
                for field in PA_COUNTER_FIELDS
            },
            "percentage_point_differences": {
                key: self._percentage_difference(
                    before_period["rates"][key]["percentage"],
                    after_period["rates"][key]["percentage"],
                )
                for key in ("pa_conversion", "ward_denial", "icu_reclassification")
            },
            "label": "variação observada",
        }

    @classmethod
    def _consolidate(
        cls, months: list[date], entries: dict[date, dict[str, Any]]
    ) -> dict[str, Any]:
        """Sum counters before deriving rates, avoiding an average of rates."""
        counters = {
            field: sum(int(entries[month][field]) for month in months)
            for field in PA_COUNTER_FIELDS
        }
        return {**counters, "rates": cls._rates(counters)}

    @staticmethod
    def _rates(counters: dict[str, int]) -> dict[str, dict[str, Any]]:
        """Calculate the three rates from aggregate numerators and denominators."""
        return {
            "pa_conversion": PAResultsService._rate(
                counters["pa_originated_admissions"], counters["pa_visits"]
            ),
            "ward_denial": PAResultsService._rate(
                counters["ward_denials"], counters["ward_originated_requests"]
            ),
            "icu_reclassification": PAResultsService._rate(
                counters["icu_as_ward_cases"], counters["icu_originated_requests"]
            ),
        }

    @staticmethod
    def _rate(numerator: int, denominator: int) -> dict[str, Any]:
        """Return a six-decimal percentage while preserving zero operands."""
        return {
            "numerator": numerator,
            "denominator": denominator,
            "percentage": PAResultsService._percentage(
                Decimal(numerator) * 100 / denominator
            )
            if denominator
            else None,
            "state": "available" if denominator else "not_applicable",
        }

    @staticmethod
    def _empty_rates() -> dict[str, dict[str, Any]]:
        """Represent rates for missing, void or excluded observations."""
        return {
            key: {
                "numerator": None,
                "denominator": None,
                "percentage": None,
                "state": "not_applicable",
            }
            for key in ("pa_conversion", "ward_denial", "icu_reclassification")
        }

    @staticmethod
    def _percentage(value: Any) -> float | None:
        """Normalize a numeric percentage to six decimal places."""
        if value is None:
            return None
        decimal = Decimal(str(value)).quantize(
            Decimal("0.000001"), rounding=ROUND_HALF_UP
        )
        return float(decimal)

    @classmethod
    def _percentage_difference(cls, before: Any, after: Any) -> float | None:
        """Calculate observed percentage-point variation when both rates apply."""
        if before is None or after is None:
            return None
        return cls._percentage(Decimal(str(after)) - Decimal(str(before)))

    @staticmethod
    def _add_months(value: date, amount: int) -> date:
        """Add calendar months without introducing partial-month windows."""
        index = value.year * 12 + value.month - 1 + amount
        return date(index // 12, index % 12 + 1, 1)

    @staticmethod
    def _local_month(value: datetime, timezone_name: str) -> date:
        """Convert an event timestamp to the hospital's calendar month."""
        try:
            timezone_info: tzinfo = ZoneInfo(timezone_name)
        except Exception:
            timezone_info = timezone.utc
        aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return aware.astimezone(timezone_info).date().replace(day=1)

    @staticmethod
    def _after_window_ended(months: list[date], timezone_name: str) -> bool:
        """Require the final complete competence to be in the past."""
        if not months:
            return False
        try:
            timezone_info: tzinfo = ZoneInfo(timezone_name)
        except Exception:
            timezone_info = timezone.utc
        current_month = datetime.now(timezone_info).date().replace(day=1)
        return months[-1] < current_month

    def _hospital_timezone(self, hospital_id: str) -> str:
        """Read the tenant timezone used for T0 month and window closure."""
        rows = self._rows(
            self.db.table("hospitals").select("timezone").eq("id", hospital_id).limit(1)
        )
        return str(rows[0].get("timezone") or "UTC") if rows else "UTC"

    @staticmethod
    def _row_datetime(value: Any) -> datetime | None:
        """Parse Supabase timestamps into timezone-aware datetimes."""
        if isinstance(value, datetime):
            return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        if value is None:
            return None
        text = str(value).replace("Z", "+00:00")
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)

    def create_insurance_plan(
        self,
        payload: PAInsurancePlanCreate,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Create a plan through the tenant-aware database RPC."""
        result = self._rpc(
            "create_pa_insurance_plan",
            {"p_display_name": payload.display_name},
        )
        plan = self._single_dict(result, "Insurance plan mutation returned no result")
        self._audit(
            "pa_insurance_plan.created",
            audit_context,
            str(plan["id"]),
            None,
            {"display_name": payload.display_name, "is_active": True},
        )
        return plan

    def update_insurance_plan_status(
        self,
        plan_id: UUID,
        payload: PAInsurancePlanStatusUpdate,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Change plan status through the tenant-aware database RPC."""
        old_rows = self._rows(
            self.db.table("pa_insurance_plans")
            .select("id, is_active")
            .eq("id", str(plan_id))
            .eq("hospital_id", audit_context.hospital_id)
            .limit(1)
        )
        if not old_rows:
            raise HTTPException(status_code=404, detail="Insurance plan not found")
        result = self._rpc(
            "update_pa_insurance_plan_status",
            {
                "p_plan_id": str(plan_id),
                "p_is_active": payload.is_active,
                "p_campaign_id": str(payload.campaign_id)
                if payload.campaign_id
                else None,
                "p_sector_id": str(payload.sector_id) if payload.sector_id else None,
                "p_reason": payload.reason,
            },
        )
        response = self._single_dict(
            result, "Insurance plan status mutation returned no result"
        )
        self._audit(
            "pa_insurance_plan.status_changed",
            audit_context,
            str(plan_id),
            {"is_active": bool(old_rows[0].get("is_active"))},
            {
                "is_active": payload.is_active,
                "reason": payload.reason,
                "campaign_id": str(payload.campaign_id)
                if payload.campaign_id
                else None,
                "sector_id": str(payload.sector_id) if payload.sector_id else None,
            },
        )
        return response

    def create_operational_entry(
        self,
        payload: PAOperationalEntryCreate,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Create an initial PA entry and version in one database transaction."""
        entry_id = uuid4()
        version_id = uuid4()
        audit_created_at = datetime.utcnow().isoformat()
        audit_new_value = self._entry_audit_value(
            version_id=version_id,
            version_type="initial",
            status="active",
            payload=payload,
        )
        result = self._rpc(
            "create_pa_operational_entry",
            {
                "p_sector_id": str(payload.sector_id),
                "p_insurance_plan_id": str(payload.insurance_plan_id),
                "p_competence_month": payload.competence_month.isoformat(),
                "p_pa_visits": payload.pa_visits,
                "p_pa_originated_admissions": payload.pa_originated_admissions,
                "p_ward_originated_requests": payload.ward_originated_requests,
                "p_ward_denials": payload.ward_denials,
                "p_icu_originated_requests": payload.icu_originated_requests,
                "p_icu_as_ward_cases": payload.icu_as_ward_cases,
                "p_entry_id": str(entry_id),
                "p_version_id": str(version_id),
                "p_audit_created_at": audit_created_at,
                "p_audit_signature": self._sign_entry_audit(
                    "pa_operational_result_created",
                    audit_context,
                    entry_id,
                    None,
                    audit_new_value,
                    audit_created_at,
                ),
                "p_ip_address": audit_context.ip_address,
                "p_user_agent": audit_context.user_agent,
            },
        )
        return self._single_dict(result, "PA entry creation returned no result")

    def correct_operational_entry(
        self,
        entry_id: UUID,
        payload: PAOperationalEntryCorrection,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Append a correction after the expected active version."""
        version_id = uuid4()
        audit_created_at = datetime.utcnow().isoformat()
        old_value = self._version_audit_value(
            self._load_version_for_audit(
                entry_id, payload.expected_version_id, audit_context
            ),
            include_reason=False,
        )
        new_value = self._entry_audit_value(
            version_id=version_id,
            version_type="correction",
            status="active",
            payload=payload,
            include_reason=True,
        )
        result = self._rpc(
            "correct_pa_operational_entry",
            {
                "p_entry_id": str(entry_id),
                "p_expected_version_id": str(payload.expected_version_id),
                "p_pa_visits": payload.pa_visits,
                "p_pa_originated_admissions": payload.pa_originated_admissions,
                "p_ward_originated_requests": payload.ward_originated_requests,
                "p_ward_denials": payload.ward_denials,
                "p_icu_originated_requests": payload.icu_originated_requests,
                "p_icu_as_ward_cases": payload.icu_as_ward_cases,
                "p_reason": payload.reason,
                "p_version_id": str(version_id),
                "p_audit_created_at": audit_created_at,
                "p_audit_signature": self._sign_entry_audit(
                    "pa_operational_result_corrected",
                    audit_context,
                    entry_id,
                    old_value,
                    new_value,
                    audit_created_at,
                ),
                "p_ip_address": audit_context.ip_address,
                "p_user_agent": audit_context.user_agent,
            },
        )
        return self._single_dict(result, "PA entry correction returned no result")

    def void_operational_entry(
        self,
        entry_id: UUID,
        payload: PAOperationalEntryVoid,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Append a void version and clear the current version pointer."""
        version_id = uuid4()
        audit_created_at = datetime.utcnow().isoformat()
        old_value = self._version_audit_value(
            self._load_version_for_audit(
                entry_id, payload.expected_version_id, audit_context
            ),
            include_reason=False,
        )
        new_value = {
            **old_value,
            "schema_version": 1,
            "version_id": str(version_id),
            "version_type": "void",
            "status": "void",
            "reason": payload.reason,
        }
        result = self._rpc(
            "void_pa_operational_entry",
            {
                "p_entry_id": str(entry_id),
                "p_expected_version_id": str(payload.expected_version_id),
                "p_reason": payload.reason,
                "p_version_id": str(version_id),
                "p_audit_created_at": audit_created_at,
                "p_audit_signature": self._sign_entry_audit(
                    "pa_operational_result_voided",
                    audit_context,
                    entry_id,
                    old_value,
                    new_value,
                    audit_created_at,
                ),
                "p_ip_address": audit_context.ip_address,
                "p_user_agent": audit_context.user_agent,
            },
        )
        return self._single_dict(result, "PA entry void mutation returned no result")

    def reopen_operational_entry(
        self,
        entry_id: UUID,
        payload: PAOperationalEntryReopen,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Append a fresh active version after the latest void version."""
        version_id = uuid4()
        audit_created_at = datetime.utcnow().isoformat()
        old_value = self._version_audit_value(
            self._load_version_for_audit(
                entry_id, payload.expected_version_id, audit_context
            ),
            include_reason=False,
        )
        new_value = self._entry_audit_value(
            version_id=version_id,
            version_type="reopen",
            status="active",
            payload=payload,
            include_reason=True,
        )
        result = self._rpc(
            "reopen_pa_operational_entry",
            {
                "p_entry_id": str(entry_id),
                "p_expected_version_id": str(payload.expected_version_id),
                "p_pa_visits": payload.pa_visits,
                "p_pa_originated_admissions": payload.pa_originated_admissions,
                "p_ward_originated_requests": payload.ward_originated_requests,
                "p_ward_denials": payload.ward_denials,
                "p_icu_originated_requests": payload.icu_originated_requests,
                "p_icu_as_ward_cases": payload.icu_as_ward_cases,
                "p_reason": payload.reason,
                "p_version_id": str(version_id),
                "p_audit_created_at": audit_created_at,
                "p_audit_signature": self._sign_entry_audit(
                    "pa_operational_result_reopened",
                    audit_context,
                    entry_id,
                    old_value,
                    new_value,
                    audit_created_at,
                ),
                "p_ip_address": audit_context.ip_address,
                "p_user_agent": audit_context.user_agent,
            },
        )
        return self._single_dict(result, "PA entry reopen returned no result")

    @staticmethod
    def _entry_list_item(
        entry: dict[str, Any],
        version: dict[str, Any],
        created_by_name: str,
    ) -> dict[str, Any]:
        """Map an entry and its selected version to the public list contract."""
        return {
            "id": str(entry["id"]),
            "entry_id": str(entry["id"]),
            "sector_id": str(entry["sector_id"]),
            "insurance_plan_id": str(entry["insurance_plan_id"]),
            "competence_month": entry["competence_month"],
            "current_version_id": (
                str(entry["current_version_id"])
                if entry.get("current_version_id") is not None
                else None
            ),
            "status": version.get("status"),
            "version_type": version.get("version_type"),
            **{field: version.get(field) for field in PA_COUNTER_FIELDS},
            "reason": version.get("reason"),
            "created_by": version.get("created_by"),
            "created_by_name": created_by_name,
            "created_at": version.get("created_at"),
        }

    @classmethod
    def _history_item(
        cls,
        entry: dict[str, Any],
        version: dict[str, Any],
        predecessor: dict[str, Any] | None,
        created_by_name: str,
    ) -> dict[str, Any]:
        """Map a version and calculate safe differences against its predecessor."""
        changed_fields: list[dict[str, Any]] = []
        if predecessor is not None:
            changed_fields = [
                {
                    "field": field,
                    "previous_value": predecessor.get(field),
                    "new_value": version.get(field),
                }
                for field in PA_COUNTER_FIELDS
                if predecessor.get(field) != version.get(field)
            ]
        return {
            "id": str(version["id"]),
            "entry_id": str(entry["id"]),
            "version_id": str(version["id"]),
            "previous_version_id": (
                str(version["previous_version_id"])
                if version.get("previous_version_id") is not None
                else None
            ),
            "competence_month": entry["competence_month"],
            "sector_id": str(entry["sector_id"]),
            "insurance_plan_id": str(entry["insurance_plan_id"]),
            "version_type": version.get("version_type"),
            "status": version.get("status"),
            **{field: version.get(field) for field in PA_COUNTER_FIELDS},
            "reason": version.get("reason"),
            "created_by": version.get("created_by"),
            "created_by_name": created_by_name,
            "created_at": version.get("created_at"),
            "changed_fields": changed_fields,
        }

    @classmethod
    def _latest_versions_by_entry(
        cls,
        versions: Iterable[dict[str, Any]],
    ) -> dict[str, dict[str, Any]]:
        """Keep the newest version for each entry using deterministic ordering."""
        latest: dict[str, dict[str, Any]] = {}
        for version in versions:
            entry_id = version.get("entry_id")
            if entry_id is None:
                continue
            key = str(entry_id)
            current = latest.get(key)
            candidate_key = (
                str(version.get("created_at") or ""),
                str(version.get("id") or ""),
            )
            current_key = (
                (str(current.get("created_at") or ""), str(current.get("id") or ""))
                if current
                else ("", "")
            )
            if current is None or candidate_key > current_key:
                latest[key] = version
        return latest

    def _created_by_names(
        self,
        hospital_id: str,
        versions: Iterable[dict[str, Any]],
    ) -> dict[str, str]:
        """Load and sanitize author names without exposing cross-tenant profiles."""
        author_ids = {
            str(version["created_by"])
            for version in versions
            if version.get("created_by") is not None
        }
        if not author_ids:
            return {}
        rows = self._rows(
            self.db.table("profiles")
            .select("id, full_name")
            .eq("hospital_id", hospital_id)
            .in_("id", sorted(author_ids))
        )
        return {
            str(row["id"]): self._sanitize_created_by_name(row.get("full_name"))
            for row in rows
            if row.get("id") is not None
        }

    @staticmethod
    def _sanitize_created_by_name(value: Any) -> str:
        """Remove control characters and bound display names for list responses."""
        text = "".join(
            character for character in str(value or "Gestor") if ord(character) >= 32
        )
        return text.strip()[:120] or "Gestor"

    @staticmethod
    def _row_month(value: Any) -> date | None:
        """Convert a Supabase date value to a month boundary for filtering."""
        if isinstance(value, datetime):
            return value.date().replace(day=1)
        if isinstance(value, date):
            return value.replace(day=1)
        if value is None:
            return None
        try:
            return date.fromisoformat(str(value)[:10]).replace(day=1)
        except ValueError:
            return None

    @classmethod
    def _filter_competence_range(
        cls,
        rows: Iterable[dict[str, Any]],
        competence_from: date | None,
        competence_to: date | None,
    ) -> list[dict[str, Any]]:
        """Apply validated monthly boundaries to rows returned by Supabase."""
        filtered: list[dict[str, Any]] = []
        for row in rows:
            month = cls._row_month(row.get("competence_month"))
            if month is None:
                continue
            if competence_from and month < competence_from:
                continue
            if competence_to and month > competence_to:
                continue
            filtered.append(row)
        return filtered

    def _validate_context_resource(
        self,
        table_name: str,
        resource_id: UUID,
        hospital_id: str,
    ) -> None:
        """Return a uniform 404 for context identifiers outside the session tenant."""
        rows = self._rows(
            self.db.table(table_name)
            .select("id")
            .eq("id", str(resource_id))
            .eq("hospital_id", hospital_id)
            .limit(1)
        )
        if not rows:
            detail_by_table = {
                "hospital_sectors": "PA sector not found",
                "pa_insurance_plans": "Insurance plan not found",
                "pa_operational_entries": "PA entry not found",
            }
            detail = detail_by_table.get(table_name, "PA resource not found")
            raise HTTPException(status_code=404, detail=detail)

    def _load_version_for_audit(
        self,
        entry_id: UUID,
        expected_version_id: UUID,
        audit_context: PAAuditContext,
    ) -> dict[str, Any]:
        """Load the expected version only to build the signed audit envelope."""
        rows = self._rows(
            self.db.table("pa_operational_entry_versions")
            .select(
                "id, version_type, status, pa_visits, pa_originated_admissions, "
                "ward_originated_requests, ward_denials, icu_originated_requests, "
                "icu_as_ward_cases"
            )
            .eq("id", str(expected_version_id))
            .eq("entry_id", str(entry_id))
            .eq("hospital_id", audit_context.hospital_id)
            .limit(1)
        )
        return rows[0] if rows else {"id": str(expected_version_id)}

    @staticmethod
    def _version_audit_value(
        row: dict[str, Any], include_reason: bool
    ) -> dict[str, Any]:
        """Normalize a persisted version into the audit schema."""
        value: dict[str, Any] = {
            "schema_version": 1,
            "version_id": str(row.get("id") or ""),
            "version_type": row.get("version_type"),
            "status": row.get("status"),
            "pa_visits": row.get("pa_visits"),
            "pa_originated_admissions": row.get("pa_originated_admissions"),
            "ward_originated_requests": row.get("ward_originated_requests"),
            "ward_denials": row.get("ward_denials"),
            "icu_originated_requests": row.get("icu_originated_requests"),
            "icu_as_ward_cases": row.get("icu_as_ward_cases"),
        }
        if include_reason:
            value["reason"] = row.get("reason")
        return value

    @staticmethod
    def _entry_audit_value(
        *,
        version_id: UUID,
        version_type: str,
        status: str,
        payload: Any,
        include_reason: bool = False,
    ) -> dict[str, Any]:
        """Build the same aggregate-only audit value assembled by the RPC."""
        value: dict[str, Any] = {
            "schema_version": 1,
            "version_id": str(version_id),
            "version_type": version_type,
            "status": status,
            "pa_visits": payload.pa_visits,
            "pa_originated_admissions": payload.pa_originated_admissions,
            "ward_originated_requests": payload.ward_originated_requests,
            "ward_denials": payload.ward_denials,
            "icu_originated_requests": payload.icu_originated_requests,
            "icu_as_ward_cases": payload.icu_as_ward_cases,
        }
        if include_reason:
            value["reason"] = payload.reason
        if hasattr(payload, "sector_id"):
            value.update(
                {
                    "sector_id": str(payload.sector_id),
                    "insurance_plan_id": str(payload.insurance_plan_id),
                    "competence_month": payload.competence_month.isoformat(),
                }
            )
        return value

    @staticmethod
    def _sign_entry_audit(
        event_type: str,
        audit_context: PAAuditContext,
        entry_id: UUID,
        old_value: dict[str, Any] | None,
        new_value: dict[str, Any],
        created_at: str,
    ) -> str:
        """Sign the exact aggregate-only envelope persisted by the mutation RPC."""
        return audit_logger.build_mutation_signature(
            event_type=event_type,
            actor_id=audit_context.actor_id,
            hospital_id=audit_context.hospital_id,
            resource_type="pa_operational_entry",
            resource_id=str(entry_id),
            old_value=old_value,
            new_value=new_value,
            ip_address=audit_context.ip_address,
            created_at=created_at,
        )

    def _campaign_or_404(self, hospital_id: str, campaign_id: UUID) -> dict[str, Any]:
        rows = self._rows(
            self.db.table("mandatory_track_campaigns")
            .select("id, hospital_id, status")
            .eq("id", str(campaign_id))
            .eq("hospital_id", hospital_id)
            .limit(1)
        )
        if not rows:
            raise HTTPException(status_code=404, detail="Campaign not found")
        return rows[0]

    def _campaign_sector_scope_ids(
        self, hospital_id: str, campaign_id: UUID
    ) -> set[str]:
        direct = self._value_set(
            self._rows(
                self.db.table("mandatory_campaign_sector_scopes")
                .select("sector_id")
                .eq("campaign_id", str(campaign_id))
                .eq("hospital_id", hospital_id)
            ),
            "sector_id",
        )
        team_ids = self._value_set(
            self._rows(
                self.db.table("mandatory_campaign_team_scopes")
                .select("team_id")
                .eq("campaign_id", str(campaign_id))
                .eq("hospital_id", hospital_id)
            ),
            "team_id",
        )
        if not team_ids:
            return direct
        teams = self._rows(
            self.db.table("hospital_teams")
            .select("id, sector_id")
            .eq("hospital_id", hospital_id)
            .in_("id", sorted(team_ids))
            .eq("is_active", True)
            .is_("deleted_at", "null")
        )
        return direct | {str(row["sector_id"]) for row in teams if row.get("sector_id")}

    def _campaign_include_sector_ids(
        self, hospital_id: str, campaign_id: UUID
    ) -> set[str]:
        include_doctor_ids = self._value_set(
            self._rows(
                self.db.table("mandatory_campaign_doctor_overrides")
                .select("doctor_id")
                .eq("campaign_id", str(campaign_id))
                .eq("hospital_id", hospital_id)
                .eq("action", "include")
            ),
            "doctor_id",
        )
        if not include_doctor_ids:
            return set()
        assignments = self._rows(
            self.db.table("doctor_team_assignments")
            .select("team_id, doctor_id")
            .eq("hospital_id", hospital_id)
            .in_("doctor_id", sorted(include_doctor_ids))
            .is_("ended_at", "null")
        )
        team_ids = {str(row["team_id"]) for row in assignments if row.get("team_id")}
        if not team_ids:
            return set()
        teams = self._rows(
            self.db.table("hospital_teams")
            .select("id, sector_id")
            .eq("hospital_id", hospital_id)
            .in_("id", sorted(team_ids))
            .eq("is_active", True)
            .is_("deleted_at", "null")
        )
        return {str(row["sector_id"]) for row in teams if row.get("sector_id")}

    def _track_titles(self, hospital_id: str, track_ids: set[str]) -> dict[str, str]:
        if not track_ids:
            return {}
        rows = self._rows(
            self.db.table("tracks")
            .select("id, title")
            .eq("hospital_id", hospital_id)
            .in_("id", sorted(track_ids))
            .is_("deleted_at", "null")
        )
        return {str(row["id"]): str(row.get("title") or "") for row in rows}

    def _rpc(self, name: str, params: dict[str, Any]) -> Any:
        try:
            response = self.db.rpc(name, params).execute()
        except Exception as exc:
            self._raise_database_error(exc)
            raise AssertionError("unreachable")
        return response.data

    def _audit(
        self,
        event_type: str,
        context: PAAuditContext,
        resource_id: str,
        old_value: dict[str, Any] | None,
        new_value: dict[str, Any] | None,
    ) -> None:
        """Write only the minimal domain fields needed for traceability."""
        try:
            audit_logger.log(
                event_type=event_type,
                actor_id=context.actor_id,
                hospital_id=context.hospital_id,
                resource_type="pa_insurance_plan",
                resource_id=resource_id,
                old_value=old_value,
                new_value=new_value,
                ip_address=context.ip_address,
                user_agent=context.user_agent,
            )
        except Exception as exc:
            logger.error(
                "PA audit write failed",
                extra={"event_type": event_type, "error_type": type(exc).__name__},
            )
            raise HTTPException(
                status_code=500,
                detail="Failed to record PA mutation audit",
            ) from exc

    @staticmethod
    def _rows(query: Any) -> list[dict[str, Any]]:
        response = query.execute()
        data = response.data or []
        if isinstance(data, dict):
            return [data]
        return [row for row in data if isinstance(row, dict)]

    @staticmethod
    def _value_set(rows: Iterable[dict[str, Any]], field: str) -> set[str]:
        return {str(row[field]) for row in rows if row.get(field) is not None}

    @staticmethod
    def _single_dict(data: Any, detail: str) -> dict[str, Any]:
        if isinstance(data, list):
            data = data[0] if data else None
        if not isinstance(data, dict):
            raise HTTPException(status_code=500, detail=detail)
        return data

    @classmethod
    def _paginate(
        cls,
        items: list[dict[str, Any]],
        query_params: PAContextListQuery | PAEntriesQuery | PAHistoryQuery,
        sort_field: str,
        preserve_created_at: bool = False,
    ) -> dict[str, Any]:
        ordered = sorted(
            items,
            key=lambda row: (str(row.get(sort_field) or ""), str(row.get("id") or "")),
            reverse=True,
        )
        if query_params.cursor:
            cursor_value, cursor_id = cls._decode_cursor(query_params.cursor)
            ordered = [
                row
                for row in ordered
                if (str(row.get(sort_field) or ""), str(row.get("id") or ""))
                < (cursor_value, cursor_id)
            ]
        page = ordered[: query_params.limit + 1]
        has_next = len(page) > query_params.limit
        page = page[: query_params.limit]
        next_cursor = None
        if has_next and page:
            last = page[-1]
            next_cursor = cls._encode_cursor(
                str(last.get(sort_field) or ""),
                str(last.get("id") or ""),
            )
        if not preserve_created_at:
            for row in page:
                row.pop("created_at", None)
        return {"items": page, "next_cursor": next_cursor}

    @staticmethod
    def _encode_cursor(sort_value: str, row_id: str) -> str:
        payload = json.dumps(
            {"v": CURSOR_VERSION, "value": sort_value, "id": str(UUID(row_id))},
            separators=(",", ":"),
        ).encode("utf-8")
        encoded = base64.urlsafe_b64encode(payload).rstrip(b"=")
        signature = hmac.new(CURSOR_SECRET, encoded, hashlib.sha256).digest()[:16]
        signature_text = base64.urlsafe_b64encode(signature).decode("ascii").rstrip("=")
        return f"{encoded.decode('ascii')}.{signature_text}"

    @staticmethod
    def _decode_cursor(cursor: str) -> tuple[str, str]:
        try:
            encoded, encoded_signature = cursor.split(".", 1)
            raw = encoded.encode("ascii")
            padding = "=" * (-len(encoded_signature) % 4)
            signature = base64.urlsafe_b64decode(
                (encoded_signature + padding).encode("ascii")
            )
            expected = hmac.new(CURSOR_SECRET, raw, hashlib.sha256).digest()[:16]
            if not hmac.compare_digest(signature, expected):
                raise PACursorError("invalid cursor signature")
            payload_padding = "=" * (-len(encoded) % 4)
            payload = json.loads(
                base64.urlsafe_b64decode((encoded + payload_padding).encode("ascii"))
            )
            if payload.get("v") != CURSOR_VERSION:
                raise PACursorError("unsupported cursor version")
            row_id = str(UUID(str(payload["id"])))
            value = str(payload["value"])
            if not value:
                raise PACursorError("cursor value is required")
            return value, row_id
        except (AttributeError, KeyError, ValueError, TypeError, binascii.Error) as exc:
            raise PACursorError("invalid cursor") from exc

    @staticmethod
    def _raise_database_error(exc: Exception) -> None:
        message = " ".join(
            str(value)
            for value in (
                getattr(exc, "code", ""),
                getattr(exc, "message", ""),
                getattr(exc, "details", ""),
                str(exc),
            )
        )
        # Every mapped branch below discards the provider payload, which leaves
        # 4xx responses undiagnosable in production. Record the code and message
        # once, before mapping, so a mapped status can still be traced.
        logger.warning(
            "PA database error mapped to an API response",
            extra={
                "error_type": type(exc).__name__,
                "provider_error_code": str(getattr(exc, "code", "")),
                "provider_error_message": str(getattr(exc, "message", "")),
            },
        )
        if "pa_manager_required" in message:
            raise HTTPException(
                status_code=403, detail="Manager access is required"
            ) from exc
        if "pa_operational_entry_duplicate" in message:
            raise HTTPException(
                status_code=409,
                detail="An entry already exists for this sector, month and insurance plan",
            ) from exc
        if "pa_insurance_plan_duplicate" in message or "23505" in message:
            raise HTTPException(
                status_code=409,
                detail="Insurance plan name already exists",
            ) from exc
        if "pa_insurance_plan_not_found" in message:
            raise HTTPException(
                status_code=404, detail="Insurance plan not found"
            ) from exc
        if "pa_reactivation_context_invalid" in message:
            raise HTTPException(
                status_code=422, detail="Reactivation context is invalid"
            ) from exc
        if "pa_insurance_plan_name_invalid" in message:
            raise HTTPException(
                status_code=422, detail="Insurance plan name is invalid"
            ) from exc
        if "pa_status_reason_invalid" in message:
            raise HTTPException(
                status_code=422, detail="Status reason is invalid"
            ) from exc
        if "pa_entry_not_found" in message:
            raise HTTPException(status_code=404, detail="PA entry not found") from exc
        if "pa_entry_context_invalid" in message:
            raise HTTPException(
                status_code=404, detail="PA entry context is invalid"
            ) from exc
        if "pa_expected_version_conflict" in message:
            raise HTTPException(
                status_code=409, detail="Expected PA version is stale"
            ) from exc
        if "pa_expected_void_version_conflict" in message:
            raise HTTPException(
                status_code=409,
                detail="Expected void PA version is stale",
            ) from exc
        if "pa_entry_not_active" in message or "pa_reopen_context_invalid" in message:
            raise HTTPException(
                status_code=409, detail="PA entry transition is invalid"
            ) from exc
        if "pa_reason_invalid" in message or "pa_counters_required" in message:
            raise HTTPException(
                status_code=422, detail="PA entry values are invalid"
            ) from exc
        if "PA competence_month" in message or "PA counter relationships" in message:
            raise HTTPException(
                status_code=422, detail="PA entry values are invalid"
            ) from exc
        logger.error(
            "PA database operation failed",
            extra={"error_type": type(exc).__name__},
        )
        raise HTTPException(status_code=500, detail="PA operation failed") from exc
