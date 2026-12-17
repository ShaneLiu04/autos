"""12-column grid: sections flow into rows, greedy fill, no orphan logic."""

from __future__ import annotations

from collections.abc import Sequence

from autos.surface.schema import GRID_COLUMNS, Section

__all__ = ["GRID_COLUMNS", "pack_rows"]


def pack_rows(sections: Sequence[Section]) -> list[list[Section]]:
    """Pack sections into rows of at most ``GRID_COLUMNS`` span units."""
    rows: list[list[Section]] = []
    current: list[Section] = []
    used = 0
    for section in sections:
        if current and used + section.span > GRID_COLUMNS:
            rows.append(current)
            current = []
            used = 0
        current.append(section)
        used += section.span
    if current:
        rows.append(current)
    return rows
