"""JSONL ledger: persistence of the event stream and session summaries."""

import dataclasses
from pathlib import Path

import pytest

from autos.events.bus import (
    AGENT_MESSAGE,
    SESSION_FINISHED,
    SESSION_STARTED,
    SURFACE_SECTION_EDITED,
    SURFACE_WOVEN,
    RuntimeEvent,
    event_to_json,
)
from autos.ledger.ledger import JsonlLedger, SessionSummary, read_events, summarize


def make_event(event_type: str, payload: dict[str, object] | None = None) -> RuntimeEvent:
    return RuntimeEvent(
        type=event_type,
        session_id="s-001",
        timestamp=1782859887.0,
        payload=payload or {},
    )


class TestJsonlLedger:
    def test_append_writes_one_json_line(self, tmp_path: Path) -> None:
        ledger = JsonlLedger(tmp_path / "ledger.jsonl")
        event = make_event(SESSION_STARTED)

        ledger.append(event)

        text = (tmp_path / "ledger.jsonl").read_text(encoding="utf-8")
        assert text == event_to_json(event) + "\n"

    def test_append_writes_utf8_payload(self, tmp_path: Path) -> None:
        ledger = JsonlLedger(tmp_path / "ledger.jsonl")

        ledger.append(make_event(AGENT_MESSAGE, payload={"text": "格伦科"}))

        assert "格伦科" in (tmp_path / "ledger.jsonl").read_text(encoding="utf-8")

    def test_read_events_round_trip_in_order(self, tmp_path: Path) -> None:
        ledger = JsonlLedger(tmp_path / "ledger.jsonl")
        stream = [
            make_event(SESSION_STARTED),
            make_event(SURFACE_WOVEN, payload={"section_count": 3}),
            make_event(SESSION_FINISHED),
        ]
        for event in stream:
            ledger.append(event)

        restored = read_events(tmp_path / "ledger.jsonl")

        assert restored == stream

    def test_read_events_empty_file(self, tmp_path: Path) -> None:
        (tmp_path / "ledger.jsonl").write_text("", encoding="utf-8")

        assert read_events(tmp_path / "ledger.jsonl") == []


class TestSummarize:
    def stream(self) -> list[RuntimeEvent]:
        return [
            make_event(SESSION_STARTED),
            make_event(SURFACE_WOVEN, payload={"section_count": 3}),
            make_event(SURFACE_SECTION_EDITED, payload={"section_id": "a"}),
            make_event(SURFACE_SECTION_EDITED, payload={"section_id": "b"}),
            make_event(AGENT_MESSAGE, payload={"text": "done"}),
            make_event(SESSION_FINISHED),
        ]

    def test_counts_by_type(self) -> None:
        summary = summarize(self.stream())

        assert summary.event_counts == {
            SESSION_STARTED: 1,
            SURFACE_WOVEN: 1,
            SURFACE_SECTION_EDITED: 2,
            AGENT_MESSAGE: 1,
            SESSION_FINISHED: 1,
        }

    def test_surface_counters(self) -> None:
        summary = summarize(self.stream())

        assert summary.sections_woven == 1
        assert summary.sections_edited == 2
        assert summary.finished is True
        assert summary.session_id == "s-001"

    def test_unfinished_session(self) -> None:
        summary = summarize(self.stream()[:-1])

        assert summary.finished is False

    def test_empty_stream_rejected(self) -> None:
        with pytest.raises(ValueError, match="empty"):
            summarize([])

    def test_summary_is_immutable(self) -> None:
        summary = summarize(self.stream())

        assert isinstance(summary, SessionSummary)
        with pytest.raises(dataclasses.FrozenInstanceError):
            summary.finished = True  # type: ignore[misc]
