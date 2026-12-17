"""AutOSApp.handle_intent: routing wired into the session event stream."""

from __future__ import annotations

import pytest

from autos.app import SessionStateError, AutOSApp
from autos.events.bus import (
    INTENT_ROUTED,
    LEGACY_HANDOFF,
    SESSION_STARTED,
    SURFACE_SECTION_EDITED,
    EventBus,
)
from autos.intent.bar import OpenCommand
from autos.intent.router import FreeIntent, LegacyAppCommand, RoutingError, RoutingTier

DOC = (
    '<!-- tp:surface title="旅行" -->\n'
    '<!-- tp:section id="plan" kind="text" span="12" source="doc.md" -->\n'
    "原有行程\n"
    "<!-- tp:end -->\n"
)


def make_app() -> AutOSApp:
    app = AutOSApp("s1", EventBus(), clock=lambda: 1.0)
    app.open_source(DOC, source="doc.md")
    return app


def test_render_intent_executes_and_emits_routed():
    app = make_app()
    decision = app.handle_intent("/render")
    assert decision.tier is RoutingTier.RULE
    routed = [e for e in app._bus.events if e.type == INTENT_ROUTED]
    assert len(routed) == 1
    assert routed[0].payload["tier"] == "L1-rule"


def test_section_intent_executes_edit():
    app = make_app()
    decision = app.handle_intent("/section plan content=新行程")
    assert decision.tier is RoutingTier.RULE
    assert app.surface.get("plan").content == "新行程"
    types = [e.type for e in app._bus.events]
    assert SURFACE_SECTION_EDITED in types


def test_legacy_intent_emits_handoff():
    app = make_app()
    decision = app.handle_intent("打开浏览器")
    assert decision.command == LegacyAppCommand(app="浏览器")
    handoff = [e for e in app._bus.events if e.type == LEGACY_HANDOFF]
    assert len(handoff) == 1
    assert handoff[0].payload["app"] == "浏览器"


def test_free_intent_routes_but_does_not_fake_execution():
    app = make_app()
    before = app.surface
    decision = app.handle_intent("查找昨天看过的资料")
    assert decision.tier is RoutingTier.LIGHT
    assert isinstance(decision.command, FreeIntent)
    assert app.surface is before  # no fake execution


def test_open_intent_returns_command_without_crashing():
    app = make_app()
    decision = app.handle_intent("/open other.md")
    assert isinstance(decision.command, OpenCommand)
    assert decision.command.path == "other.md"


def test_blank_intent_rejected_without_events():
    app = make_app()
    before = len(app._bus.events)
    with pytest.raises(RoutingError):
        app.handle_intent("   ")
    assert len(app._bus.events) == before


def test_handle_intent_requires_alive_session():
    app = make_app()
    app.finish()
    with pytest.raises(SessionStateError, match="finished"):
        app.handle_intent("/render")


def test_routed_events_keep_session_consistent():
    app = make_app()
    app.handle_intent("打开浏览器")
    app.handle_intent("查找资料")
    app.finish()
    from autos.events.bus import validate_order

    validate_order(app._bus.events)  # must not raise
    started = [e for e in app._bus.events if e.type == SESSION_STARTED]
    assert len(started) == 1
