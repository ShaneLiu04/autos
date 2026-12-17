"""RUNTIME event bus tests: recording, JSON round-trip, order invariants."""

import json

import pytest

from autos.events.bus import (
    AGENT_MESSAGE,
    SESSION_FINISHED,
    SESSION_STARTED,
    SURFACE_WOVEN,
    TOOL_FINISHED,
    TOOL_STARTED,
    EventBus,
    EventOrderError,
    RuntimeEvent,
    event_from_json,
    event_to_json,
    validate_order,
)


def make_event(
    event_type: str, session_id: str = "s1", payload: dict[str, object] | None = None
) -> RuntimeEvent:
    return RuntimeEvent(
        type=event_type,
        session_id=session_id,
        timestamp=1782859887.0,
        payload=payload if payload is not None else {},
    )


class TestEventBus:
    def test_emit_records_event_in_order(self) -> None:
        bus = EventBus()
        first = make_event(SESSION_STARTED)
        second = make_event(AGENT_MESSAGE, payload={"text": "hi"})

        bus.emit(first)
        bus.emit(second)

        assert bus.events == (first, second)

    def test_events_snapshot_is_immutable(self) -> None:
        bus = EventBus()
        bus.emit(make_event(SESSION_STARTED))

        snapshot = bus.events

        assert isinstance(snapshot, tuple)

    def test_empty_bus_has_no_events(self) -> None:
        assert EventBus().events == ()


class TestEventJson:
    def test_round_trip_preserves_all_fields(self) -> None:
        event = make_event(
            AGENT_MESSAGE,
            payload={"text": "这张图片拍摄于格伦科", "lang": "zh"},
        )

        restored = event_from_json(event_to_json(event))

        assert restored == event

    def test_json_shape_is_stable(self) -> None:
        event = make_event(SURFACE_WOVEN, payload={"section_count": 4})

        data = json.loads(event_to_json(event))

        assert set(data) == {"type", "session_id", "timestamp", "payload"}
        assert data["type"] == SURFACE_WOVEN
        assert data["payload"] == {"section_count": 4}


class TestValidateOrder:
    def test_empty_stream_passes(self) -> None:
        validate_order([])

    def test_stream_must_start_with_session_started(self) -> None:
        with pytest.raises(EventOrderError, match=r"SESSION\.STARTED"):
            validate_order([make_event(AGENT_MESSAGE)])

    def test_typical_stream_passes(self) -> None:
        stream = [
            make_event(SESSION_STARTED),
            make_event(AGENT_MESSAGE, payload={"text": "weaving"}),
            make_event(SURFACE_WOVEN, payload={"section_count": 3}),
            make_event(SESSION_FINISHED),
        ]

        validate_order(stream)

    def test_no_events_after_session_finished(self) -> None:
        with pytest.raises(EventOrderError, match="finished"):
            validate_order([
                make_event(SESSION_STARTED),
                make_event(SESSION_FINISHED),
                make_event(AGENT_MESSAGE),
            ])

    def test_tool_finished_requires_matching_started(self) -> None:
        with pytest.raises(EventOrderError, match="tool"):
            validate_order([
                make_event(SESSION_STARTED),
                make_event(TOOL_FINISHED, payload={"tool": "read_text"}),
            ])

    def test_tool_name_must_match(self) -> None:
        with pytest.raises(EventOrderError, match="read_text"):
            validate_order([
                make_event(SESSION_STARTED),
                make_event(TOOL_STARTED, payload={"tool": "read_text"}),
                make_event(TOOL_FINISHED, payload={"tool": "write_text"}),
            ])

    def test_session_finish_rejects_unclosed_tools(self) -> None:
        with pytest.raises(EventOrderError, match="unclosed"):
            validate_order([
                make_event(SESSION_STARTED),
                make_event(TOOL_STARTED, payload={"tool": "read_text"}),
                make_event(SESSION_FINISHED),
            ])

    def test_nested_tools_must_close_in_order(self) -> None:
        validate_order([
            make_event(SESSION_STARTED),
            make_event(TOOL_STARTED, payload={"tool": "outer"}),
            make_event(TOOL_STARTED, payload={"tool": "inner"}),
            make_event(TOOL_FINISHED, payload={"tool": "inner"}),
            make_event(TOOL_FINISHED, payload={"tool": "outer"}),
            make_event(SESSION_FINISHED),
        ])

    def test_mixed_session_ids_rejected(self) -> None:
        with pytest.raises(EventOrderError, match="session"):
            validate_order([
                make_event(SESSION_STARTED, session_id="s1"),
                make_event(AGENT_MESSAGE, session_id="s2"),
            ])
