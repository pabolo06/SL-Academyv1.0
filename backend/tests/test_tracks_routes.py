from unittest.mock import AsyncMock, patch
from uuid import UUID

import pytest
from fastapi import HTTPException
from postgrest.types import ReturnMethod

from api.routes.tracks import delete_track


TRACK_ID = UUID("c5188e01-7eee-4a17-964e-2e66cc528fef")
MANAGER = {
    "user_id": "49107786-e2e9-4e4c-a911-adef5a4086d3",
    "email": "manager@test.local",
    "hospital_id": "00000000-0000-0000-0000-000000000001",
    "role": "manager",
}


class _Result:
    def __init__(self, data):
        self.data = data


class _TrackQuery:
    def __init__(self, existing_rows):
        self.existing_rows = existing_rows
        self.returning = None
        self.updated = None
        self.eq_calls = []

    def select(self, *_args):
        return self

    def update(self, payload, *, returning=ReturnMethod.representation):
        self.updated = payload
        self.returning = returning
        return self

    def eq(self, *args):
        self.eq_calls.append(args)
        return self

    def is_(self, *_args):
        return self

    def limit(self, *_args):
        return self

    def execute(self):
        if self.updated is None:
            return _Result(self.existing_rows)
        return _Result(None)


class _TrackDb:
    def __init__(self, existing_rows):
        self.query = _TrackQuery(existing_rows)

    def table(self, name):
        assert name == "tracks"
        return self.query


@pytest.mark.asyncio
async def test_delete_track_uses_minimal_return_after_existence_check():
    db = _TrackDb([{"id": str(TRACK_ID)}])

    with patch("api.routes.tracks.invalidate_cache", new=AsyncMock()):
        result = await delete_track(TRACK_ID, current_user=MANAGER, db=db, admin_db=db)

    assert result is None
    assert db.query.returning is ReturnMethod.minimal
    assert db.query.updated["deleted_at"]
    assert ("hospital_id", MANAGER["hospital_id"]) in db.query.eq_calls


@pytest.mark.asyncio
async def test_delete_track_returns_404_when_track_is_not_visible():
    db = _TrackDb([])

    with pytest.raises(HTTPException) as exc_info:
        await delete_track(TRACK_ID, current_user=MANAGER, db=db, admin_db=db)

    assert exc_info.value.status_code == 404
    assert db.query.updated is None
