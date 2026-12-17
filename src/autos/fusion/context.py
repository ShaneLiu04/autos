"""Multi-source fusion: the Content Runtime's context assembly half.

The reproduced idea page demo ("把本地报税文件和网上信息融合") shows the
user-visible promise. AutOS implements its deterministic foundation:
sources keep provenance, assembly is ordered, and summaries are honest
clips — no invented content.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field


class FusionError(ValueError):
    """Raised for invalid fusion inputs."""


@dataclass(frozen=True)
class FusionSource:
    """One named content source flowing into a fusion."""

    name: str
    content: str


@dataclass(frozen=True)
class FusionContext:
    """A unified, provenance-preserving assembly of sources for one topic."""

    topic: str
    sources: tuple[FusionSource, ...]
    unified: str
    char_counts: Mapping[str, int] = field(default_factory=dict)


def build_context(topic: str, sources: Sequence[FusionSource]) -> FusionContext:
    """Assemble *sources* under *topic* into one deterministic unified context."""
    if not topic.strip():
        raise FusionError("fusion topic must be a non-empty string")
    if not sources:
        raise FusionError("fusion sources must not be empty")
    names = [source.name for source in sources]
    for source in sources:
        if not source.name.strip():
            raise FusionError("fusion source name must be non-empty")
        if not source.content:
            raise FusionError(f"fusion source {source.name!r} has empty content")
    if len(set(names)) != len(names):
        raise FusionError("duplicate fusion source names are not addressable")

    blocks = [f"# {topic}"]
    counts: dict[str, int] = {}
    for source in sources:
        counts[source.name] = len(source.content)
        blocks.append(f"## 来源：{source.name}\n\n{source.content}")
    return FusionContext(
        topic=topic,
        sources=tuple(sources),
        unified="\n\n".join(blocks),
        char_counts=counts,
    )


def summarize(content: str, *, max_chars: int) -> str:
    """Deterministically clip *content* to at most *max_chars* characters.

    Prefers cutting at the last newline inside the window so summaries stay
    line-aligned; falls back to a hard clip. Never invents content.
    """
    if max_chars <= 0:
        raise FusionError("max_chars must be positive")
    if len(content) <= max_chars:
        return content
    window = content[:max_chars]
    boundary = window.rfind("\n")
    if boundary > 0:
        return window[:boundary]
    return window
