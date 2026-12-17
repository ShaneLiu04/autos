"""Render: a SurfaceSchema back to deterministic tp-marked markdown.

Known limitation: attribute values containing a double quote cannot round-trip
(weave rejects them); a programmatically built schema with quotes would render
an unparseable marker. M1 keeps markdown human-readable instead of escaping.
"""

from __future__ import annotations

from autos.surface.schema import SurfaceSchema

__all__ = ["render_markdown"]


def render_markdown(surface: SurfaceSchema) -> str:
    """Render a surface to its canonical markdown form."""
    parts = [f'<!-- tp:surface title="{surface.title}" -->', ""]
    for section in surface.sections:
        detail = section.provenance.detail
        marker = (
            f'<!-- tp:section id="{section.section_id}" kind="{section.kind}" '
            f'span="{section.span}" source="{section.provenance.source}"'
        )
        if detail:
            marker += f' detail="{detail}"'
        marker += " -->"
        parts.append(marker)
        parts.append(section.content)
        parts.append("<!-- tp:end -->")
        parts.append("")
    return "\n".join(parts)
