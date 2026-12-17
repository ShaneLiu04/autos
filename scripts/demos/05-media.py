"""Black-box media demo: neutral filenames, real local models, stream and Office assertions."""
from contextlib import contextmanager
from pathlib import Path
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import tempfile
import time
from contextlib import closing

from recording import Recording
from playwright.sync_api import expect, sync_playwright
from pptx import Presentation

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "agentic-os"
OUTPUT = ROOT / "docs/demos"


@contextmanager
def service(root):
    env = {k:v for k,v in os.environ.items() if not k.startswith(("AGENTICOS_", "OPENAI_", "OLLAMA_"))}
    env.update(PORT="0", AGENTICOS_WORKSPACE=str(root/"sources"),AGENTICOS_DATA=str(root/"db"))
    proc = subprocess.Popen(["node","server/index.js","--media","--sample-archive"], cwd=APP, env=env,
                            stdout=subprocess.PIPE, text=True, encoding="utf8")
    try:
        line=proc.stdout.readline()
        assert "http://127.0.0.1:" in line,line
        yield line.split()[-1]
    finally:
        proc.terminate()
        proc.wait(timeout=8)


def record(root, browser):
    errors = []
    movie = Recording(root, "A05")
    capture, click = movie.hold, movie.click

    def launch(url):
        page=browser.new_page(viewport={"width":1280,"height":666})
        page.set_default_timeout(25000)
        page.on("pageerror",lambda e:errors.append(str(e)))
        page.goto(url)
        expect(page.locator("#sync")).to_contain_text("媒体 4/4",timeout=150000)
        expect(page.locator("#sync")).to_contain_text("3 条转写")
        movie.attach(page)
        return page

    def ask(text, caption):
        movie.ask(text, caption)
        expect(page.locator("#context")).to_contain_text(text,timeout=30000)

    def frame_at(start):
        page.wait_for_function("""at=>{
            const v=document.querySelector('video');
            return v && v.readyState>=2 && !v.seeking && Math.abs(v.currentTime-at)<.65;
        }""",arg=start)
        page.wait_for_function("()=>document.querySelector('video').readyState>=3")
        page.wait_for_timeout(350)

    def still(file):
        page.wait_for_function("()=>document.querySelector('.am-stage img')?.naturalWidth>0")
        expect(page.locator(".am-source")).to_contain_text(file)

    def cite(number, caption):
        click(page.locator("[data-cite]"), caption)
        expect(page.locator("#clips")).to_have_text(f"已引用 {number}")

    with service(root) as url:
        page=launch(url)
        capture("Remember the scene but not the filename?", 1200)
        ask("海边的灯塔照片", "Find the lighthouse by the sea.")
        still("P001.jpg")
        capture("The image matches, even though it’s called P001.jpg.", 1600, "still")
        cite(1, "Keep a reference to the original photo.")
        capture("Keep a reference to the original photo.", 1050)
        ask("湖边的雪山照片", "Now find snowy peaks beside a lake.")
        still("P002.jpg")
        capture("Now find snowy peaks beside a lake.", 1200)
        ask("树林里的视频说了什么", "What was said in the forest scene?")
        frame_at(7)
        expect(page.locator("[data-speech]").first).to_contain_text("图书馆")
        capture("The forest appears at 0:07–0:14. The transcript covers that scene.", 1900, "forest")
        video=page.locator("video")
        stream=video.get_attribute("src")
        data=page.request.get(url+stream,headers={"Range":"bytes=0-63"})
        assert data.status==206 and len(data.body())==64
        assert page.request.get(url+stream,headers={"Range":"bytes=999999999-"}).status==416
        click(page.locator("[data-speech]").first, "Click a transcript line to replay it.")
        page.wait_for_function("()=>document.querySelector('video').currentTime>8.1")
        assert 7.7<video.evaluate("v=>v.currentTime")<12
        capture("Click a transcript line to replay it.", 1050)
        cite(2, "Save the clip alongside the photo.")
        capture("Save the clip alongside the photo.", 950)
        click(page.locator("[data-timeline]"))
        expect(page.locator("[data-segment]")).to_have_count(3)
        frame_at(0)
        capture("Explore all three scenes on the timeline.", 1300)
        click(page.locator("[data-segment='2']"))
        frame_at(14)
        capture("Jump to the night scene at 0:14.", 1250, "timeline")
        ask("语音：图书馆", "Search for the spoken word “library”.")
        frame_at(7.96)
        expect(page.locator(".am-meta").first).to_contain_text("语音")
        capture("The spoken word leads back to the same forest scene.", 1850)
        page.close()
    movie.save(OUTPUT/"05-media.gif")
    with service(root) as url:
        page=launch(url)
        expect(page.locator("#clips")).to_have_text("已引用 2")
        capture("Reopen the two references after a restart.", 1000)
        click(page.locator("#clips"))
        expect(page.locator("[data-segment]")).to_have_count(2)
        still("P001.jpg")
        capture("The photo and video clip are saved together.", 1550)
        click(page.locator("[data-segment='1']"))
        frame_at(7)
        capture("The clip opens at the original timestamp.", 1350)
        ask("分析远行项目进展", "Review Project Yuanxing’s progress.")
        expect(page.locator(".metric strong")).to_have_text("90")
        capture("Bring in the project metrics and milestones.", 1550)
        ask("生成汇报稿", "Build a presentation from the review.")
        expect(page.locator("#outline button")).to_have_count(4)
        capture("The outline includes a section for the saved media.", 1550)
        click(page.locator("#outline button").last)
        still("P001.jpg")
        capture("Check the sources before exporting.", 1350)
        with page.expect_download() as info:
            click(page.locator("#export"), "Export to PowerPoint.")
        path=info.value.path()
        deck=Presentation(str(path))
        shapes=[s for slide in deck.slides for s in slide.shapes]
        text="\n".join(s.text for s in shapes if s.has_text_frame)
        assert sum(s.shape_type==13 for s in shapes)==2
        assert "图书馆" in text and "7.00" in text and "14.00" in text
        assert any(s.has_chart and s.chart.series[0].values[-1]==90 for s in shapes)
        for filename in ("P001.jpg","C001.mp4"):
            assert hashlib.sha256((root/"sources"/filename).read_bytes()).hexdigest()[:12] in text
        print("Deck:",len(deck.slides),"slides, 2 stills, 1 chart",flush=True)
        shutil.copyfile(path,OUTPUT/"05-evidence.pptx")
        capture("The deck includes an editable chart, a photo and a timestamped still.", 2050)
        click(page.locator("#sources"), "Revoke access to the original video.")
        toggle=page.get_by_role("switch",name="C001.mp4")
        click(toggle)
        expect(toggle).to_have_attribute("aria-checked","false")
        capture("Revoke access to the original video.", 1250)
        page.keyboard.press("Escape")
        expect(page.locator("#clips")).to_have_text("已引用 1")
        assert page.request.get(url+stream).status==409
        click(page.locator("#clips"), "Check the remaining references.")
        expect(page.locator("[data-segment]")).to_have_count(1)
        still("P001.jpg")
        capture("Only the photo remains. The old video link no longer works.", 2000)
        page.close()
    assert not errors,errors
    movie.save(OUTPUT/"05-evidence.gif")


def index_before_browser(root):
    # Let the actual service finish its idle-time processing before allocating Chrome.
    with service(root):
        deadline=time.monotonic()+120
        database=root/"db/cognitive.db"
        while time.monotonic()<deadline:
            with closing(sqlite3.connect(database)) as db:
                docs=[json.loads(row[0]) for row in db.execute("SELECT body FROM canvas_docs")]
            media=[d["media"] for d in docs if "media" in d]
            if len(media)==4:
                assert sum(len(m["speech"]) for m in media)==3, [m["warnings"] for m in media]
                print("Verified four indexed assets and three local speech cues.",flush=True)
                return
            time.sleep(.25)
        raise TimeoutError("Media index did not complete")


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        shutil.copytree(APP/"media-examples",root/"sources")
        index_before_browser(root)
        with sync_playwright() as p:
            browser=p.chromium.launch(channel=os.getenv("AUTOS_BROWSER","chrome"),
                                      args=["--mute-audio","--disable-gpu","--renderer-process-limit=1"])
            try:
                record(root,browser)
            finally:
                browser.close()
