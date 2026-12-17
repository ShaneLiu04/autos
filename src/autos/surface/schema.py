"""Surface schema: addressable sections, provenance, and the surface contract.

Invariants (the M1 "watershed" contract):
- every section carries provenance -- explainable surfaces are non-negotiable
- section ids are stable and unique -- they are the addressing unit for edits
- spans live on a 12-column grid -- layout is data, not decoration
"""

from __future__ import annotations

from dataclasses import dataclass

GRID_COLUMNS = 12


class SurfaceError(Exception):
    """Base error for the surface domain."""


class UnknownSectionError(SurfaceError):
    """A section id that no surface carries."""


@dataclass(frozen=True)
class Provenance:
    """Where a section's content came from and how it was produced."""

    source: str
    detail: str = ""

    def __post_init__(self) -> None:
        if not self.source.strip():
            raise SurfaceError("provenance source must be non-empty")


@dataclass(frozen=True)
class Section:
    """One addressable block of a dynamic surface."""

    section_id: str
    kind: str
    span: int
    content: str
    provenance: Provenance

    def __post_init__(self) -> None:
        if not self.section_id.strip():
            raise SurfaceError(f"section id must be non-empty: {self.section_id!r}")
        if not self.kind.strip():
            raise SurfaceError(f"section kind must be non-empty: {self.kind!r}")
        if not 1 <= self.span <= GRID_COLUMNS:
            raise SurfaceError(f"section span must be between 1 and {GRID_COLUMNS}: {self.span}")
        if not self.content.strip():
            raise SurfaceError(f"section content must not be empty: {self.section_id!r}")


@dataclass(frozen=True)
class SurfaceSchema:
    """A whole dynamic surface: a title plus an ordered tuple of sections."""

    title: str
    sections: tuple[Section, ...]

    def __post_init__(self) -> None:
        if not self.title.strip():
            raise SurfaceError(f"surface title must be non-empty: {self.title!r}")
        if not self.sections:
            raise SurfaceError("surface requires at least one section")
        seen: set[str] = set()
        for section in self.sections:
            if section.section_id in seen:
                raise SurfaceError(f"duplicate section id: {section.section_id!r}")
            seen.add(section.section_id)

    def get(self, section_id: str) -> Section:
        """Return the section addressed by ``section_id``."""
        for section in self.sections:
            if section.section_id == section_id:
                return section
        raise UnknownSectionError(f"unknown section id: {section_id!r}")

    def replace(self, section: Section) -> SurfaceSchema:
        """Return a new surface with only ``section`` swapped in.

        The untouched sections are carried over by identity -- the isolation
        guarantee starts here.
        """
        known = {existing.section_id for existing in self.sections}
        if section.section_id not in known:
            raise UnknownSectionError(f"unknown section id: {section.section_id!r}")
        updated = tuple(
            section if existing.section_id == section.section_id else existing
            for existing in self.sections
        )
        return SurfaceSchema(title=self.title, sections=updated)
