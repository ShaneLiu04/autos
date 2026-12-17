"""Real A03 integration: close all clients, restart Node while the Java process waits."""
import io
import json
import os
from contextlib import closing, contextmanager
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import time

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "agentic-os"
OUTPUT = ROOT / "docs/demos/03-tasks.gif"


@contextmanager
def service(root):
    env = {k:v for k,v in os.environ.items() if not k.startswith(("AGENTICOS_", "OPENAI_", "OLLAMA_"))}
    env.update(PORT="0", AGENTICOS_WORKSPACE=str(root/"sources"),AGENTICOS_DATA=str(root/"state"))
    proc = subprocess.Popen(["node","server/index.js","--craft"], cwd=APP, env=env,
                            stdout=subprocess.PIPE, text=True, encoding="utf8")
    try:
        line = proc.stdout.readline()
        assert "http://127.0.0.1:" in line, line
        yield line.split()[-1]
    finally:
        proc.terminate()
        proc.wait(timeout=8)


def job(root, state):
    with closing(sqlite3.connect(root/"state/cognitive.db")) as db:
        for _ in range(120):
            rows = db.execute("SELECT data FROM autos_jobs ORDER BY rowid DESC").fetchall()
            if rows:
                record = json.loads(rows[0][0])
                if record["state"] == state:
                    return record
                assert record["state"] not in ("failed","review"),record
            time.sleep(.1)
    raise AssertionError(state)


def record(root, browser):
    frames, durations, errors = [], [], []
    font = ImageFont.truetype("segoeui.ttf",23)
    badge = ImageFont.truetype("segoeuib.ttf",18)

    def open_page(url):
        page = browser.new_page(viewport={"width":1280,"height":666})
        page.set_default_timeout(5000)
        page.on("pageerror",lambda error: errors.append(str(error)))
        page.goto(url)
        return page

    def capture(caption, ms, target=None):
        if target:
            expect(target).to_be_visible()
            target.hover()
        page.wait_for_timeout(90)
        frame = Image.new("RGB",(1280,720),"#112946")
        with Image.open(io.BytesIO(page.screenshot())) as image:
            frame.paste(image)
        draw = ImageDraw.Draw(frame)
        if target:
            box = target.bounding_box()
            x,y,w,h = (box[k] for k in ("x","y","width","height"))
            assert x>=0 and x+w<=1280 and y>=0 and y+h<=666,box
            draw.rounded_rectangle((x-4,y-4,x+w+4,y+h+4),12,outline="#ff922e",width=3)
            x,y = x+w-9,y+h-10
            draw.polygon([(x,y),(x+1,y+22),(x+7,y+17),(x+12,y+26),(x+16,y+24),
                          (x+11,y+15),(x+19,y+14)],fill="#10233c",outline="white",width=2)
        draw.text((28,693),"AutOS   /   A03",font=badge,fill="#81d9ff",anchor="lm")
        draw.line((177,680,177,706),fill="#547293",width=2)
        assert draw.textlength(caption,font=font)<1050
        draw.text((200,692),caption,font=font,fill="white",anchor="lm")
        frames.append(frame.quantize(200))
        durations.append(ms)

    with service(root) as url:
        page = open_page(url)
        page.get_by_role("button",name="杭州.md").click()
        expect(page.locator("#total")).to_have_text("¥3,400")
        capture("My Hangzhou trip totals ¥3,400. I’ll check it against my budget.",2000,page.locator("#tasks"))
        page.locator("#tasks").click()
        page.locator("#submit").wait_for()
        capture("I set a ¥3,000 limit and send the check to the background.",1800,page.locator("#submit"))
        page.locator("#submit").click()
        page.locator("[data-state=queued], [data-state=planning]").first.wait_for()
        capture("I can close every window while the local worker prepares a plan.",1900)
        page.close()
        assert not browser.contexts
        waiting = job(root,"waiting")
        assert len(waiting["steps"])==7
        print("No client: PAUSED",waiting["craftId"], "worker", waiting["pid"])

    with service(root) as url:
        page = open_page(url+"/tasks.html")
        expect(page.locator("#approve")).to_be_visible()
        expect(page.locator("#identity")).to_contain_text(waiting["craftId"])
        capture("After a service restart, the same seven-step plan awaits my approval.",2200,page.locator("#approve"))
        page.locator("#approve").click()
        review = page.locator("#approval")
        expect(review).to_be_visible()
        expect(review).to_contain_text(waiting["craftId"])
        expect(review).to_contain_text("¥3,000")
        expect(review).to_contain_text("¥3,400")
        expect(review.locator("dt")).to_have_text(["住宿","交通","餐饮","门票"])
        expect(review.locator("dd")).to_have_text(["¥1,400","¥850","¥720","¥430"])
        capture("I review each amount before sharing anything.",2000)
        page.keyboard.press("Escape")
        expect(review).to_be_hidden()
        assert job(root,"waiting")["id"] == waiting["id"]
        capture("Esc takes me back without approving.",1400,page.locator("#approve"))
        page.locator("#approve").click()
        capture("I’ll share only these names, amounts and limit for one local check.",2600,page.locator("#confirm"))
        page.locator("#confirm").click()
        page.locator("[data-state=approved], [data-state=running]").first.wait_for()
        capture("I close the window. Work continues.",1300)
        page.close()
        assert not browser.contexts
        completed = job(root,"completed")
        assert waiting["craftId"]==completed["craftId"] and waiting["pid"]==completed["pid"]
        assert [e["state"] for e in completed["events"]]==[
            "queued","planning","waiting","approved","running","completed"]
        page = open_page(url+"/tasks.html")
        expect(page.locator("#output")).to_contain_text("超出 400 元")
        capture("I’m ¥400 over budget. I can see how the report was made.",2000,page.locator("#audit"))
        page.locator("#audit").click()
        expect(page.locator("#history")).to_contain_text("[HUMAN] 确认")
        capture("My approval came before execution.",1600)
        page.keyboard.press("Escape")
        capture("I download the report. My file stays unchanged.",1800,page.locator("#download"))
        with page.expect_download() as download:
            page.locator("#download").click()
        assert completed["output"] in download.value.path().read_text(encoding="utf-8")
        page.locator("#cap").fill("3200")
        page.locator("#submit").click()
        page.locator("#approve").click(timeout=15000)
        review = page.locator("#approval")
        expect(review).to_be_visible()
        original = page
        page = open_page(url+"/tasks.html")
        expect(page.locator("#identity")).to_contain_text(job(root,"waiting")["craftId"])
        capture("In another window, I decline a second check.",1500,page.locator("#reject"))
        page.locator("#reject").click()
        expect(review).to_be_hidden()
        page.close()
        page = original
        rejected = job(root,"rejected")
        assert "output" not in rejected and rejected["id"]!=waiting["id"]
        page.locator("[data-state=rejected]").first.wait_for()
        capture("The open prompt closes automatically. No second report is created.",1800)
        page.close()
    assert not errors,errors
    assert (root/"sources/杭州.md").read_bytes()==(APP/"examples/杭州.md").read_bytes()
    path = root/OUTPUT.name
    frames[0].save(path,save_all=True,append_images=frames[1:],duration=durations,loop=0)
    with Image.open(path) as gif:
        assert gif.size==(1280,720) and 15000<=sum(durations)<=24000
        assert gif.n_frames == len(frames) and path.stat().st_size < 5*1024*1024
        for i in range(gif.n_frames):
            gif.seek(i)
            gif.load()
        print("Verified",gif.n_frames,"frames",sum(durations),"ms",path.stat().st_size,"bytes")
    shutil.copyfile(path,OUTPUT)


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        root=Path(tmp)
        shutil.copytree(APP/"examples",root/"sources")
        browser=p.chromium.launch(channel=os.getenv("AUTOS_BROWSER","chrome"))
        try:
            record(root,browser)
        finally:
            browser.close()
