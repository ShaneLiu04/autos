"""Agent-side weaving: the SectionWeaver port and its deterministic seed.

The V3 demo's core act — "/section <id> <自由指令>" — is modeled as a
Protocol so the deterministic RuleWeaver (M2) and a future LLM weaver are
interchangeable. The grammar is deliberately tiny and total: every accepted
instruction maps to one unambiguous text transform.
"""

from __future__ import annotations

from typing import Protocol

from autos.fusion.context import FusionContext
from autos.surface.schema import Section


class WeaverError(ValueError):
    """Raised when an instruction cannot be honored."""


class SectionWeaver(Protocol):
    """Anything that can turn (section, instruction, context) into content."""

    def weave(
        self,
        section: Section,
        instruction: str,
        context: FusionContext | None,
    ) -> str: ...


class RuleWeaver:
    """Deterministic instruction grammar: content= / prepend= / append=."""

    def weave(
        self,
        section: Section,
        instruction: str,
        context: FusionContext | None,
    ) -> str:
        text = instruction.strip()
        if not text:
            raise WeaverError("instruction must be non-empty")
        for prefix in ("content=", "prepend=", "append="):
            if text.startswith(prefix):
                payload = text[len(prefix) :].strip()
                if not payload:
                    raise WeaverError(
                        f"instruction {prefix}<text> must not be empty"
                    )
                if prefix == "content=":
                    return payload
                if prefix == "prepend=":
                    return f"{payload}\n{section.content}"
                return f"{section.content}\n{payload}"
        raise WeaverError(
            "instruction must start with content= / prepend= / append="
        )
