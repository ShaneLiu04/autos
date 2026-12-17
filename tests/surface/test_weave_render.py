"""Weave (markdown -> SurfaceSchema) and render (SurfaceSchema -> markdown) tests."""

import pytest

from autos.surface.render import render_markdown
from autos.surface.schema import SurfaceError
from autos.surface.weave import WeaveError, weave_markdown

DOC = """<!-- tp:surface title="旅行计划" -->

<!-- tp:section id="budget-chart" kind="chart" span="6" source="plan.md" detail="lines 1-20" -->
| 预算 | 金额 |
|---|---|
| 住宿 | 800 |
<!-- tp:end -->

<!-- tp:section id="insights" kind="insights" span="6" source="plan.md" -->
行程关键洞察：携带登山杖。
<!-- tp:end -->
"""


class TestWeave:
    def test_standard_document(self) -> None:
        schema = weave_markdown(DOC)

        assert schema.title == "旅行计划"
        assert [s.section_id for s in schema.sections] == ["budget-chart", "insights"]
        budget = schema.get("budget-chart")
        assert budget.kind == "chart"
        assert budget.span == 6
        assert budget.provenance.source == "plan.md"
        assert budget.provenance.detail == "lines 1-20"
        assert "| 住宿 | 800 |" in budget.content

    def test_missing_surface_header_rejected(self) -> None:
        with pytest.raises(WeaveError, match="surface"):
            weave_markdown(
                '<!-- tp:section id="a" kind="text" span="6" source="s" -->\n'
                "x\n"
                "<!-- tp:end -->"
            )

    def test_missing_end_marker_rejected(self) -> None:
        with pytest.raises(WeaveError, match="end"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" kind="text" span="6" source="s" -->\n内容\n'
            )

    def test_unknown_attribute_rejected(self) -> None:
        with pytest.raises(WeaveError, match="unknown"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" kind="text" span="6" source="s" bogus="x" -->\n内容\n'
                "<!-- tp:end -->\n"
            )

    def test_missing_required_attribute_rejected(self) -> None:
        with pytest.raises(WeaveError, match="kind"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" span="6" source="s" -->\n内容\n'
                "<!-- tp:end -->\n"
            )

    def test_span_must_be_integer(self) -> None:
        with pytest.raises(WeaveError, match="span"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" kind="text" span="wide" source="s" -->\n内容\n'
                "<!-- tp:end -->\n"
            )

    def test_duplicate_id_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="duplicate"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" kind="text" span="6" source="s" -->\n'
                "内容1\n"
                "<!-- tp:end -->\n"
                '<!-- tp:section id="a" kind="text" span="6" source="s" -->\n'
                "内容2\n"
                "<!-- tp:end -->\n"
            )

    def test_empty_content_rejected(self) -> None:
        with pytest.raises(SurfaceError, match="content"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" kind="text" span="6" source="s" -->\n\n'
                "<!-- tp:end -->\n"
            )

    def test_stray_text_between_sections_rejected(self) -> None:
        with pytest.raises(WeaveError, match="unexpected"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                "散落的文字\n"
            )

    def test_quote_in_attribute_rejected(self) -> None:
        with pytest.raises(WeaveError, match="quote"):
            weave_markdown(
                '<!-- tp:surface title="t" -->\n'
                '<!-- tp:section id="a" kind="text" span="6" source="s" x=" -->\n'
                "内容\n"
                "<!-- tp:end -->\n"
            )

    def test_detail_is_optional(self) -> None:
        schema = weave_markdown(DOC)

        assert schema.get("insights").provenance.detail == ""


class TestRender:
    def test_deterministic_output(self) -> None:
        schema = weave_markdown(DOC)

        assert render_markdown(schema) == render_markdown(schema)

    def test_round_trip_preserves_everything(self) -> None:
        schema = weave_markdown(DOC)

        assert weave_markdown(render_markdown(schema)) == schema

    def test_round_trip_of_freshly_built_schema(self) -> None:
        from autos.surface.schema import Provenance, Section

        schema = weave_markdown(DOC).replace(
            Section(
                section_id="insights",
                kind="insights",
                span=12,
                content="新的洞察内容\n\n第二段",
                provenance=Provenance(source="local://memory", detail="generated"),
            )
        )

        assert weave_markdown(render_markdown(schema)) == schema

    def test_output_uses_tp_markers(self) -> None:
        text = render_markdown(weave_markdown(DOC))

        assert "<!-- tp:surface" in text
        assert "<!-- tp:section" in text
        assert "<!-- tp:end -->" in text
