"""12-column grid row packing tests."""

from autos.surface.grid import GRID_COLUMNS, pack_rows
from autos.surface.schema import Provenance, Section

PROV = Provenance(source="doc.md")


def make_sections(spans: list[int]) -> list[Section]:
    return [
        Section(
            section_id=f"s{index}",
            kind="text",
            span=span,
            content="内容",
            provenance=PROV,
        )
        for index, span in enumerate(spans, start=1)
    ]


class TestPackRows:
    def test_grid_has_twelve_columns(self) -> None:
        assert GRID_COLUMNS == 12

    def test_sections_fill_rows_greedily(self) -> None:
        rows = pack_rows(make_sections([6, 6, 12]))

        assert [[s.section_id for s in row] for row in rows] == [["s1", "s2"], ["s3"]]

    def test_overflow_breaks_row(self) -> None:
        rows = pack_rows(make_sections([6, 6, 6]))

        assert [len(row) for row in rows] == [2, 1]

    def test_full_width_section_alone(self) -> None:
        rows = pack_rows(make_sections([12]))

        assert len(rows) == 1 and len(rows[0]) == 1

    def test_three_small_sections_share_row(self) -> None:
        rows = pack_rows(make_sections([4, 4, 4]))

        assert len(rows) == 1 and len(rows[0]) == 3

    def test_empty_input_gives_no_rows(self) -> None:
        assert pack_rows([]) == []
