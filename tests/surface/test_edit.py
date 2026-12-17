"""SectionPatch + apply_patch + verify_isolation: the watershed contract."""

import pytest

from autos.surface.edit import SectionPatch, apply_patch, verify_isolation
from autos.surface.schema import Provenance, Section, SurfaceError, SurfaceSchema

PROV = Provenance(source="plan.md")


def make_section(section_id: str, kind: str, span: int, content: str) -> Section:
    return Section(
        section_id=section_id,
        kind=kind,
        span=span,
        content=content,
        provenance=PROV,
    )


def make_surface() -> SurfaceSchema:
    return SurfaceSchema(
        title="旅行计划",
        sections=(
            make_section("budget-chart", "chart", 6, "预算构成分析"),
            make_section("itinerary-table", "table", 6, "| 时间 | 安排 |\n|---|---|"),
            make_section("sidebar-insights", "insights", 12, "行程关键洞察"),
        ),
    )


class TestSectionPatch:
    def test_empty_patch_rejected(self) -> None:
        with pytest.raises(ValueError, match="at least"):
            SectionPatch()

    def test_content_patch(self) -> None:
        assert SectionPatch(content="新的预算").content == "新的预算"

    def test_span_patch(self) -> None:
        assert SectionPatch(span=12).span == 12


class TestApplyPatch:
    def test_content_patch_touches_only_target(self) -> None:
        surface = make_surface()

        updated = apply_patch(surface, "budget-chart", SectionPatch(content="修改成预算"))

        assert updated.get("budget-chart").content == "修改成预算"
        assert updated.get("budget-chart").span == 6
        for section_id in ("itinerary-table", "sidebar-insights"):
            assert updated.get(section_id) is surface.get(section_id)

    def test_span_patch_revalidates(self) -> None:
        surface = make_surface()

        with pytest.raises(SurfaceError, match="span"):
            apply_patch(surface, "budget-chart", SectionPatch(span=13))

        updated = apply_patch(surface, "budget-chart", SectionPatch(span=12))

        assert updated.get("budget-chart").span == 12

    def test_unknown_section_raises(self) -> None:
        with pytest.raises(SurfaceError, match="unknown"):
            apply_patch(make_surface(), "nope", SectionPatch(content="x"))

    def test_patch_keeps_provenance_and_kind(self) -> None:
        updated = apply_patch(make_surface(), "budget-chart", SectionPatch(content="新的预算"))

        target = updated.get("budget-chart")

        assert target.kind == "chart"
        assert target.provenance.source == "plan.md"


class TestVerifyIsolation:
    def test_legit_edit_passes(self) -> None:
        before = make_surface()
        after = apply_patch(before, "budget-chart", SectionPatch(content="新的预算"))

        assert verify_isolation(before, after, "budget-chart") is True

    def test_disturbed_neighbour_detected(self) -> None:
        before = make_surface()
        after = apply_patch(before, "budget-chart", SectionPatch(content="新的预算"))
        disturbed = after.replace(
            make_section("itinerary-table", "table", 6, "被意外修改的表格")
        )

        assert verify_isolation(before, disturbed, "budget-chart") is False

    def test_section_count_change_detected(self) -> None:
        before = make_surface()
        after = SurfaceSchema(title="旅行计划", sections=before.sections[:2])

        assert verify_isolation(before, after, "sidebar-insights") is False
