"""Pydantic models for the external calendar (.ics) subscription."""

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class CalendarTokenStatusResponse(BaseModel):
    """Whether a subscription exists — never the token itself.

    The plaintext token is only ever returned by the issue endpoint; the database
    stores just its hash, so it cannot be shown again.
    """

    is_active: bool = False
    created_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = Field(
        default=None,
        description="Last time a calendar client fetched the feed",
    )


class CalendarTokenIssuedResponse(BaseModel):
    """The one and only moment the token is exposed."""

    feed_path: str = Field(
        ...,
        description="Path of the .ics feed, to be joined with the app origin",
    )
