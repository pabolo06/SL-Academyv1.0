"""Contract tests for the mandatory campaign Pydantic models."""

from datetime import date, datetime, timezone
from uuid import UUID

import pytest
from pydantic import ValidationError

from models.mandatory_campaigns import (
    CampaignStatus,
    LessonCompletionCreate,
    LessonCompletionMethod,
    MandatoryCampaignActivate,
    MandatoryCampaignAggregateResponse,
    MandatoryCampaignCreate,
    MandatoryCampaignResponse,
)


TRACK_ID = UUID("11111111-1111-4111-8111-111111111111")
CAMPAIGN_ID = UUID("22222222-2222-4222-8222-222222222222")
HOSPITAL_ID = UUID("33333333-3333-4333-8333-333333333333")
LESSON_ID = UUID("44444444-4444-4444-8444-444444444444")
ATTEMPT_ID = UUID("55555555-5555-4555-8555-555555555555")


def test_campaign_create_validates_uuid_and_forbids_client_tenant() -> None:
    campaign = MandatoryCampaignCreate.model_validate(
        {"track_id": str(TRACK_ID)}
    )

    assert campaign.track_id == TRACK_ID
    assert campaign.model_dump() == {"track_id": TRACK_ID}

    with pytest.raises(ValidationError):
        MandatoryCampaignCreate.model_validate(
            {"track_id": str(TRACK_ID), "hospital_id": str(HOSPITAL_ID)}
        )


def test_campaign_activation_requires_a_current_due_date_without_tenant_fields() -> None:
    current_due_date = date.today().isoformat()
    activation = MandatoryCampaignActivate.model_validate(
        {"current_due_date": current_due_date}
    )

    assert activation.current_due_date.isoformat() == current_due_date
    assert "hospital_id" not in activation.model_dump()

    with pytest.raises(ValidationError):
        MandatoryCampaignActivate.model_validate(
            {"current_due_date": current_due_date, "hospital_id": str(HOSPITAL_ID)}
        )


def test_completion_method_requires_matching_test_attempt() -> None:
    with pytest.raises(ValidationError):
        LessonCompletionCreate.model_validate(
            {"lesson_id": str(LESSON_ID), "completion_method": "post_test"}
        )

    with pytest.raises(ValidationError):
        LessonCompletionCreate.model_validate(
            {
                "lesson_id": str(LESSON_ID),
                "completion_method": "lesson_marker",
                "test_attempt_id": str(ATTEMPT_ID),
            }
        )

    completion = LessonCompletionCreate.model_validate(
        {
            "lesson_id": str(LESSON_ID),
            "completion_method": LessonCompletionMethod.POST_TEST,
            "test_attempt_id": str(ATTEMPT_ID),
        }
    )
    assert completion.test_attempt_id == ATTEMPT_ID
    assert "hospital_id" not in completion.model_dump()


def test_campaign_response_exposes_explicit_lifecycle_state() -> None:
    campaign = MandatoryCampaignResponse.model_validate(
        {
            "id": str(CAMPAIGN_ID),
            "hospital_id": str(HOSPITAL_ID),
            "track_id": str(TRACK_ID),
            "status": "active",
            "activated_at": "2026-07-19T12:00:00Z",
            "created_at": "2026-07-19T12:00:00Z",
            "updated_at": "2026-07-19T12:00:00Z",
        }
    )

    assert campaign.status is CampaignStatus.ACTIVE
    assert campaign.model_dump()["status"] is CampaignStatus.ACTIVE
    assert campaign.activated_at == datetime(2026, 7, 19, 12, tzinfo=timezone.utc)


def test_aggregate_response_rejects_inconsistent_progress() -> None:
    campaign = {
        "id": str(CAMPAIGN_ID),
        "hospital_id": str(HOSPITAL_ID),
        "track_id": str(TRACK_ID),
        "status": "draft",
        "created_at": "2026-07-19T12:00:00Z",
        "updated_at": "2026-07-19T12:00:00Z",
    }
    with pytest.raises(ValidationError):
        MandatoryCampaignAggregateResponse.model_validate(
            {
                "campaign": campaign,
                "assigned_doctors": 1,
                "completed_doctors": 1,
                "pending_doctors": 1,
                "overdue_doctors": 0,
                "completion_rate": 100,
            }
        )
