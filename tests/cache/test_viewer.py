"""ViewerCache: template reuse, the 越生成越快 half of the dual cache."""

from __future__ import annotations

import pytest

from autos.cache.viewer import TOTAL_TEMPLATES, ViewerCache, ViewerCacheError


def test_total_templates_matches_v3_evidence():
    assert TOTAL_TEMPLATES == 22


def test_register_then_resolve_hits():
    cache = ViewerCache()
    cache.register(("text", "chart"), template_id=3)
    assert cache.resolve(("text", "chart")) == 3
    assert cache.stats == {"hits": 1, "misses": 0}


def test_unknown_signature_misses():
    cache = ViewerCache()
    assert cache.resolve(("text",)) is None
    assert cache.stats == {"hits": 0, "misses": 1}


def test_repeated_resolve_gets_faster_evidence():
    cache = ViewerCache()
    cache.register(("text",), template_id=1)
    for _ in range(5):
        cache.resolve(("text",))
    assert cache.stats == {"hits": 5, "misses": 0}


def test_register_rejects_out_of_range_template():
    cache = ViewerCache()
    with pytest.raises(ViewerCacheError, match="template"):
        cache.register(("text",), template_id=0)
    with pytest.raises(ViewerCacheError, match="template"):
        cache.register(("text",), template_id=TOTAL_TEMPLATES + 1)


def test_register_rejects_empty_signature():
    cache = ViewerCache()
    with pytest.raises(ViewerCacheError, match="signature"):
        cache.register((), template_id=1)


def test_re_register_overwrites():
    cache = ViewerCache()
    cache.register(("text",), template_id=1)
    cache.register(("text",), template_id=2)
    assert cache.resolve(("text",)) == 2
