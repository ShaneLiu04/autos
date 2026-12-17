"""SafeWorkspaceTools: every tool call is an observable RUNTIME event pair."""

from __future__ import annotations

import pytest

from autos.events.bus import (
    SESSION_FINISHED,
    SESSION_STARTED,
    TOOL_FINISHED,
    TOOL_STARTED,
    EventBus,
    RuntimeEvent,
    validate_order,
)
from autos.workspace.store import Workspace, WorkspaceError
from autos.workspace.tools import (
    TOOL_LIST_FILES,
    TOOL_READ_TEXT,
    SafeWorkspaceTools,
)


def make_session(tmp_path, clock=lambda: 1000.0):
    (tmp_path / "root").mkdir()
    (tmp_path / "root" / "note.md").write_text("笔记", encoding="utf-8")
    bus = EventBus()
    bus.emit(
        RuntimeEvent(
            type=SESSION_STARTED,
            session_id="s1",
            timestamp=1.0,
            payload={},
        )
    )
    tools = SafeWorkspaceTools(
        Workspace(tmp_path / "root"), "s1", bus, clock=clock
    )
    return bus, tools


def tool_events(bus):
    return [e for e in bus.events if e.type.startswith("RUNTIME.TOOL")]


def test_tool_names_are_stable_and_namespaced():
    assert TOOL_READ_TEXT == "autos_safe_workspace_read_text"
    assert TOOL_LIST_FILES == "autos_safe_workspace_list_files"


def test_read_text_emits_started_then_finished(tmp_path):
    bus, tools = make_session(tmp_path)
    content = tools.read_text("note.md")
    assert content == "笔记"
    events = tool_events(bus)
    assert [e.type for e in events] == [TOOL_STARTED, TOOL_FINISHED]
    assert events[0].payload["tool"] == TOOL_READ_TEXT
    assert events[0].payload["path"] == "note.md"
    assert events[1].payload["tool"] == TOOL_READ_TEXT
    assert events[1].payload["status"] == "completed"
    assert all(e.session_id == "s1" for e in events)
    assert all(e.timestamp == 1000.0 for e in events)


def test_failed_read_emits_finished_failed_and_raises(tmp_path):
    bus, tools = make_session(tmp_path)
    with pytest.raises(WorkspaceError):
        tools.read_text("ghost.md")
    events = tool_events(bus)
    assert [e.type for e in events] == [TOOL_STARTED, TOOL_FINISHED]
    assert events[1].payload["status"] == "failed"


def test_list_files_emits_event_pair(tmp_path):
    bus, tools = make_session(tmp_path)
    files = tools.list_files()
    assert [f.path for f in files] == ["note.md"]
    events = tool_events(bus)
    assert [e.type for e in events] == [TOOL_STARTED, TOOL_FINISHED]
    assert events[0].payload["tool"] == TOOL_LIST_FILES
    assert events[1].payload["status"] == "completed"


def test_tool_event_stream_passes_order_validation(tmp_path):
    bus, tools = make_session(tmp_path)
    tools.list_files()
    tools.read_text("note.md")
    bus.emit(
        RuntimeEvent(
            type=SESSION_FINISHED,
            session_id="s1",
            timestamp=2000.0,
            payload={},
        )
    )
    validate_order(bus.events)  # must not raise
