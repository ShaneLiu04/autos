"""Viewer cache: surface-shape → template reuse.

V3 demo evidence: surfaces assembled from a bounded template library
("模板 3/22"). The viewer cache remembers which template served which
section-kind signature, so repeated shapes resolve without regeneration —
the 越生成越快 half of the dual cache.
"""

from __future__ import annotations

from collections.abc import Sequence

TOTAL_TEMPLATES = 22


class ViewerCacheError(ValueError):
    """Raised for invalid cache operations."""


class ViewerCache:
    """Maps section-kind signatures to template ids, with hit stats."""

    def __init__(self) -> None:
        self._templates: dict[tuple[str, ...], int] = {}
        self._hits = 0
        self._misses = 0

    @property
    def stats(self) -> dict[str, int]:
        return {"hits": self._hits, "misses": self._misses}

    def resolve(self, signature: Sequence[str]) -> int | None:
        key = tuple(signature)
        template_id = self._templates.get(key)
        if template_id is None:
            self._misses += 1
            return None
        self._hits += 1
        return template_id

    def register(self, signature: Sequence[str], *, template_id: int) -> None:
        key = tuple(signature)
        if not key:
            raise ViewerCacheError("signature must contain at least one kind")
        if not 1 <= template_id <= TOTAL_TEMPLATES:
            raise ViewerCacheError(
                f"template id must be within 1..{TOTAL_TEMPLATES}, "
                f"got {template_id}"
            )
        self._templates[key] = template_id
