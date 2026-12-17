"""Exercise live surfaces in an isolated workspace; no app state or DOM injection."""
from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from recording import Recording
from playwright.sync_api import expect, sync_playwright
from pptx import Presentation

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "agentic-os"
GIF = ROOT / "docs/demos/04-sources.gif"


@contextmanager
def service(root):
    env = {k:v for k,v in os.environ.items() if not k.startswith(("AGENTICOS_", "OPENAI_", "OLLAMA_"))}
    env.update(PORT="0",AGENTICOS_WORKSPACE=str(root/"sources"),AGENTICOS_DATA=str(root/"db"))
    proc = subprocess.Popen(["node","server/index.js","--canvas","--sample-archive"], cwd=APP, env=env,
                            stdout=subprocess.PIPE, text=True, encoding="utf8")
    try:
        line = proc.stdout.readline()
        assert "http://127.0.0.1:" in line, line
        yield line.split()[-1]
    finally:
        proc.terminate()
        proc.wait(timeout=8)


def run(root, browser):
    errors = []
    movie = Recording(root, "A04")
    capture, click = movie.hold, movie.click

    def open_page(url):
        page = browser.new_page(viewport={"width":1280,"height":666})
        page.set_default_timeout(20000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(url)
        expect(page.locator("#count")).to_have_text("5/5",timeout=20000)
        movie.attach(page)
        return page

    source = root/"sources/实验室/回归测试.csv"
    original = source.read_text(encoding="utf8")
    with service(root) as url:
        page = open_page(url)
        question = "How has Project Xingzhou progressed over the last six months?"
        capture(question, 850)
        movie.ask("分析星舟项目过去半年的进展", question)
        trend = page.locator('[data-type="trend"]')
        expect(trend.locator("strong")).to_have_text("86.4",timeout=20000)
        expect(page.locator("[data-type]")).to_have_count(3)
        expect(page.locator("#stats")).to_contain_text("AutOS RRF")
        expect(page.locator("#sections")).not_to_contain_text("云帆")
        capture("Read test results alongside milestones and research notes.", 1750, "overview")
        click(trend.locator("[data-evidence]").nth(2).locator("i"), "Check the September dip against the original CSV.")
        expect(page.locator("mark")).to_contain_text("69.8")
        capture("Check the September dip against the original CSV: 69.8.", 1350)
        click(page.locator("#month"))
        expect(page.locator("#title")).to_contain_text("2026-09")
        expect(page.locator('[data-type="timeline"]')).to_contain_text("长文档召回退化")
        capture("That month’s review also flagged a drop in long-document recall.", 1750, "month")
        click(page.get_by_role("button",name="恢复全景"))
        expect(trend.locator("strong")).to_have_text("86.4")
        click(page.get_by_role("button",name="只看指标趋势"), "Focus on the trend without repeating the question.")
        expect(page.locator("[data-type]")).to_have_count(1)
        capture("Focus on the trend without repeating the question.", 1300)
        # Edit the external source, never the application store.
        source.write_text(original.replace("86.4","89.7"),encoding="utf8")
        expect(trend.locator("strong")).to_have_text("89.7",timeout=12000)
        expect(page.locator("#stats")).to_contain_text("变更 1")
        capture("The CSV changed. The latest score updates from 86.4 to 89.7.", 1800)
        click(page.get_by_role("button",name="恢复全景"))
        expect(page.locator("[data-type]")).to_have_count(3)
        click(page.locator("#sources"), "Turn off access to the test results.")
        toggle = page.get_by_role("switch",name="回归测试.csv")
        click(toggle)
        expect(toggle).to_have_attribute("aria-checked","false")
        capture("Turn off access to the test results. The CSV stays on disk.", 1000)
        page.keyboard.press("Escape")
        expect(trend).to_have_count(0)
        expect(page.locator('[data-type="timeline"]')).to_be_visible()
        capture("The chart disappears. The notes are still available.", 1500)
        click(page.locator("#sources"), "Restore access to bring the chart back.")
        click(toggle)
        expect(toggle).to_have_attribute("aria-checked","true")
        page.keyboard.press("Escape")
        expect(trend.locator("strong")).to_have_text("89.7")
        capture("Restore access to bring the chart back.", 850)
        page.close()
    with service(root) as url:
        page = open_page(url)
        expect(page.locator(".metric strong")).to_have_text("89.7")
        capture("After a restart, the same question opens with current data.", 1650)
        movie.save(GIF)
        capture("Pin this six-month review for the next team meeting.", 1450)
        click(page.locator("#pin"))
        expect(page.locator("[data-folder]")).to_have_count(1)
        capture("The folder saves the question and date range, not copies of files.", 1850)
        page.keyboard.press("Escape")
        movie.ask("分析云帆项目进展", "Switch to Project Yunfan.")
        expect(page.locator(".metric strong")).to_have_text("78.9")
        expect(page.locator("#sections")).not_to_contain_text("星舟")
        capture("Same spreadsheet, different project. Yunfan scores 78.9.", 1600)
        source.write_text(original.replace("86.4","91.2"),encoding="utf8")
        page.close()
    with service(root) as url:
        page = open_page(url)
        expect(page.locator(".metric strong")).to_have_text("78.9")
        click(page.locator("#folders"), "After a restart, reopen the pinned Xingzhou review.")
        capture("After a restart, reopen the pinned Xingzhou review.", 1250)
        click(page.locator("[data-folder]"))
        expect(page.locator(".metric strong")).to_have_text("91.2")
        capture("The revised spreadsheet is already reflected: 89.7 → 91.2.", 1850)
        click(page.get_by_role("button",name="生成汇报稿"), "Turn the review into a presentation.")
        expect(page.locator("#export")).to_be_visible()
        expect(page.locator("#outline button")).to_have_count(3)
        capture("Turn the review into a presentation, starting with the trend.", 1500, "brief")
        click(page.locator("#outline button").nth(1))
        capture("Walk through the milestones.", 1450)
        click(page.locator("#outline button").nth(2))
        capture("Review the evidence behind the story.", 1550)
        with page.expect_download() as info:
            click(page.locator("#export"))
        deck=Presentation(str(info.value.path()))
        shapes=[shape for slide in deck.slides for shape in slide.shapes]
        charts=[s.chart for s in shapes if s.has_chart]
        assert len(charts)==1 and charts[0].series[0].values[-1]==91.2
        text="\n".join(s.text for s in shapes if s.has_text_frame)
        assert "回归测试.csv" in text and "评审纪要.md" in text and "云帆" not in text
        assert hashlib.sha256(source.read_bytes()).hexdigest()[:12] in text
        print("PPTX verified:",len(deck.slides),"slides,",len(charts),"editable chart")
        shutil.copyfile(info.value.path(),GIF.with_name("04-brief.pptx"))
        expect(page.locator("#message")).to_contain_text("已生成")
        capture("The deck includes an editable chart and versioned sources.", 2100)
        movie.save(GIF.with_name("04-brief.gif"))
        page.close()
    assert not errors,errors


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as playwright:
        root=Path(tmp)
        shutil.copytree(APP/"canvas-examples",root/"sources")
        browser=playwright.chromium.launch(channel=os.getenv("AUTOS_BROWSER","chrome"))
        try:
            run(root,browser)
        finally:
            browser.close()
