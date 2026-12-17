"""Section/SurfaceSchema tests: validation, addressing, replace isolation."""

import dataclasses

import pytest

from autos.surface.schema import (
    Provenance,
    Section,
    SurfaceError,
    SurfaceSchema,
    UnknownSectionError,
)


def make_provenance(source: str = "plan.md") -> Provenance:
    return Provenance(source=source, detail="lines 1-20")


def make_section(
    section_id: str = "budget-chart",
    kind: str = "chart",
    span: int = 6,
    content: str = "| 预算 | 金额 |\n|---|---|\n| 住宿 | 800 |",
) -> Section:
    return Section(
        section_id=section_id,
        kind=kind,
        span=span,
        content=content,
        provenance=make_provenance(),
    )


class TestProvenance:
    def test_valid(self) -> None:
        assert make_provenance().source == "plan.md"

    def test_empty_source_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="source"):
            Provenance(source="  ")


class TestSection:
    def test_valid_construction(self) -> None:
        section = make_section()

        assert section.section_id == "budget-chart"
        assert section.span == 6

    def test_frozen(self) -> None:
        section = make_section()

        with pytest.raises(dataclasses.FrozenInstanceError):
            section.span = 12  # type: ignore[misc]

    def test_span_below_one_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="span"):
            make_section(span=0)

    def test_span_above_grid_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="span"):
            make_section(span=13)

    def test_empty_section_id_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="id"):
            make_section(section_id=" ")

    def test_empty_kind_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="kind"):
            make_section(kind="")

    def test_empty_content_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="content"):
            make_section(content="   \n")


class TestSurfaceSchema:
    def make_schema(self) -> SurfaceSchema:
        return SurfaceSchema(
            title="旅行计划",
            sections=(make_section("budget-chart"), make_section("itinerary-table", "table")),
        )

    def test_valid_construction(self) -> None:
        schema = self.make_schema()

        assert schema.title == "旅行计划"
        assert len(schema.sections) == 2

    def test_duplicate_section_ids_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="duplicate"):
            SurfaceSchema(
                title="t",
                sections=(make_section("same"), make_section("same", "table")),
            )

    def test_empty_sections_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="section"):
            SurfaceSchema(title="t", sections=())

    def test_get_returns_section_by_id(self) -> None:
        schema = self.make_schema()

        assert schema.get("budget-chart").kind == "chart"

    def test_get_unknown_raises(self) -> None:
        with pytest.raises(UnknownSectionError):
            self.make_schema().get("nope")

    def test_replace_only_touches_target(self) -> None:
        schema = self.make_schema()
        original_target = schema.get("budget-chart")
        replacement = make_section("budget-chart", content="新的预算内容")

        updated = schema.replace(replacement)

        assert updated is not schema
        assert updated.get("budget-chart") == replacement
        assert schema.get("budget-chart") == original_target
        assert updated.get("itinerary-table") is schema.get("itinerary-table")

    def test_replace_unknown_raises(self) -> None:
        with pytest.raises(UnknownSectionError):
            self.make_schema().replace(make_section("nope"))

    def test_frozen(self) -> None:
        with pytest.raises(dataclasses.FrozenInstanceError):
            self.make_schema().title = "x"  # type: ignore[misc]
