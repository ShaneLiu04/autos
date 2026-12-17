"""Record the local AutOS shell with Playwright and verify on-disk recovery."""
import hashlib
import io
import os
import shutil
import sqlite3
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "agentic-os"
GIF = ROOT / "docs/demos/01-workspace.gif"


@contextmanager
def service(directory):
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(("AGENTICOS_", "OPENAI_", "AUTOS_"))}
    env.update(PORT="0", AGENTICOS_WORKSPACE=str(directory / "sources"),
               AGENTICOS_DATA=str(directory / "data"))
    proc = subprocess.Popen(["node", "server/index.js"], cwd=APP, env=env,
                            stdout=subprocess.PIPE, text=True, encoding="utf-8")
    try:
        line = proc.stdout.readline()
        assert "http://127.0.0.1:" in line, line
        yield line[line.index("http://"):].strip()
    finally:
        proc.terminate()
        proc.wait(timeout=10)


def record(browser, directory):
    frames, durations = [], []
    errors = []
    font = ImageFont.truetype("seguisb.ttf", 24)
    small = ImageFont.truetype("segoeuib.ttf", 16)
    pointer = None

    def point(locator):
        nonlocal pointer
        box = locator.bounding_box()
        pointer = (round(box["x"] + box["width"] * .65), round(box["y"] + box["height"] / 2))
        page.mouse.move(*pointer)

    def launch(url):
        tab = browser.new_page(viewport={"width": 1280, "height": 648})
        tab.on("pageerror", lambda error: errors.append(str(error)))
        tab.goto(url)
        tab.set_default_timeout(5000)
        return tab

    def capture(ms=100):
        page.wait_for_timeout(70)
        frame = Image.new("RGB", (1280, 720), "#0b1b34")
        with Image.open(io.BytesIO(page.screenshot())) as image:
            frame.paste(image, (0, 0))
        draw = ImageDraw.Draw(frame, "RGBA")
        if pointer:
            x, y = pointer
            draw.ellipse((x-16,y-16,x+16,y+16), fill=(255,177,36,65), outline="#ffac24", width=2)
            draw.polygon([(x,y),(x+3,y+23),(x+9,y+17),(x+16,y+26),(x+21,y+22),
                          (x+14,y+14),(x+22,y+12)], fill="#0b1b34", outline="white", width=2)
        draw.text((44,683), "A01   /   WORKSPACE", fill="#70e2da", font=small, anchor="lm")
        draw.line((233,670,233,698), fill="#405370", width=2)
        draw.text((262,682), caption, fill="white", font=font, anchor="lm")
        frames.append(frame.quantize(192))
        durations.append(ms)

    def check(total, version, order):
        expect(page.locator("#total")).to_have_text(total)
        expect(page.locator("#version")).to_have_text(version)
        expect(page.locator("article h2")).to_have_text(order)

    original = ["行程", "预算", "出发清单"]
    moved = ["预算", "行程", "出发清单"]
    with service(directory) as url:
        page = launch(url)
        hz = page.get_by_role("button", name="杭州.md")
        hz.wait_for()
        caption = "I open my Hangzhou trip plan from a local Markdown file."
        point(hz)
        capture(1600)
        hz.click()
        check("¥3,400", "V1", original)
        pointer = None
        capture(1000)
        caption = "I move the itinerary aside to put my budget first."
        first, second = [x.bounding_box() for x in page.locator("article").all()[:2]]
        pointer = (round(first["x"]+40), round(first["y"]+24))
        page.mouse.move(*pointer)
        page.mouse.down()
        capture(400)
        for step in range(1, 8):
            pointer = (round(first["x"]+40+(second["x"]-first["x"])*step/7), round(first["y"]+24))
            page.mouse.move(*pointer)
            capture()
        page.mouse.up()
        check("¥3,400", "V2", moved)
        capture(1200)
        caption = "I ask to change just the hotel budget to ¥1,800."
        field = page.locator("#intent")
        field.click()
        pointer = None
        for char in "只把住宿预算改为 1800 元":
            page.keyboard.insert_text(char)
            capture()
        capture(850)
        field.press("Enter")
        preview = page.locator("#preview")
        expect(preview).to_be_visible()
        for amount in ("¥1,400", "¥1,800", "¥3,400", "¥3,800", "+¥400"):
            expect(preview).to_contain_text(amount)
        check("¥3,400", "V2", moved)
        caption = "I see the extra ¥400 before I commit. Esc lets me back out."
        point(preview.locator("button").first)
        capture(2400)
        page.keyboard.press("Escape")
        expect(preview).to_be_hidden()
        check("¥3,400", "V2", moved)
        point(page.locator("footer button"))
        capture(1100)
        caption = "I review it again and approve only the hotel change."
        page.mouse.click(*pointer)
        expect(preview).to_be_visible()
        point(page.locator("#apply"))
        capture(1500)
        page.mouse.click(*pointer)
        check("¥3,800", "V3", moved)
        point(page.locator("#source"))
        capture(1200)
        page.mouse.click(*pointer)
        expect(page.locator("#revision")).to_contain_text("1800")
        caption = "I can check the revision without overwriting my original file."
        pointer = None
        capture(1900)
        page.keyboard.press("Escape")
        page.close()
    # New process, fresh browser context: local/session storage cannot mask lost state.
    with service(directory) as url:
        page = launch(url)
        check("¥3,800", "V3", moved)
        caption = "I reopen the workspace. My layout and new total are still here."
        capture(2200)
        caption = "I undo the price change and keep my budget card first."
        point(page.locator("#undo"))
        capture(700)
        page.mouse.click(*pointer)
        check("¥3,400", "V4", moved)
        pointer = None
        capture(2200)
        page.get_by_role("button", name="苏州.md").click()
        check("¥1,700", "V1", original)
        page.close()
    assert not errors, errors
    for file in (APP / "examples").glob("*.md"):
        assert file.read_bytes() == (directory / "sources" / file.name).read_bytes()
        print(file.name, hashlib.sha256(file.read_bytes()).hexdigest())
    with sqlite3.connect(directory / "data" / "cognitive.db") as db:
        history = db.execute(
            "SELECT version,action,parent FROM autos_revisions WHERE file=? ORDER BY version",
            ("杭州.md",),
        ).fetchall()
        assert history == [(1,"open",None),(2,"move",1),(3,"edit",2),(4,"undo",1)], history
    db.close()
    GIF.parent.mkdir(parents=True, exist_ok=True)
    frames[0].save(GIF, save_all=True, append_images=frames[1:], duration=durations, loop=0)
    with Image.open(GIF) as result:
        assert result.n_frames >= 12 and result.size == (1280, 720)
        assert 15000 <= sum(durations) <= 24000
        assert GIF.stat().st_size < 5 * 1024 * 1024
        result.seek(result.n_frames - 1)
        result.load()
        print(result.n_frames, "frames", sum(durations), "ms", GIF.stat().st_size, "bytes")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        folder = Path(tmp)
        shutil.copytree(APP / "examples", folder / "sources")
        chromium = p.chromium.launch(channel=os.getenv("AUTOS_BROWSER", "chrome"))
        try:
            record(chromium, folder)
        finally:
            chromium.close()
