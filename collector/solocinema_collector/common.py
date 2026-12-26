"""Pieces every chain's collector shares: probe results, snapshots, run status."""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import asdict
from datetime import UTC, date, datetime
from typing import Any, Protocol
from zoneinfo import ZoneInfo

from .models import SeatParseResult, SeatSnapshot, SeatStatus
from .storage import Repository

REGINA_TZ = ZoneInfo("America/Regina")
BROWSER_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)


class CollectedShowing(Protocol):
    @property
    def source_id(self) -> str: ...
    @property
    def starts_at(self) -> datetime: ...


def normalize_movie_title(title: str) -> str:
    ascii_title = unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")
    return slug or "untitled"


def no_count_result(message: str, raw_status: SeatStatus = "unknown") -> SeatParseResult:
    """A probe result that carries no seat numbers, and why."""
    return SeatParseResult(
        inferred_occupied=None,
        available_seats=None,
        total_sellable_seats=None,
        raw_status=raw_status,
        confidence="low",
        error_message=message,
    )


def snapshot_from_result(showing: CollectedShowing, parsed: SeatParseResult) -> SeatSnapshot:
    return SeatSnapshot(
        showing_source_id=showing.source_id,
        inferred_occupied=parsed.inferred_occupied,
        available_seats=parsed.available_seats,
        total_sellable_seats=parsed.total_sellable_seats,
        raw_status=parsed.raw_status,
        confidence=parsed.confidence,
        error_message=parsed.error_message,
    )


def insert_failed_snapshot(
    repository: Repository, showing: CollectedShowing, error: Exception
) -> None:
    """Best-effort: the showing itself may be what failed to write."""
    try:
        repository.insert_snapshot(
            snapshot_from_result(showing, no_count_result(str(error), "failed"))
        )
    except Exception:
        return


def within_probe_window(
    showing: CollectedShowing,
    probe_until: date | None,
    probe_after: datetime | None = None,
) -> bool:
    if probe_after is not None and as_utc(showing.starts_at) < probe_after:
        return False
    if probe_until is None:
        return True
    return as_utc(showing.starts_at).astimezone(REGINA_TZ).date() <= probe_until


def run_status(checked: int, failed: int, probed: int = 0) -> str:
    if checked == 0:
        return "failed"
    if failed == 0:
        return "success"
    # Showings outside the probe window count as checked without ever being
    # probed, so "fewer failures than showings" alone would call a run where
    # every seat probe failed merely partial.
    if failed < checked and not (probed and failed >= probed):
        return "partial"
    return "failed"


def as_utc(value: datetime) -> datetime:
    """Convert to UTC, reading a time with no zone as Regina time."""
    if value.tzinfo is None:
        value = value.replace(tzinfo=REGINA_TZ)
    return value.astimezone(UTC)


def summary_to_json(summary: Any) -> str:
    return json.dumps(asdict(summary), indent=2)


def showings_to_json(showings: list[Any]) -> str:
    return json.dumps(
        [{**asdict(showing), "starts_at": showing.starts_at.isoformat()} for showing in showings],
        indent=2,
    )
