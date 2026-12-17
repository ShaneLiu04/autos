"""Trace a real A05 video citation through the Chinese editor into an A06 Word file."""
from contextlib import contextmanager
import hashlib
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / 'agentic-os'
OUT = ROOT / 'docs/demos'


@contextmanager
def service(root):
    env = {k:v for k,v in os.environ.items() if not k.startswith(('AGENTICOS_', 'OPENAI_', 'OLLAMA_'))}
    env.update(PORT='0', AGENTICOS_WORKSPACE=str(root/'sources'), AGENTICOS_DATA=str(root/'state'))
    proc=subprocess.Popen(['node','server/index.js','--studio'],cwd=APP,env=env,
                          stdout=subprocess.PIPE,text=True,encoding='utf8')
    try:
        line=proc.stdout.readline()
        assert 'http://127.0.0.1:' in line,line
        yield line.split()[-1]
    finally:
        proc.terminate()
        proc.wait(timeout=8)


def capture(root,browser,url):
    page=browser.new_page(viewport={'width':1280,'height':666})
    page.set_default_timeout(30000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    frames=[]
    font=ImageFont.truetype(str(Path(os.environ['WINDIR'])/'Fonts/msyh.ttc'),21)

    def snap(label):
        page.wait_for_timeout(260)
        shot=Image.new('RGB',(1280,720),'#11212a')
        with Image.open(io.BytesIO(page.screenshot())) as image:
            shot.paste(image)
        ImageDraw.Draw(shot).text((32,677),'AutOS   /   创作室      ·      '+label,font=font,fill='#ffdecf')
        path=root/f'{len(frames)}.png'
        shot.save(path)
        frames.append(path)

    page.goto(url+'/canvas.html')
    expect(page.locator('#sync')).to_contain_text('媒体 1/1',timeout=120000)
    page.locator('#intent').fill('树林里的视频说了什么')
    snap('凭画面记忆找素材 · 不需要知道文件名')
    page.locator('#intent').press('Enter')
    expect(page.locator('[data-speech]').first).to_contain_text('图书馆',timeout=25000)
    page.locator('[data-speech]').first.click()
    page.wait_for_function("()=>document.querySelector('video').currentTime>8.3")
    snap('听原声 · 核对 7–14 秒的画面和转写')
    page.locator('[data-cite]').click()
    expect(page.locator('#clips')).to_have_text('已引用 1')
    snap('引用的是原片版本和时间范围，不是整份视频')
    page.locator('#studio').click()
    page.locator('#lang').click()
    page.locator('[data-draft]').filter(has_text='林间的约定').click()
    expect(page.locator('#title')).to_have_text('林间的约定')
    expect(page.locator('#sectionTitle')).to_have_text('留在录音里的话')
    snap('回到未完成的章节 · 片段已经出现在右侧素材库')
    page.locator('#sources [data-action=attach]').click()
    expect(page.locator('#attached')).to_contain_text('7–14s')
    page.wait_for_function("()=>document.querySelector('#attached video')?.currentTime===7")
    snap('将关键帧和来源绑定到这一节')
    editor=page.locator('#editor')
    editor.focus()
    page.keyboard.press('Control+End')
    for _ in range(2):
        page.keyboard.press('Shift+ArrowLeft')
    page.keyboard.insert_text('我听清了：明天下午三点，图书馆见。')
    snap('作者亲自补上结尾 · 机器转写另行保留')
    page.keyboard.press('Control+s')
    expect(page.locator('#version')).to_have_text('v3')
    page.locator('#export summary').click()
    snap('导出 Word · 保留照片、时间码和原始转写')
    with page.expect_download(timeout=45000) as download:
        page.locator('#docx').click()
    document=download.value.path()
    with ZipFile(document) as archive:
        contents=''.join(ET.fromstring(archive.read('word/document.xml')).itertext())
        assert '我听清了' in contents and '图书馆见面' in contents and '7.00' in contents and '14.00' in contents
        assert hashlib.sha256((root/'sources/C001.mp4').read_bytes()).hexdigest()[:12] in contents
        assert any(name.startswith('word/media/') and name.endswith('.jpg') for name in archive.namelist())
    shutil.copyfile(document,OUT/'06-clip.docx')
    snap('已检查导出文稿 · 正文可编辑，转写可追溯')
    page.close()
    assert not errors,errors
    return frames


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        shutil.copytree(APP/'studio-examples',root/'sources')
        shutil.copyfile(APP/'media-examples/C001.mp4',root/'sources/C001.mp4')
        with service(root) as url, sync_playwright() as p:
            browser=p.chromium.launch(channel=os.getenv('AUTOS_BROWSER','chrome'),
                                      args=['--disable-gpu','--mute-audio','--renderer-process-limit=1'])
            try:
                files=capture(root,browser,url)
            finally:
                browser.close()
        assert (APP/'studio-examples/04-山路.md').read_bytes()==(root/'sources/04-山路.md').read_bytes()
        frames=[]
        for path in files:
            with Image.open(path) as frame:
                frames.append(frame.quantize(216))
        output=root/'06-clip.gif'
        frames[0].save(output,save_all=True,append_images=frames[1:],duration=1800,loop=0)
        with Image.open(output) as image:
            assert image.n_frames==len(frames) and output.stat().st_size<5*1024*1024
            image.seek(image.n_frames-1)
            image.load()
            print(output.name,image.n_frames,output.stat().st_size)
        shutil.copyfile(output,OUT/output.name)
