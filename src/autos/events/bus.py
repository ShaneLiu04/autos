"""RUNTIME event stream: recording, JSON serialization, order invariants.

Event types mirror the observable runtime vocabulary of the source system
(RUNTIME.SESSION/AGENT/TOOL.*), extended with first-class SURFACE.* lifecycle
events -- the surpass commitment: every act on a surface is an event.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import cast

SESSION_STARTED = "RUNTIME.SESSION.STARTED"
SESSION_FINISHED = "RUNTIME.SESSION.FINISHED"
AGENT_MESSAGE = "RUNTIME.AGENT.MESSAGE"
TOOL_STARTED = "RUNTIME.TOOL.STARTED"
TOOL_FINISHED = "RUNTIME.TOOL.FINISHED"
SURFACE_WOVEN = "RUNTIME.SURFACE.WOVEN"
SURFACE_SECTION_EDITED = "RUNTIME.SURFACE.SECTION_EDITED"
INTENT_ROUTED = "RUNTIME.INTENT.ROUTED"
LEGACY_HANDOFF = "RUNTIME.LEGACY.HANDOFF"


class EventOrderError(ValueError):
    """A runtime event stream violated lifecycle ordering."""


@dataclass(frozen=True)
class RuntimeEvent:
    """A single observable act: what happened, in which session, when."""

    type: str
    session_id: str
    timestamp: float
    payload: dict[str, object] = field(default_factory=dict)


def event_to_json(event: RuntimeEvent) -> str:
    """Serialize an event to a stable single JSON line."""
    return json.dumps(
        {
            "type": event.type,
            "session_id": event.session_id,
            "timestamp": event.timestamp,
            "payload": event.payload,
        },
        ensure_ascii=False,
        sort_keys=True,
    )


def event_from_json(text: str) -> RuntimeEvent:
    """Restore an event from its JSON line."""
    data = cast(dict[str, object], json.loads(text))
    return RuntimeEvent(
        type=str(data["type"]),
        session_id=str(data["session_id"]),
        timestamp=cast(float, data["timestamp"]),
        payload=cast(dict[str, object], data["payload"]),
    )


class EventBus:
    """In-memory recorder of the runtime event stream."""

    def __init__(self) -> None:
        self._events: list[RuntimeEvent] = []

    def emit(self, event: RuntimeEvent) -> None:
        """Record one event; order of emission is the order of history."""
        self._events.append(event)

    @property
    def events(self) -> tuple[RuntimeEvent, ...]:
        """Immutable snapshot of everything emitted so far."""
        return tuple(self._events)


def validate_order(events: Sequence[RuntimeEvent]) -> None:
    """Enforce the stream invariants.

    - first event opens the session; nothing precedes it
    - one session id per stream
    - TOOL.FINISHED closes the most recent open TOOL.STARTED (same tool name)
    - SESSION.FINISHED closes the session: no unclosed tools, no later events
    """
    if not events:
        return

    first = events[0]
    if first.type != SESSION_STARTED:
        raise EventOrderError(f"stream must start with {SESSION_STARTED}, got {first.type}")

    session_id = first.session_id
    open_tools: list[str] = []
    finished = False

    for index, event in enumerate(events):
        if event.session_id != session_id:
            raise EventOrderError(
                f"mixed session ids at event {index}: {event.session_id!r} != {session_id!r}"
            )
        if finished:
            raise EventOrderError(
                f"session already finished: event {event.type} at {index} after {SESSION_FINISHED}"
            )

        if event.type == TOOL_STARTED:
            open_tools.append(str(event.payload.get("tool", "")))
        elif event.type == TOOL_FINISHED:
            tool = str(event.payload.get("tool", ""))
            if not open_tools or open_tools[-1] != tool:
                raise EventOrderError(
                    f"tool finish without matching start: {tool!r} "
                    f"(open tools: {open_tools})"
                )
            open_tools.pop()
        elif event.type == SESSION_FINISHED:
            if open_tools:
                raise EventOrderError(f"unclosed tools at session finish: {open_tools}")
            finished = True
