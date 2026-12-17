"""Value report: a deterministic projection of the session event stream.

The reproduced judges' demand — provable value — becomes a property here:
every line of the report is derived from ledger events, so the report can
never claim more than the system did.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence

from autos.events.bus import (
    INTENT_ROUTED,
    LEGACY_HANDOFF,
    SESSION_FINISHED,
    SURFACE_SECTION_EDITED,
    TOOL_FINISHED,
    RuntimeEvent,
)


def render_value_report(events: Sequence[RuntimeEvent]) -> str:
    """Render one session's value report from its event stream."""
    if not events:
        raise ValueError("cannot report on an empty events stream")
    counts = Counter(event.type for event in events)
    session_id = events[0].session_id
    finished = events[-1].type == SESSION_FINISHED

    edits = [e for e in events if e.type == SURFACE_SECTION_EDITED]
    isolated = sum(1 for e in edits if e.payload.get("isolation_ok") is True)
    tools_completed = sum(
        1
        for e in events
        if e.type == TOOL_FINISHED and e.payload.get("status") == "completed"
    )
    tools_failed = sum(
        1
        for e in events
        if e.type == TOOL_FINISHED and e.payload.get("status") == "failed"
    )
    tiers = Counter(
        str(e.payload.get("tier")) for e in events if e.type == INTENT_ROUTED
    )
    handoffs = sum(1 for e in events if e.type == LEGACY_HANDOFF)

    lines = [
        "# AutOS 价值报告",
        "",
        f"- 会话：{session_id}（finished={finished}）",
        f"- 事件总数：{len(events)}",
        "",
        "## 事件分布",
        "",
    ]
    for event_type in sorted(counts):
        lines.append(f"- {event_type}: {counts[event_type]}")
    lines += [
        "",
        "## 表面完整性",
        "",
        f"- 区块编辑：{len(edits)} 次，isolation_ok 通过：{isolated}/{len(edits)}",
        "",
        "## 意图路由",
        "",
    ]
    if tiers:
        for tier in sorted(tiers):
            lines.append(f"- {tier}: {tiers[tier]} 次")
    else:
        lines.append("- 无")
    lines += [
        "",
        "## 旧世界逃生舱",
        "",
        f"- LEGACY.HANDOFF：{handoffs} 次",
        "",
        "## 工具调用",
        "",
        f"- 完成：{tools_completed}，失败：{tools_failed}",
        "",
    ]
    return "\n".join(lines)
