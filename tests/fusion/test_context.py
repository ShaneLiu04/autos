"""FusionContext: multi-source unified context, assembled deterministically.

The reproduced idea page's core demo: "把本地报税文件和网上信息融合" —
multiple sources become one addressable context with provenance preserved.
M2 seeds the deterministic assembly half; LLM weaving consumes it.
"""

from __future__ import annotations

import dataclasses

import pytest

from autos.fusion.context import (
    FusionContext,
    FusionError,
    FusionSource,
    build_context,
    summarize,
)


def make_sources():
    return [
        FusionSource(name="local/tax.md", content="去年报税：收入 12 万。"),
        FusionSource(name="web/policy.html", content="今年新政：专项扣除增加。"),
    ]


def test_build_context_unifies_sources_with_topic():
    context = build_context("报税材料", make_sources())
    assert context.topic == "报税材料"
    assert len(context.sources) == 2
    assert "报税材料" in context.unified
    assert "local/tax.md" in context.unified
    assert "去年报税：收入 12 万。" in context.unified
    assert "web/policy.html" in context.unified
    assert "今年新政：专项扣除增加。" in context.unified


def test_build_context_preserves_source_order():
    context = build_context("t", make_sources())
    assert [s.name for s in context.sources] == [
        "local/tax.md",
        "web/policy.html",
    ]
    assert context.unified.index("local/tax.md") < context.unified.index(
        "web/policy.html"
    )


def test_build_context_char_counts_per_source():
    context = build_context("报税材料", make_sources())
    assert context.char_counts["local/tax.md"] == len("去年报税：收入 12 万。")
    assert context.char_counts["web/policy.html"] == len("今年新政：专项扣除增加。")


def test_build_context_rejects_empty_sources():
    with pytest.raises(FusionError, match="sources"):
        build_context("主题", [])


def test_build_context_rejects_empty_topic():
    with pytest.raises(FusionError, match="topic"):
        build_context("  ", make_sources())


def test_build_context_rejects_duplicate_source_names():
    dup = [
        FusionSource(name="a.md", content="1"),
        FusionSource(name="a.md", content="2"),
    ]
    with pytest.raises(FusionError, match="duplicate"):
        build_context("t", dup)


def test_build_context_rejects_empty_source_name_or_content():
    with pytest.raises(FusionError, match="name"):
        build_context("t", [FusionSource(name="", content="x")])
    with pytest.raises(FusionError, match="content"):
        build_context("t", [FusionSource(name="a", content="")])


def test_frozen_immutability():
    context = build_context("t", make_sources())
    with pytest.raises(dataclasses.FrozenInstanceError):
        context.topic = "other"


def test_summarize_short_content_unchanged():
    text = "短内容"
    assert summarize(text, max_chars=100) == text


def test_summarize_clips_long_content_to_limit():
    text = "第一行\n" + "字" * 500
    result = summarize(text, max_chars=20)
    assert len(result) <= 20
    assert text.startswith(result.strip()[:5])


def test_summarize_prefers_newline_boundary():
    text = "甲" * 10 + "\n" + "乙" * 100
    result = summarize(text, max_chars=15)
    assert result == "甲" * 10


def test_summarize_rejects_non_positive_limit():
    with pytest.raises(FusionError, match="max_chars"):
        summarize("内容", max_chars=0)


def test_fusion_context_is_a_value():
    context = build_context("报税材料", make_sources())
    assert isinstance(context, FusionContext)
    assert isinstance(context.sources, tuple)
