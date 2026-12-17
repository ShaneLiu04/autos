"""Record real Studio interactions, including local inference and exported Word media."""
from contextlib import contextmanager
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import hashlib
import io
import os
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "agentic-os"
OUT = ROOT / "docs/demos"


@contextmanager
def server(root):
    env = {k:v for k,v in os.environ.items() if not k.startswith(("AGENTICOS_", "OPENAI_", "OLLAMA_"))}
    env.update(PORT="0", AGENTICOS_WORKSPACE=str(root/"sources"), AGENTICOS_DATA=str(root/"state"))
    proc = subprocess.Popen(["node","server/index.js","--studio"], cwd=APP, env=env,
                            stdout=subprocess.PIPE, text=True, encoding="utf8")
    try:
        line = proc.stdout.readline()
        assert "http://127.0.0.1:" in line, line
        yield line.split()[-1]
    finally:
        proc.terminate()
        proc.wait(timeout=10)


def record(root,browser):
    frames, durations, errors = [], [], []
    fonts=Path(os.environ["WINDIR"])/"Fonts"
    font=ImageFont.truetype(str(fonts/"segoeui.ttf"),22)
    bold=ImageFont.truetype(str(fonts/"segoeuib.ttf"),20)
    cursor=None
    source=root/"sources/01-coast.md"
    original=source.read_bytes()

    def launch(url):
        nonlocal cursor
        cursor=None
        p=browser.new_page(viewport={"width":1280,"height":666},device_scale_factor=1)
        p.set_default_timeout(30000)
        p.on("pageerror",lambda e:errors.append(str(e)))
        p.goto(url)
        expect(p.locator("#model")).to_contain_text("Qwen",timeout=120000)
        expect(p.locator("#title")).to_have_text("A Light Across the Bay")
        return p

    def snap(text,ms=1250,preview=None):
        page.wait_for_timeout(110)
        shot=Image.new("RGB",(1280,720),"#11212a")
        with Image.open(io.BytesIO(page.screenshot())) as image:
            shot.paste(image)
        draw=ImageDraw.Draw(shot)
        if cursor:
            x,y=cursor
            draw.ellipse((x-11,y-11,x+11,y+11),outline="#ff704d",width=3)
            draw.ellipse((x-3,y-3,x+3,y+3),fill="#ff704d")
        draw.text((28,679),"AutOS   /   STUDIO",fill="#ffad91",font=bold)
        draw.text((246,676),text,fill="#fffdf7",font=font)
        if preview:
            shot.save(Path(tempfile.gettempdir())/f"autos-studio-{preview}.png")
        path=root/f"frame-{len(frames)}.png"
        shot.save(path)
        frames.append(path)
        durations.append(ms)

    def click(selector):
        nonlocal cursor
        el=page.locator(selector)
        el.scroll_into_view_if_needed()
        box=el.bounding_box()
        cursor=(int(box['x']+box['width']*.77),int(box['y']+box['height']*.55))
        page.mouse.move(*cursor,steps=5)
        page.mouse.click(*cursor)

    def save(name):
        images=[]
        for file in frames:
            with Image.open(file) as frame:
                images.append(frame.quantize(208))
        output=root/name
        images[0].save(output,save_all=True,append_images=images[1:],duration=durations,loop=0)
        with Image.open(output) as gif:
            assert gif.n_frames==len(frames) and output.stat().st_size<5*1024*1024
            for i in range(gif.n_frames):
                gif.seek(i)
                gif.load()
            print(name,gif.n_frames,sum(durations),output.stat().st_size,flush=True)
        shutil.copyfile(output,OUT/name)
        frames.clear()
        durations.clear()

    with server(root) as url:
        page=launch(url)
        edit=page.locator("#editor")
        before=edit.input_value()
        assert "[continue]" in before
        snap("Pick up the unfinished section, not a new chat.",1650,"start")
        page.locator("#style").select_option(label="Field notes")
        expect(page.locator("#profile")).to_contain_text("Samples: 2")
        snap("Choose two field notes as a writing reference.",1600)
        page.locator("#instruction").click()
        for part in ["Write one short", " first-person sentence", " about hearing the distant ferry horn."]:
            page.keyboard.type(part,delay=12)
            snap("Tell Studio what should happen next.",520)
        click("#generate")
        expect(page.locator("#stop")).to_be_visible()
        snap("Draft locally on CPU. Stop at any time.  /  Wait shortened",1350)
        expect(page.locator("#approve")).to_be_visible(timeout=90000)
        after=edit.input_value()
        print("Local continuation:",after,flush=True)
        assert after.startswith(before.split("[continue]")[0]) and "[continue]" not in after
        expect(page.locator("#version")).to_have_text("v1")
        cursor=None
        snap("Review the proposed change. Nothing has been saved yet.",2600,"review")
        click("#approve")
        expect(page.locator("#version")).to_have_text("v2")
        expect(edit).to_have_value(after)
        snap("Approve once to save a new revision. The source stays intact.",1800)
        click("#rewrite")
        edit.focus()
        page.keyboard.press("Control+Home")
        first="I waited on the jetty until the tide turned."
        for _ in first:
            page.keyboard.press("Shift+ArrowRight")
        expect(page.locator("#scope")).to_contain_text("Selected")
        cursor=None
        snap("Select a single sentence to rewrite.",1300)
        page.locator("#instruction").fill("Rephrase in fewer words. Keep the first person and return one sentence.")
        click("#generate")
        expect(page.locator("#approve")).to_be_visible(timeout=90000)
        revised=edit.input_value()
        print("Local rewrite:",revised,flush=True)
        assert revised.endswith(after[len(first):]) and revised!=after
        snap("Only the selected sentence can change.",1950,"rewrite")
        click("#discard")
        expect(edit).to_have_value(after)
        snap("Discard the alternative and keep your approved draft.",1500)
        click("#undo")
        expect(page.locator("#version")).to_have_text("v3")
        expect(edit).to_have_value(before)
        snap("Undo is a new revision, not a destructive overwrite.",1650)
        click("#continue")
        page.locator("#instruction").fill("Write one short first-person sentence about hearing the distant ferry horn.")
        click("#generate")
        expect(page.locator("#approve")).to_be_visible(timeout=90000)
        snap("Review the new take before accepting it.",1200)
        edit.focus()
        page.keyboard.press("Control+End")
        page.keyboard.type(" I folded the map and stepped aboard.",delay=16)
        approved=edit.input_value()
        snap("Add a line of your own, right in the proposal.",1400)
        click("#approve")
        expect(page.locator("#version")).to_have_text("v4")
        snap("Keep the continuation and return to it later.",1450)
        page.close()
    save("06-writing.gif")

    with server(root) as url:
        page=launch(url)
        expect(page.locator("#version")).to_have_text("v4")
        expect(page.locator("#editor")).to_have_value(approved)
        snap("Continue from the same revision after a service restart.",1550)
        for name,version in [("P001.jpg",5),("P002.jpg",6)]:
            selector=f'#sources [data-key]:has-text("{name}") [data-action=attach]'
            click(selector)
            expect(page.locator("#version")).to_have_text(f"v{version}")
            snap("Attach a source image to this section." if version==5 else "Bring in another frame from the source library.",1500)
        click('#attached [data-key]:nth-child(2) [data-action=up]')
        expect(page.locator("#version")).to_have_text("v7")
        expect(page.locator('#attached [data-key]').first).to_contain_text("P002.jpg")
        snap("Reorder the illustrations without moving the prose.",1550,"media")
        click('#attached [data-key]:first-child [data-action=detach]')
        expect(page.locator("#version")).to_have_text("v8")
        snap("Keep the lighthouse. Remove the other illustration.",1400)
        click("#export summary")
        snap("Take the result back to Word or Markdown.",1450)
        with page.expect_download(timeout=60000) as info:
            page.locator("#docx").click()
        word=info.value.path()
        with ZipFile(word) as package:
            text="".join(ET.fromstring(package.read("word/document.xml")).itertext())
            assert "Before sunrise" in text and "P001.jpg" in text and "P002.jpg" not in text
            assert "The folding map" in text and approved.splitlines()[-1] in text
            assert any(entry.startswith("word/media/") and entry.endswith(".jpg") for entry in package.namelist())
        shutil.copyfile(word,OUT/"06-field-notes.docx")
        snap("An editable document with the image and its source fingerprint.",1800)
        click("#export summary")
        with page.expect_download() as info:
            page.locator("#md").click()
        # Do not normalize CRLF when checking untouched content against the original bytes.
        result=info.value.path().read_bytes().decode("utf-8")
        prefix,suffix=original.decode().split("[continue]")
        assert result.startswith(prefix) and result.endswith(suffix) and "P001.jpg" in result
        assert hashlib.sha256((root/"sources/P001.jpg").read_bytes()).hexdigest()[:12] in result
        shutil.copyfile(info.value.path(),OUT/"06-field-notes.md")
        page.locator("#lang").click()
        expect(page.locator("#rewrite")).to_have_text("改写")
        snap("Switch language without losing the working copy.",1400)
        page.locator("#lang").click()
        snap("Original file verified unchanged. Both exports are ready.",1600)
        page.locator("#generate").click()
        page.keyboard.press("Escape")
        expect(page.locator("#generate")).to_be_visible()
        expect(page.locator("#version")).to_have_text("v8")
        page.close()
    assert not errors,errors
    assert source.read_bytes()==original
    save("06-sources.gif")


if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
        root=Path(tmp)
        shutil.copytree(APP/"studio-examples",root/"sources")
        for name in ("P001.jpg","P002.jpg"):
            shutil.copyfile(APP/"media-examples"/name,root/"sources"/name)
        browser=p.chromium.launch(channel=os.getenv("AUTOS_BROWSER","chrome"),
                                  args=["--disable-gpu","--renderer-process-limit=1"])
        try:
            record(root,browser)
        finally:
            browser.close()
