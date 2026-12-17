"""AutOSApp: the M1 orchestration loop.

open → edit → finish. Every act emits a RUNTIME event; every event lands in
the optional ledger; the session closes with a provable summary.
"""

from __future__ import annotations

import time
from collections.abc import Callable

from autos.agents.weaver import RuleWeaver, SectionWeaver
from autos.events.bus import (
    AGENT_MESSAGE,
    INTENT_ROUTED,
    LEGACY_HANDOFF,
    SESSION_FINISHED,
    SESSION_STARTED,
    SURFACE_SECTION_EDITED,
    SURFACE_WOVEN,
    EventBus,
    RuntimeEvent,
)
from autos.fusion.context import FusionContext
from autos.intent.bar import RenderCommand, SectionCommand
from autos.intent.router import (
    LegacyAppCommand,
    RouteDecision,
    SemanticRouter,
)
from autos.ledger.ledger import JsonlLedger, SessionSummary, summarize
from autos.surface.edit import (
    SectionPatch,
    SurfaceIntegrityError,
    apply_patch,
    verify_isolation,
)
from autos.surface.render import render_markdown
from autos.surface.schema import SurfaceSchema
from autos.surface.weave import weave_markdown

__all__ = ["SessionStateError", "AutOSApp"]


class SessionStateError(Exception):
    """An operation attempted outside the session lifecycle."""


class AutOSApp:
    """One session of weaving: holds the current surface and its history."""

    def __init__(
        self,
        session_id: str,
        bus: EventBus,
        ledger: JsonlLedger | None = None,
        *,
        clock: Callable[[], float] = time.time,
        weaver: SectionWeaver | None = None,
    ) -> None:
        self._session_id = session_id
        self._bus = bus
        self._ledger = ledger
        self._clock = clock
        self._weaver = weaver if weaver is not None else RuleWeaver()
        self._router = SemanticRouter()
        self._started = False
        self._finished = False
        self._surface: SurfaceSchema | None = None

    @property
    def surface(self) -> SurfaceSchema | None:
        """The currently open surface, if any."""
        return self._surface

    def open_source(self, text: str, source: str) -> SurfaceSchema:
        """Weave a source document into a new dynamic surface."""
        self._ensure_alive()
        surface = weave_markdown(text)
        self._surface = surface
        self._emit(
            SURFACE_WOVEN,
            {"section_count": len(surface.sections), "source": source},
        )
        return surface

    def edit_section(self, section_id: str, patch: SectionPatch) -> SurfaceSchema:
        """Re-weave one addressed section; nothing else may move."""
        self._ensure_alive()
        if self._surface is None:
            raise SessionStateError("no surface open: call open_source first")
        before = self._surface
        after = apply_patch(before, section_id, patch)
        if not verify_isolation(before, after, section_id):
            raise SurfaceIntegrityError(
                f"edit on {section_id!r} disturbed other sections; rejected"
            )
        self._surface = after
        self._emit(
            SURFACE_SECTION_EDITED,
            {
                "section_id": section_id,
                "isolation_ok": True,
                "untouched": len(after.sections) - 1,
            },
        )
        return after

    def reweave_section(
        self,
        section_id: str,
        instruction: str,
        context: FusionContext | None = None,
    ) -> tuple[SurfaceSchema, str]:
        """Re-weave one section from a free instruction via the weaver port.

        Atomic: weaver error or isolation failure leaves the surface and the
        event stream untouched.
        """
        self._ensure_alive()
        if self._surface is None:
            raise SessionStateError("no surface open: call open_source first")
        section = self._surface.get(section_id)
        new_content = self._weaver.weave(section, instruction, context)
        self._emit(
            AGENT_MESSAGE,
            {"text": f"rewove {section_id}", "instruction": instruction},
        )
        surface = self.edit_section(section_id, SectionPatch(content=new_content))
        return surface, new_content

    def render(self) -> str:
        """Render the current surface back to its markdown form."""
        self._ensure_alive()
        if self._surface is None:
            raise SessionStateError("no surface open: call open_source first")
        return render_markdown(self._surface)

    def handle_intent(self, line: str) -> RouteDecision:
        """Route one intent line; execute what is deterministic, honestly.

        L1 executes (/render, /section); legacy apps get an explicit
        LEGACY.HANDOFF; L2/L3 decisions and /open are returned unexecuted —
        semantic execution arrives with the LLM weaver, never faked.
        """
        self._ensure_alive()
        decision = self._router.route(line)
        self._emit(
            INTENT_ROUTED,
            {"tier": decision.tier.value, "reason": decision.reason},
        )
        command = decision.command
        if isinstance(command, LegacyAppCommand):
            self._emit(LEGACY_HANDOFF, {"app": command.app})
        elif isinstance(command, RenderCommand):
            self.render()
        elif isinstance(command, SectionCommand):
            self.edit_section(command.section_id, command.patch)
        return decision

    def finish(self) -> SessionSummary:
        """Close the session and return its value summary."""
        self._ensure_alive()
        self._emit(SESSION_FINISHED)
        self._finished = True
        return summarize(self._bus.events)

    def _ensure_alive(self) -> None:
        if self._finished:
            raise SessionStateError("session already finished")
        if not self._started:
            self._emit(SESSION_STARTED)
            self._started = True

    def _emit(self, event_type: str, payload: dict[str, object] | None = None) -> None:
        event = RuntimeEvent(
            type=event_type,
            session_id=self._session_id,
            timestamp=self._clock(),
            payload=payload if payload is not None else {},
        )
        self._bus.emit(event)
        if self._ledger is not None:
            self._ledger.append(event)
