"""AutOSApp orchestration: open → edit → finish with events and ledger."""

from pathlib import Path

import pytest

from autos.app import SessionStateError, AutOSApp
from autos.events.bus import (
    SESSION_FINISHED,
    SESSION_STARTED,
    SURFACE_SECTION_EDITED,
    SURFACE_WOVEN,
    EventBus,
    validate_order,
)
from autos.ledger.ledger import JsonlLedger, read_events
from autos.surface.edit import SectionPatch, SurfaceIntegrityError
from autos.surface.schema import UnknownSectionError
from autos.surface.weave import weave_markdown

DOC = """<!-- tp:surface title="旅行计划" -->

<!-- tp:section id="budget-chart" kind="chart" span="6" source="plan.md" -->
预算构成分析
<!-- tp:end -->

<!-- tp:section id="insights" kind="insights" span="6" source="plan.md" -->
行程关键洞察
<!-- tp:end -->
"""


def make_app(tmp_path: Path | None = None) -> tuple[AutOSApp, EventBus]:
    bus = EventBus()
    ledger = JsonlLedger(tmp_path / "ledger.jsonl") if tmp_path else None
    app = AutOSApp("s-001", bus, ledger, clock=lambda: 1782859887.0)
    return app, bus


class TestOpenSource:
    def test_open_emits_session_started_and_surface_woven(self, tmp_path: Path) -> None:
        app, bus = make_app(tmp_path)

        surface = app.open_source(DOC, "plans/travel.md")

        assert [e.type for e in bus.events] == [SESSION_STARTED, SURFACE_WOVEN]
        assert surface.title == "旅行计划"
        woven = bus.events[1]
        assert woven.payload == {"section_count": 2, "source": "plans/travel.md"}

    def test_open_persists_events_to_ledger(self, tmp_path: Path) -> None:
        app, _ = make_app(tmp_path)

        app.open_source(DOC, "plans/travel.md")

        recorded = read_events(tmp_path / "ledger.jsonl")
        assert [e.type for e in recorded] == [SESSION_STARTED, SURFACE_WOVEN]

    def test_second_open_does_not_restart_session(self, tmp_path: Path) -> None:
        app, bus = make_app(tmp_path)

        app.open_source(DOC, "a.md")
        app.open_source(DOC, "b.md")

        assert [e.type for e in bus.events] == [SESSION_STARTED, SURFACE_WOVEN, SURFACE_WOVEN]

    def test_clock_is_injected(self, tmp_path: Path) -> None:
        app, bus = make_app(tmp_path)

        app.open_source(DOC, "a.md")

        assert all(e.timestamp == 1782859887.0 for e in bus.events)


class TestEditSection:
    def test_edit_emits_isolated_section_event(self, tmp_path: Path) -> None:
        app, bus = make_app(tmp_path)
        surface = app.open_source(DOC, "a.md")

        updated = app.edit_section("budget-chart", SectionPatch(content="修改成预算"))

        assert updated.get("budget-chart").content == "修改成预算"
        assert updated.get("insights") is surface.get("insights")
        edited = bus.events[-1]
        assert edited.type == SURFACE_SECTION_EDITED
        assert edited.payload["section_id"] == "budget-chart"
        assert edited.payload["isolation_ok"] is True
        assert edited.payload["untouched"] == 1

    def test_edit_before_open_rejected(self, tmp_path: Path) -> None:
        app, _ = make_app(tmp_path)

        with pytest.raises(SessionStateError, match="open"):
            app.edit_section("budget-chart", SectionPatch(content="x"))

    def test_edit_unknown_section_propagates_without_event(self, tmp_path: Path) -> None:
        app, bus = make_app(tmp_path)
        app.open_source(DOC, "a.md")
        before_count = len(bus.events)

        with pytest.raises(UnknownSectionError):
            app.edit_section("nope", SectionPatch(content="x"))

        assert len(bus.events) == before_count

    def test_broken_isolation_raises_integrity_error(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        app, bus = make_app(tmp_path)
        surface = app.open_source(DOC, "a.md")

        from autos.surface.schema import Provenance, Section

        def broken_apply(current: object, section_id: str, patch: SectionPatch) -> object:
            victim = current.get("insights")
            return current.replace(
                Section(
                    section_id="insights",
                    kind=victim.kind,
                    span=victim.span,
                    content="被扰动的内容",
                    provenance=Provenance(source="plan.md"),
                )
            )

        monkeypatch.setattr("autos.app.apply_patch", broken_apply)

        with pytest.raises(SurfaceIntegrityError):
            app.edit_section("budget-chart", SectionPatch(content="x"))

        assert all(
            e.type != SURFACE_SECTION_EDITED for e in bus.events
        )
        assert app is not None and surface is not None


class TestRender:
    def test_render_round_trips_current_surface(self, tmp_path: Path) -> None:
        app, _ = make_app(tmp_path)
        surface = app.open_source(DOC, "a.md")

        assert weave_markdown(app.render()) == surface

    def test_render_before_open_rejected(self, tmp_path: Path) -> None:
        app, _ = make_app(tmp_path)

        with pytest.raises(SessionStateError, match="open"):
            app.render()


class TestFinish:
    def test_finish_closes_session_and_summarizes(self, tmp_path: Path) -> None:
        app, bus = make_app(tmp_path)
        app.open_source(DOC, "a.md")
        app.edit_section("budget-chart", SectionPatch(content="修改成预算"))

        summary = app.finish()

        assert bus.events[-1].type == SESSION_FINISHED
        assert summary.finished is True
        assert summary.sections_woven == 1
        assert summary.sections_edited == 1
        validate_order(bus.events)

    def test_ops_after_finish_rejected(self, tmp_path: Path) -> None:
        app, _ = make_app(tmp_path)
        app.open_source(DOC, "a.md")
        app.finish()

        with pytest.raises(SessionStateError, match="finished"):
            app.open_source(DOC, "a.md")

    def test_double_finish_rejected(self, tmp_path: Path) -> None:
        app, _ = make_app(tmp_path)
        app.finish()

        with pytest.raises(SessionStateError, match="finished"):
            app.finish()
