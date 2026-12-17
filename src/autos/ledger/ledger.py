"""JSONL persistence of the runtime event stream plus session summaries."""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from autos.events.bus import (
    SESSION_FINISHED,
    SURFACE_SECTION_EDITED,
    SURFACE_WOVEN,
    RuntimeEvent,
    event_from_json,
    event_to_json,
)

__all__ = ["JsonlLedger", "SessionSummary", "read_events", "summarize"]


class JsonlLedger:
    """Append-only JSONL ledger file: one event per line, UTF-8."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def append(self, event: RuntimeEvent) -> None:
        """Persist one event as a single JSON line."""
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(event_to_json(event) + "\n")


def read_events(path: Path) -> list[RuntimeEvent]:
    """Read back every event recorded in a ledger file, in order."""
    with path.open("r", encoding="utf-8") as handle:
        lines = [line for line in handle if line.strip()]
    return [event_from_json(line) for line in lines]


@dataclass(frozen=True)
class SessionSummary:
    """What one session did, in countable form."""

    session_id: str
    finished: bool
    event_counts: dict[str, int]
    sections_woven: int
    sections_edited: int


def summarize(events: Sequence[RuntimeEvent]) -> SessionSummary:
    """Derive the value proof of a session from its event stream."""
    if not events:
        raise ValueError("cannot summarize an empty event stream")
    counts = Counter(event.type for event in events)
    return SessionSummary(
        session_id=events[0].session_id,
        finished=events[-1].type == SESSION_FINISHED,
        event_counts=dict(counts),
        sections_woven=counts[SURFACE_WOVEN],
        sections_edited=counts[SURFACE_SECTION_EDITED],
    )
