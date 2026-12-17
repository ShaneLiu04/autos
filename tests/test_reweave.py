"""AutOSApp.reweave_section: instruction-driven section re-weaving.

The V3 demo act — "/section <id> <指令>" — as one atomic app operation:
the weaver answers (AGENT.MESSAGE), the patch applies, isolation is
verified, SURFACE.SECTION_EDITED lands. Failure anywhere → no state change.
"""

from __future__ import annotations

import pytest

from autos.agents.weaver import RuleWeaver, WeaverError
from autos.app import SessionStateError, AutOSApp
from autos.events.bus import (
    AGENT_MESSAGE,
    SESSION_STARTED,
    SURFACE_SECTION_EDITED,
    EventBus,
)
from autos.fusion.context import FusionContext, FusionSource, build_context
from autos.surface.edit import SurfaceIntegrityError
from autos.surface.schema import UnknownSectionError

DOC = (
    '<!-- tp:surface title="旅行" -->\n'
    '<!-- tp:section id="plan" kind="text" span="12" source="doc.md" -->\n'
    "原有行程\n"
    "<!-- tp:end -->\n"
)


def make_app(clock=lambda: 1.0) -> AutOSApp:
    app = AutOSApp("s1", EventBus(), clock=clock)
    app.open_source(DOC, source="doc.md")
    return app


def context() -> FusionContext:
    return build_context("旅行", [FusionSource(name="web/tips.md", content="贴士")])


def test_reweave_replaces_section_content():
    app = make_app()
    surface, content = app.reweave_section("plan", "content=新行程", context())
    assert content == "新行程"
    assert surface.get("plan").content == "新行程"
    assert app.surface is surface


def test_reweave_emits_agent_message_and_edited():
    app = make_app()
    app.reweave_section("plan", "prepend=预算提示", None)
    types = [e.type for e in app._bus.events]
    assert AGENT_MESSAGE in types
    assert SURFACE_SECTION_EDITED in types
    assert types.index(AGENT_MESSAGE) < types.index(SURFACE_SECTION_EDITED)
    edited = next(
        e for e in app._bus.events if e.type == SURFACE_SECTION_EDITED
    )
    assert edited.payload["isolation_ok"] is True


def test_reweave_keeps_kind_span_provenance():
    app = make_app()
    surface, _ = app.reweave_section("plan", "content=任意", None)
    section = surface.get("plan")
    assert section.kind == "text"
    assert section.span == 12
    assert section.provenance.source == "doc.md"


def test_reweave_unknown_section_raises_and_emits_nothing_new():
    app = make_app()
    before = len(app._bus.events)
    with pytest.raises(UnknownSectionError):
        app.reweave_section("ghost", "content=x", None)
    assert len(app._bus.events) == before


def test_reweave_bad_instruction_raises_without_state_change():
    app = make_app()
    with pytest.raises(WeaverError):
        app.reweave_section("plan", "explode=1", None)
    assert app.surface.get("plan").content == "原有行程"


def test_reweave_requires_open_surface():
    app = AutOSApp("s1", EventBus())
    with pytest.raises(SessionStateError, match="no surface open"):
        app.reweave_section("plan", "content=x", None)


def test_reweave_after_finish_rejected():
    app = make_app()
    app.finish()
    with pytest.raises(SessionStateError, match="finished"):
        app.reweave_section("plan", "content=x", None)


def test_reweave_surfaces_integrity_violation():
    class SabotageWeaver(RuleWeaver):
        def weave(self, section, instruction, ctx):
            return "ok"

    class SabotageApp(AutOSApp):
        def edit_section(self, section_id, patch):
            raise SurfaceIntegrityError("sabotaged")

    app = SabotageApp("s1", EventBus(), clock=lambda: 1.0)
    app.open_source(DOC, source="doc.md")
    with pytest.raises(SurfaceIntegrityError):
        app.reweave_section("plan", "content=ok", None)


def test_default_weaver_is_rule_weaver():
    app = AutOSApp("s1", EventBus())
    assert isinstance(app._weaver, RuleWeaver)


def test_session_started_emitted_once_across_reweave():
    app = make_app()
    app.reweave_section("plan", "content=1", None)
    app.reweave_section("plan", "content=2", None)
    started = [e for e in app._bus.events if e.type == SESSION_STARTED]
    assert len(started) == 1
