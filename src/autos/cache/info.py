"""Information cache: content understandings keyed by model version.

The AutOS design names model-upgrade cache invalidation as a system
problem. AutOS's answer is structural: an understanding belongs to the
model that produced it, and upgrading the model makes old understandings
invisible by construction — no staleness can leak through.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ContentUnderstanding:
    """What one model version understood about one source."""

    source: str
    summary: str
    char_count: int
    model_version: str


class InfoCache:
    """Per-model-version store of content understandings with hit stats."""

    def __init__(self, *, model_version: str) -> None:
        if not model_version.strip():
            raise ValueError("model_version must be non-empty")
        self._model_version = model_version
        self._entries: dict[str, ContentUnderstanding] = {}
        self._hits = 0
        self._misses = 0

    @property
    def model_version(self) -> str:
        return self._model_version

    @property
    def stats(self) -> dict[str, int]:
        return {"hits": self._hits, "misses": self._misses}

    def get(self, source: str) -> ContentUnderstanding | None:
        entry = self._entries.get(source)
        if entry is None or entry.model_version != self._model_version:
            self._misses += 1
            return None
        self._hits += 1
        return entry

    def put(self, understanding: ContentUnderstanding) -> None:
        if not understanding.source.strip():
            raise ValueError("understanding source must be non-empty")
        if not understanding.summary.strip():
            raise ValueError("understanding summary must be non-empty")
        if understanding.model_version != self._model_version:
            raise ValueError(
                "understanding model version does not match cache: "
                f"{understanding.model_version!r} vs {self._model_version!r}"
            )
        self._entries[understanding.source] = understanding

    def invalidate(self, source: str) -> None:
        self._entries.pop(source, None)

    def upgrade_model(self, model_version: str) -> None:
        """Switch the active model; old entries become invisible."""
        if not model_version.strip():
            raise ValueError("model_version must be non-empty")
        self._model_version = model_version
