"""Value report: the session's worth, rendered from the ledger.

The reproduced idea page's judges demanded provable value. AutOS's
answer: the ledger already holds every act; the report is a deterministic
projection of it — no number exists that an event does not back.
"""

from __future__ import annotations

import pytest

from autos.app import AutOSApp
from autos.events.bus import EventBus
from autos.ledger.ledger import JsonlLedger, read_events
from autos.report import render_value_report

DOC = (
    '<!-- tp:surface title="旅行" -->\n'
    '<!-- tp:section id="plan" kind="text" span="12" source="doc.md" -->\n'
    "原有行程\n"
    "<!-- tp:end -->\n"
)


def run(ledger):
    app = AutOSApp("s1", EventBus(), ledger, clock=lambda: 1.0)
    app.open_source(DOC, source="doc.md")
    app.reweave_section("plan", "content=新行程")
    app.handle_intent("打开浏览器")
    app.handle_intent("查找资料")
    app.finish()


def report(tmp_path):
    ledger = JsonlLedger(tmp_path / "value.jsonl")
    run(ledger)
    return render_value_report(read_events(ledger.path))


def test_report_renders_edit_and_isolation(tmp_path):
    text = report(tmp_path)
    assert "# AutOS 价值报告" in text
    assert "RUNTIME.SURFACE.SECTION_EDITED" in text
    assert "isolation_ok" in text


def test_report_counts_intent_tiers_and_handoff(tmp_path):
    text = report(tmp_path)
    assert "RUNTIME.INTENT.ROUTED" in text
    assert "L1-rule" in text
    assert "L2-light" in text
    assert "RUNTIME.LEGACY.HANDOFF" in text


def test_report_is_deterministic(tmp_path):
    ledger = JsonlLedger(tmp_path / "value.jsonl")
    run(ledger)
    events = read_events(ledger.path)
    assert render_value_report(events) == render_value_report(events)


def test_report_rejects_empty_stream():
    with pytest.raises(ValueError, match="events"):
        render_value_report([])


def test_report_includes_session_summary(tmp_path):
    text = report(tmp_path)
    assert "s1" in text
    assert "finished" in text
