"""Three-tier semantic routing: L1 rules, L2 light, L3 agent."""

from __future__ import annotations

import pytest

from autos.intent.bar import (
    IntentBarError,
    RenderCommand,
    SectionCommand,
)
from autos.intent.router import (
    FreeIntent,
    LegacyAppCommand,
    RouteDecision,
    RoutingError,
    RoutingTier,
    SemanticRouter,
)


def test_slash_commands_route_to_rule_tier():
    decision = SemanticRouter().route("/render")
    assert decision.tier is RoutingTier.RULE
    assert isinstance(decision.command, RenderCommand)


def test_slash_section_routes_with_patch():
    decision = SemanticRouter().route("/section plan content=新")
    assert decision.tier is RoutingTier.RULE
    assert isinstance(decision.command, SectionCommand)
    assert decision.command.section_id == "plan"
    assert decision.command.patch.content == "新"


def test_invalid_slash_command_propagates_bar_error():
    with pytest.raises(IntentBarError):
        SemanticRouter().route("/nonsense")


def test_legacy_chinese_escape_hatch():
    decision = SemanticRouter().route("打开浏览器")
    assert decision.tier is RoutingTier.RULE
    assert decision.command == LegacyAppCommand(app="浏览器")


def test_legacy_english_escape_hatch():
    decision = SemanticRouter().route("open notepad")
    assert decision.tier is RoutingTier.RULE
    assert decision.command == LegacyAppCommand(app="notepad")


def test_single_action_free_intent_routes_light():
    decision = SemanticRouter().route("查找昨天看过的资料")
    assert decision.tier is RoutingTier.LIGHT
    assert isinstance(decision.command, FreeIntent)
    assert decision.command.text == "查找昨天看过的资料"


def test_multi_step_intent_routes_agent():
    decision = SemanticRouter().route("把本地报税文件和网上信息融合成一页材料")
    assert decision.tier is RoutingTier.AGENT
    assert isinstance(decision.command, FreeIntent)


def test_chained_intent_routes_agent():
    decision = SemanticRouter().route("先看资料并总结要点")
    assert decision.tier is RoutingTier.AGENT


def test_unknown_free_text_defaults_to_agent_never_guess():
    decision = SemanticRouter().route("嗯嗯嗯")
    assert decision.tier is RoutingTier.AGENT
    assert "never guess" in decision.reason


def test_blank_intent_rejected():
    with pytest.raises(RoutingError, match="non-empty"):
        SemanticRouter().route("   ")


def test_light_classifier_is_pluggable():
    class AlwaysLight:
        def classify(self, text):
            return RoutingTier.LIGHT

    decision = SemanticRouter(light=AlwaysLight()).route("随便什么")
    assert decision.tier is RoutingTier.LIGHT


def test_every_decision_carries_a_reason():
    for line in ("/render", "打开浏览器", "查找资料", "融合材料"):
        decision = SemanticRouter().route(line)
        assert decision.reason
        assert isinstance(decision, RouteDecision)


def test_tier_names_are_stable():
    assert RoutingTier.RULE.value == "L1-rule"
    assert RoutingTier.LIGHT.value == "L2-light"
    assert RoutingTier.AGENT.value == "L3-agent"
