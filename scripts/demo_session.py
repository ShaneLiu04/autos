"""End-to-end demo: one AutOS session through the full M1-M5 stack.

Run:  python scripts/demo_session.py

Shows: open → instruction reweave → intent routing (rule/light/legacy) →
finish → value report — the whole loop with zero LLM dependency.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from autos.app import AutOSApp
from autos.events.bus import EventBus
from autos.report import render_value_report

DOC = """<!-- tp:surface title="伦敦两日" -->
<!-- tp:section id="budget" kind="chart" span="6" source="plan.md" -->
预算 800 磅
<!-- tp:end -->
<!-- tp:section id="actions" kind="text" span="6" source="plan.md" -->
原有行程
<!-- tp:end -->
"""


def main() -> None:
    app = AutOSApp("demo-001", EventBus(), clock=lambda: 1.0)
    print("== open ==")
    surface = app.open_source(DOC, source="plan.md")
    print(f"surface: {surface.title} ({len(surface.sections)} sections)")

    print("\n== reweave by instruction (V3 loop) ==")
    surface, content = app.reweave_section("actions", "prepend=预算提示：400 磅")
    print(f"actions -> {content.splitlines()[0]}")

    print("\n== intent routing (three tiers) ==")
    for line in (
        "/render",
        "打开浏览器",
        "查找昨天看过的资料",
        "把本地报税文件和网上信息融合成一页材料",
    ):
        decision = app.handle_intent(line)
        print(f"{line!r:40} -> {decision.tier.value}")

    print("\n== isolation proof ==")
    print(app.render())

    print("\n== finish & value report ==")
    app.finish()
    print(render_value_report(app._bus.events))


if __name__ == "__main__":
    main()
