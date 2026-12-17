"""Agent-facing workspace tools.

Mirrors the V4 demo evidence: tool calls such as
``mcp__matrix_safe_workspace_workspace_read_text`` showed up as
``RUNTIME.TOOL.STARTED`` / ``RUNTIME.TOOL.FINISHED`` events. AutOS keeps
that property: a tool call without its event pair is a bug, and a failed
call still emits ``TOOL.FINISHED`` with ``status="failed"``.
"""

from __future__ import annotations

import time
from collections.abc import Callable

from autos.events.bus import (
    TOOL_FINISHED,
    TOOL_STARTED,
    EventBus,
    RuntimeEvent,
)
from autos.workspace.store import Workspace, WorkspaceError

TOOL_READ_TEXT = "autos_safe_workspace_read_text"
TOOL_LIST_FILES = "autos_safe_workspace_list_files"


class SafeWorkspaceTools:
    """Deterministic, event-emitting window onto a :class:`Workspace`."""

    def __init__(
        self,
        workspace: Workspace,
        session_id: str,
        bus: EventBus,
        *,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._workspace = workspace
        self._session_id = session_id
        self._bus = bus
        self._clock = clock

    def _emit(self, type_: str, payload: dict[str, object]) -> None:
        self._bus.emit(
            RuntimeEvent(
                type=type_,
                session_id=self._session_id,
                timestamp=self._clock(),
                payload=payload,
            )
        )

    def read_text(self, path: str) -> str:
        """Read one UTF-8 text file; every attempt emits a STARTED/FINISHED pair."""
        self._emit(TOOL_STARTED, {"tool": TOOL_READ_TEXT, "path": path})
        try:
            content = self._workspace.read_text(path)
        except WorkspaceError:
            self._emit(
                TOOL_FINISHED,
                {"tool": TOOL_READ_TEXT, "status": "failed"},
            )
            raise
        self._emit(
            TOOL_FINISHED,
            {"tool": TOOL_READ_TEXT, "status": "completed"},
        )
        return content

    def list_files(self) -> tuple[object, ...]:
        """List workspace files; every attempt emits a STARTED/FINISHED pair."""
        self._emit(TOOL_STARTED, {"tool": TOOL_LIST_FILES})
        files = self._workspace.list_files()
        self._emit(
            TOOL_FINISHED,
            {"tool": TOOL_LIST_FILES, "status": "completed"},
        )
        return files
