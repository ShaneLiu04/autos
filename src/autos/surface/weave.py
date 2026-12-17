"""Weave: parse tp-marked markdown into a SurfaceSchema.

The tp-marker format is the "old world escape hatch": every surface renders
back to plain markdown, and any plain markdown with tp markers weaves back
into the same surface. Quote characters in attribute values are rejected so
the round trip stays exact.
"""

from __future__ import annotations

import re

from autos.surface.schema import Provenance, Section, SurfaceError, SurfaceSchema

__all__ = ["WeaveError", "weave_markdown"]


class WeaveError(SurfaceError):
    """The source document is not a valid tp-marked surface."""


_SURFACE_MARKER = re.compile(r"^<!--\s*tp:surface\s+(.*?)\s*-->$")
_SECTION_MARKER = re.compile(r"^<!--\s*tp:section\s+(.*?)\s*-->$")
_END_MARKER = re.compile(r"^<!--\s*tp:end\s*-->$")
_ATTRIBUTE = re.compile(r'(\w+)="([^"]*)"')

_SURFACE_KNOWN = frozenset({"title"})
_SURFACE_REQUIRED = ("title",)
_SECTION_KNOWN = frozenset({"id", "kind", "span", "source", "detail"})
_SECTION_REQUIRED = ("id", "kind", "span", "source")


def _parse_attributes(raw: str, known: frozenset[str], required: tuple[str, ...]) -> dict[str, str]:
    attrs: dict[str, str] = {}
    last = 0
    for match in _ATTRIBUTE.finditer(raw):
        gap = raw[last : match.start()]
        if gap.strip():
            raise WeaveError(f"unexpected text in marker: {gap.strip()!r}")
        key = match.group(1)
        if key not in known:
            raise WeaveError(f"unknown attribute: {key}")
        if key in attrs:
            raise WeaveError(f"duplicate attribute: {key}")
        attrs[key] = match.group(2)
        last = match.end()
    leftover = raw[last:].strip()
    if leftover:
        if '"' in leftover:
            raise WeaveError(f"unterminated quote in marker: {leftover!r}")
        raise WeaveError(f"unexpected text in marker: {leftover!r}")
    missing = [key for key in required if not attrs.get(key, "").strip()]
    if missing:
        raise WeaveError(f"missing required attribute(s): {', '.join(missing)}")
    return attrs


def weave_markdown(text: str) -> SurfaceSchema:
    """Weave a tp-marked markdown document into a SurfaceSchema."""
    lines = text.splitlines()
    header_index = 0
    while header_index < len(lines) and not lines[header_index].strip():
        header_index += 1
    if header_index >= len(lines):
        raise WeaveError("empty document: tp:surface marker missing")

    header_match = _SURFACE_MARKER.match(lines[header_index].strip())
    if header_match is None:
        raise WeaveError("document must start with the tp:surface marker")
    title = _parse_attributes(header_match.group(1), _SURFACE_KNOWN, _SURFACE_REQUIRED)["title"]

    sections: list[Section] = []
    index = header_index + 1
    total = len(lines)
    while index < total:
        line = lines[index].strip()
        if not line:
            index += 1
            continue
        section_match = _SECTION_MARKER.match(line)
        if section_match is None:
            raise WeaveError(
                f"unexpected content where a tp:section marker was expected: {line[:40]!r}"
            )
        attrs = _parse_attributes(section_match.group(1), _SECTION_KNOWN, _SECTION_REQUIRED)
        span_text = attrs["span"].strip()
        try:
            span = int(span_text)
        except ValueError as error:
            raise WeaveError(f"span must be an integer: {span_text!r}") from error

        index += 1
        content_lines: list[str] = []
        closed = False
        while index < total:
            inner = lines[index]
            if _END_MARKER.match(inner.strip()):
                closed = True
                index += 1
                break
            content_lines.append(inner)
            index += 1
        if not closed:
            raise WeaveError(f"tp:end marker missing for section {attrs['id']!r}")
        while content_lines and not content_lines[0].strip():
            content_lines.pop(0)
        while content_lines and not content_lines[-1].strip():
            content_lines.pop()

        sections.append(
            Section(
                section_id=attrs["id"],
                kind=attrs["kind"],
                span=span,
                content="\n".join(content_lines),
                provenance=Provenance(source=attrs["source"], detail=attrs.get("detail", "")),
            )
        )

    return SurfaceSchema(title=title, sections=tuple(sections))
