"""Style profile: writing style learned from local samples, honestly.

V2 evidence: the demo system learned a writing style from local samples
(日记 6 / 工作 8 / 博客 6), kept local template norms, listed
not-recommended items, and gave alignment suggestions. AutOS derives
all four deterministically from counts and line shapes — every number in
the profile traces back to sample content.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

BUCKETS = ("diary", "work", "blog")
CONCLUSION_MARKERS = ("结论", "总结", "TL;DR", "TLDR")
SHORT_FIRST_LINE = 30


@dataclass(frozen=True)
class StyleSample:
    """One local writing sample in a known bucket."""

    bucket: str
    text: str


@dataclass(frozen=True)
class StyleProfile:
    """What the system honestly knows about the user's writing style."""

    bucket_counts: dict[str, int]
    mean_chars: float
    conclusion_first: bool
    not_recommended: tuple[str, ...]
    suggestions: tuple[str, ...]


def _starts_conclusion_first(text: str) -> bool:
    first_line = text.strip().splitlines()[0] if text.strip() else ""
    if any(first_line.startswith(marker) for marker in CONCLUSION_MARKERS):
        return True
    return 0 < len(first_line) <= SHORT_FIRST_LINE and any(
        marker in first_line for marker in CONCLUSION_MARKERS
    )


def learn_style_profile(samples: Sequence[StyleSample]) -> StyleProfile:
    """Derive a deterministic style profile; invent nothing."""
    if not samples:
        raise ValueError("style profile requires at least one samples entry")
    for sample in samples:
        if not sample.text.strip():
            raise ValueError("style samples must have non-empty text")

    counts: dict[str, int] = {}
    for sample in samples:
        counts[sample.bucket] = counts.get(sample.bucket, 0) + 1

    mean_chars = sum(len(s.text) for s in samples) / len(samples)
    conclusion_ratio = (
        sum(1 for s in samples if _starts_conclusion_first(s.text)) / len(samples)
    )
    conclusion_first = conclusion_ratio > 0.5

    not_recommended = tuple(
        f"不推荐：{bucket} 风格无本地样本，无证据支撑"
        for bucket in BUCKETS
        if counts.get(bucket, 0) == 0
    )

    if conclusion_first:
        suggestions = ("对齐建议：先给结论，再展开细节",)
    else:
        suggestions = ("对齐建议：补充结论在前，细节随后",)

    return StyleProfile(
        bucket_counts=counts,
        mean_chars=mean_chars,
        conclusion_first=conclusion_first,
        not_recommended=not_recommended,
        suggestions=suggestions,
    )
