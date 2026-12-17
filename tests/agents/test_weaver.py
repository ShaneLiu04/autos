"""SectionWeaver: the pluggable "instruction → new content" engine.

V3 demo evidence: "/section-section-london-actions 修改成 400 磅预算" — a
free-form instruction re-weaves one addressed section. M2 keeps the port
deterministic (RuleWeaver grammar); a real LLM weaver implements the same
Protocol later, unchanged elsewhere.
"""

from __future__ import annotations

import pytest

from autos.agents.weaver import RuleWeaver, SectionWeaver, WeaverError
from autos.fusion.context import FusionContext, FusionSource, build_context
from autos.surface.schema import Provenance, Section


def make_section(content="旧内容") -> Section:
    return Section(
        section_id="s1",
        kind="text",
        span=6,
        content=content,
        provenance=Provenance(source="doc.md", detail="para 1"),
    )


def make_context() -> FusionContext:
    return build_context("主题", [FusionSource(name="a.md", content="上下文")])


def test_rule_weaver_replaces_content():
    weaver = RuleWeaver()
    assert weaver.weave(make_section(), "content=全新内容", None) == "全新内容"


def test_rule_weaver_prepends():
    weaver = RuleWeaver()
    assert weaver.weave(make_section(), "prepend=前言", None) == "前言\n旧内容"


def test_rule_weaver_appends():
    weaver = RuleWeaver()
    assert weaver.weave(make_section(), "append=后记", None) == "旧内容\n后记"


def test_rule_weaver_rejects_unknown_instruction():
    weaver = RuleWeaver()
    with pytest.raises(WeaverError, match="instruction"):
        weaver.weave(make_section(), "delete=everything", None)


def test_rule_weaver_rejects_empty_instruction():
    weaver = RuleWeaver()
    with pytest.raises(WeaverError, match="instruction"):
        weaver.weave(make_section(), "   ", None)


def test_rule_weaver_rejects_instruction_replacing_with_empty():
    weaver = RuleWeaver()
    with pytest.raises(WeaverError, match="empty"):
        weaver.weave(make_section(), "content=", None)


def test_weaver_protocol_is_structural():
    class UpperWeaver:
        def weave(self, section, instruction, context):
            return section.content.upper()

    weaver: SectionWeaver = UpperWeaver()
    assert weaver.weave(make_section("abc"), "any", None) == "ABC"


def test_context_flows_through_the_port():
    class ContextEchoWeaver:
        def weave(self, section, instruction, context):
            assert context is not None
            return f"{context.topic}|{section.content}"

    weaver: SectionWeaver = ContextEchoWeaver()
    result = weaver.weave(make_section("旧"), "any", make_context())
    assert result == "主题|旧"
