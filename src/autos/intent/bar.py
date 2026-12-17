"""IntentBar: parse intent lines into commands.

M1 vocabulary is deterministic on purpose: /open, /render, and /section
addressing. Later milestones route free-form intents through the semantic
router; the slash commands remain as the always-works escape hatch.
"""

from __future__ import annotations

from dataclasses import dataclass

from autos.surface.edit import SectionPatch

__all__ = [
    "IntentBarError",
    "OpenCommand",
    "RenderCommand",
    "SectionCommand",
    "parse",
]


class IntentBarError(ValueError):
    """An intent line the bar cannot understand."""


@dataclass(frozen=True)
class OpenCommand:
    """Open a source document and weave it into a surface."""

    path: str


@dataclass(frozen=True)
class RenderCommand:
    """Render the current surface back to markdown."""


@dataclass(frozen=True)
class SectionCommand:
    """Re-weave one addressed section."""

    section_id: str
    patch: SectionPatch


Command = OpenCommand | RenderCommand | SectionCommand


def parse(line: str) -> Command:
    """Parse one intent line into a command."""
    stripped = line.strip()
    if not stripped.startswith("/"):
        raise IntentBarError(f"unknown intent (intents start with '/'): {stripped!r}")

    parts = stripped.split(maxsplit=1)
    command = parts[0]
    rest = parts[1].strip() if len(parts) > 1 else ""

    if command == "/open":
        if not rest:
            raise IntentBarError("/open requires a file path")
        return OpenCommand(path=rest)
    if command == "/render":
        return RenderCommand()
    if command == "/section":
        return _parse_section(rest)
    raise IntentBarError(f"unknown intent: {command!r}")


def _parse_section(rest: str) -> SectionCommand:
    if not rest:
        raise IntentBarError("/section requires a section id")
    pieces = rest.split(maxsplit=1)
    section_id = pieces[0]
    edit = pieces[1].strip() if len(pieces) > 1 else ""
    if not edit:
        raise IntentBarError("/section requires an edit: span=<n> or content=<text>")
    if edit.startswith("span="):
        raw = edit[len("span=") :]
        try:
            span = int(raw)
        except ValueError as error:
            raise IntentBarError(f"span must be an integer: {raw!r}") from error
        return SectionCommand(section_id=section_id, patch=SectionPatch(span=span))
    if edit.startswith("content="):
        content = edit[len("content=") :]
        if not content.strip():
            raise IntentBarError("content must not be empty")
        return SectionCommand(section_id=section_id, patch=SectionPatch(content=content))
    raise IntentBarError(f"unsupported section edit: {edit!r} (use span=<n> or content=<text>)")
