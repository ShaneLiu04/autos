"""InfoCache: the information cache with model-upgrade invalidation.

AutOS design, system problem: when the model upgrades, cached
understandings are stale. AutOS makes invalidation structural — entries
are keyed by model version, and upgrading the model makes old entries
invisible by construction, not by trust.
"""

from __future__ import annotations

import pytest

from autos.cache.info import ContentUnderstanding, InfoCache


def make_entry(source="doc.md", version="m1"):
    return ContentUnderstanding(
        source=source,
        summary="关于旅行的笔记",
        char_count=7,
        model_version=version,
    )


def test_put_then_get_hits():
    cache = InfoCache(model_version="m1")
    cache.put(make_entry())
    hit = cache.get("doc.md")
    assert hit is not None
    assert hit.summary == "关于旅行的笔记"
    assert cache.stats == {"hits": 1, "misses": 0}


def test_get_missing_counts_miss():
    cache = InfoCache(model_version="m1")
    assert cache.get("ghost.md") is None
    assert cache.stats == {"hits": 0, "misses": 1}


def test_model_upgrade_invalidates_structurally():
    cache = InfoCache(model_version="m1")
    cache.put(make_entry(version="m1"))
    cache.upgrade_model("m2")
    assert cache.get("doc.md") is None  # old understanding is invisible
    assert cache.model_version == "m2"
    cache.put(make_entry(version="m2"))
    assert cache.get("doc.md") is not None


def test_put_rejects_foreign_model_version():
    cache = InfoCache(model_version="m1")
    with pytest.raises(ValueError, match="model version"):
        cache.put(make_entry(version="other"))


def test_explicit_invalidate_drops_source():
    cache = InfoCache(model_version="m1")
    cache.put(make_entry())
    cache.invalidate("doc.md")
    assert cache.get("doc.md") is None


def test_put_rejects_empty_fields():
    cache = InfoCache(model_version="m1")
    with pytest.raises(ValueError, match="source"):
        cache.put(make_entry(source=" "))
    with pytest.raises(ValueError, match="summary"):
        cache.put(
            ContentUnderstanding(
                source="doc.md", summary="", char_count=0, model_version="m1"
            )
        )
