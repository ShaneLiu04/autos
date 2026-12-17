"""SemanticRouter: three-tier intent routing (AutOS 三级语义路由).

L1 rules — deterministic, zero cost: slash commands plus the legacy escape
hatch ("打开浏览器" opens the app directly; the reproduced judges' critique:
forcing everything through the surface is its own inefficiency).
L2 light — pluggable classifier, default keyword table, single-action
free-form intents (查找/搜索/看/读).
L3 agent — multi-step intents and everything complex (融合/生成/规划, "并"
chains). Default tier for unknown free text: route up, never guess.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import Enum

from autos.intent.bar import Command, parse


class RoutingTier(Enum):
    """Which tier a routed intent belongs to."""

    RULE = "L1-rule"
    LIGHT = "L2-light"
    AGENT = "L3-agent"


class RoutingError(ValueError):
    """An intent the router cannot route at all (e.g. blank)."""


@dataclass(frozen=True)
class LegacyAppCommand:
    """Escape hatch: hand the user straight to a legacy app."""

    app: str


@dataclass(frozen=True)
class FreeIntent:
    """A free-form intent awaiting semantic execution."""

    text: str


RoutedCommand = Command | LegacyAppCommand | FreeIntent


@dataclass(frozen=True)
class RouteDecision:
    """The routing outcome: tier, executable command, and human reason."""

    tier: RoutingTier
    command: RoutedCommand
    reason: str


LEGACY_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"^打开(?P<app>\S+)$"), "legacy-app"),
    (re.compile(r"^open\s+(?P<app>\S+)$", re.IGNORECASE), "legacy-app"),
)

LIGHT_KEYWORDS: tuple[str, ...] = (
    "查找",
    "搜索",
    "看",
    "读",
    "找",
    "search",
    "find",
    "read",
)

AGENT_KEYWORDS: tuple[str, ...] = (
    "融合",
    "生成",
    "规划",
    "定制",
    "对比",
    "整理",
    "计划",
    "分析",
    "fuse",
    "generate",
    "plan",
)


class LightClassifier:
    """L2 seed classifier: keyword hit → LIGHT, else defer upward."""

    def classify(self, text: str) -> RoutingTier | None:
        for keyword in LIGHT_KEYWORDS:
            if keyword in text.lower() or keyword in text:
                return RoutingTier.LIGHT
        return None


class SemanticRouter:
    """Route every intent line to the cheapest tier that can honor it."""

    def __init__(self, light: LightClassifier | None = None) -> None:
        self._light = light if light is not None else LightClassifier()

    def route(self, line: str) -> RouteDecision:
        text = line.strip()
        if not text:
            raise RoutingError("intent must be non-empty")

        if text.startswith("/"):
            return RouteDecision(
                tier=RoutingTier.RULE,
                command=parse(text),
                reason="slash command: deterministic L1 vocabulary",
            )

        for pattern, reason in LEGACY_RULES:
            match = pattern.match(text)
            if match:
                return RouteDecision(
                    tier=RoutingTier.RULE,
                    command=LegacyAppCommand(app=match.group("app")),
                    reason=reason,
                )

        free = FreeIntent(text=text)
        for keyword in AGENT_KEYWORDS:
            if keyword in text or keyword in text.lower():
                return RouteDecision(
                    tier=RoutingTier.AGENT,
                    command=free,
                    reason=f"complex intent keyword: {keyword}",
                )
        if "并" in text:
            return RouteDecision(
                tier=RoutingTier.AGENT,
                command=free,
                reason="chained intent (并): multi-step",
            )

        light_tier = self._light.classify(text)
        if light_tier is RoutingTier.LIGHT:
            return RouteDecision(
                tier=RoutingTier.LIGHT,
                command=free,
                reason="light classifier: single-action keyword",
            )

        return RouteDecision(
            tier=RoutingTier.AGENT,
            command=free,
            reason="unknown free-form intent: route up, never guess",
        )
