"""Local re-weaving: address one section, touch only that section.

The watershed contract of AutOS: an edit addressed to a section
disturbs nothing else -- not content, not order, not provenance.
"""

from __future__ import annotations

from dataclasses import dataclass

from autos.surface.schema import Section, SurfaceError, SurfaceSchema

__all__ = ["SectionPatch", "SurfaceIntegrityError", "apply_patch", "verify_isolation"]


class SurfaceIntegrityError(SurfaceError):
    """An edit disturbed sections it was not addressed to."""


@dataclass(frozen=True)
class SectionPatch:
    """What to change in one section: its content and/or its span."""

    content: str | None = None
    span: int | None = None

    def __post_init__(self) -> None:
        if self.content is None and self.span is None:
            raise ValueError("patch must set at least one of content or span")


def apply_patch(surface: SurfaceSchema, section_id: str, patch: SectionPatch) -> SurfaceSchema:
    """Return a new surface with ``patch`` applied to ``section_id`` only.

    The target section keeps its identity, kind, and provenance; every other
    section is carried over untouched, by object identity.
    """
    target = surface.get(section_id)
    replacement = Section(
        section_id=target.section_id,
        kind=target.kind,
        span=target.span if patch.span is None else patch.span,
        content=target.content if patch.content is None else patch.content,
        provenance=target.provenance,
    )
    return surface.replace(replacement)


def verify_isolation(
    before: SurfaceSchema, after: SurfaceSchema, section_id: str
) -> bool:
    """Check the watershed invariant: only ``section_id`` may differ.

    All other sections must be equal, in value and in order; the target
    itself must still be present -- an edit changes it, never removes it.
    """
    kept_before = [s for s in before.sections if s.section_id != section_id]
    kept_after = [s for s in after.sections if s.section_id != section_id]
    if kept_before != kept_after:
        return False
    return any(s.section_id == section_id for s in after.sections)
