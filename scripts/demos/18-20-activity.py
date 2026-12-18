"""A18–20: actual file arrival, local visual matching, time-aligned speech and board approval."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from threading import Event
from playwright.sync_api import sync_playwright,expect
from recording import Recording

ROOT=Path(__file__).resolve().parents[2]
DEST=ROOT/'docs/demos/18-20-activity.gif'
CHECK='--check' in sys.argv
SERVER="""
import {createAppServer} from './agentic-os/server/index.js';
const app=createAppServer({system:true,isolated:true,craft:false,
  workspaceDir:process.argv[1],dataDir:process.argv[2],llmOptions:{offline:true}});
app.server.listen(0,'127.0.0.1',async()=>{
  await app.space.scanning;
  console.log(app.server.address().port);
});
process.stdin.once('data',()=>{app.server.close(()=>app.kernel.db.close());app.server.closeAllConnections();});
"""

@contextmanager
def service(root):
    env={k:v for k,v in os.environ.items() if not k.startswith(('AGENTICOS_','OPENAI_','OLLAMA_','AUTOS_'))}
    for key in ['AUTOS_MEDIA_ROOT','AUTOS_PYTHON','AUTOS_VISION_DEVICE']:
        if key in os.environ: env[key]=os.environ[key]
    env['AUTOS_ASR_LANGUAGE']='zh'
    proc=subprocess.Popen(['node','--input-type=module','-e',SERVER,str(root/'sources'),str(root/'db')],
                          cwd=ROOT,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    try:
        yield f'http://127.0.0.1:{int(proc.stdout.readline())}'
    finally:
        if proc.poll() is None:
            proc.stdin.write('close\n')
            proc.stdin.flush()
            try: proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(timeout=5)

def wait_unattended(root):
    db=sqlite3.connect((root/'db/cognitive.db').as_uri()+'?mode=ro',uri=True)
    try:
        deadline=time.monotonic()+105
        while time.monotonic()<deadline:
            row=db.execute("SELECT id FROM autos_discoveries WHERE status='pending'").fetchone()
            if row:
                assert db.execute('SELECT version FROM autos_boards').fetchone()[0]==0
                return row[0]
            Event().wait(.3)
        raise AssertionError('No unattended match was produced')
    finally:
        db.close()

def run(root,driver):
    browser=driver.chromium.launch(channel='chrome')
    folder=root/'sources'/'采访素材'
    folder.mkdir(parents=True)
    (folder/'城市漫步.md').write_text('# 城市漫步 · 采访提纲\n补充林间步道的画面，核对同期讲述中的目的地。',encoding='utf8')
    movie=Recording(root,'18–20')
    page=browser.new_context(viewport={'width':1280,'height':666}).new_page()
    movie.attach(page)
    page.set_default_timeout(12000)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    def click(loc,text):
        if isinstance(loc,str): loc=page.locator(loc)
        if CHECK:loc.click()
        else:movie.click(loc,text)
    def hold(text,ms=1400):
        if not CHECK:movie.hold(text,ms)
    with service(root) as url:
        page.goto(url)
        query='订阅画面：绿色树林里的小路'
        if CHECK:
            page.fill('#intent',query)
            page.press('#intent','Enter')
        else:movie.ask(query,'Watch for a forest path in incoming interview footage.')
        expect(page.locator('#setup')).to_be_visible()
        expect(page.locator('#query')).to_have_value('绿色树林里的小路')
        hold('Confirm the folder and the interview brief. No screen recording.',1400)
        click('#start','Authorize a seven-day watch for this folder only.')
        expect(page.locator('.rule')).to_contain_text('跟踪中')
        hold('The watch is active. No candidate has been found yet.',1100)
        click('#resources','Manage local inference independently of the browser.')
        click('#defer','Defer new media work while I use the device.')
        expect(page.locator('#defer')).to_have_text('恢复后台处理')
        shutil.copyfile(ROOT/'agentic-os/media-examples/C001.mp4',folder/'C001.mp4')
        expect(page.locator('#back')).to_have_text('延后新任务')
        if '--voice' in sys.argv:
            assert CHECK, 'Use --check --voice for native scheduling verification'
            browser.close()
            (root/'profile').mkdir()
            subprocess.run(['node','agentic-os/node_modules/electron/cli.js',
                'scripts/check-activity-electron.mjs','--system','--trace-actions'],cwd=ROOT,check=True,timeout=130,
                env={**os.environ,'AUTOS_SYSTEM_PORT':url.rsplit(':',1)[1],'AUTOS_TEST_PROFILE':str(root/'profile')})
            return
        hold('A new video arrives. The indexer waits for permission to resume.',1450)
        click('#defer','Resume indexing the new file.')
        expect(page.locator('#back')).to_have_text('媒体索引',timeout=15000)
        hold('Close Chrome. The local service keeps processing the video.',1450)
        browser.close()
        candidate=wait_unattended(root)
        print('PASS: no browser or page request while the local service created the proposal')
        browser=driver.chromium.launch(channel='chrome')
        page=browser.new_context(viewport={'width':1280,'height':666}).new_page()
        page.on('pageerror',lambda err:errors.append(str(err)))
        movie.attach(page)
        page.goto(url)
        expect(page.locator('#discoveries')).to_be_visible()
        hold('Reopen the desktop. One discovery is ready for review.',1150)
        click('#discoveries','Open the discovery inbox.')
        video=page.locator('#matches video')
        expect(video).to_be_visible(timeout=95000)
        expect(page.locator('blockquote')).to_contain_text('图书馆')
        expect(page.locator('figcaption')).to_contain_text('00:07 – 00:14')
        assert page.evaluate("fetch('/api/activity').then(r=>r.json()).then(s=>s.pending[0].id)")==candidate
        assert page.evaluate("fetch('/api/board').then(r=>r.json()).then(s=>s.cards.length)") == 0
        assert video.evaluate("""async video=>{
          if(video.readyState<2||video.seeking) await new Promise(resolve=>video.addEventListener('seeked',resolve,{once:true}));
          return video.currentTime;
        }""")==7
        hold('The forest scene matches at 00:07–00:14. Check what was actually said.',1950)
        if not CHECK:
            movie.hold('AutOS found a matching clip for my brief. I decide what to keep.',1350)
            movie.frames.insert(0,movie.frames.pop())
            movie.times.insert(0,movie.times.pop())
        click(page.get_by_text('回放片段',exact=True),'Replay the original video from the matched timestamp.')
        if not CHECK:
            for _ in range(9):
                page.wait_for_timeout(85)
                movie._frame(130)
        else:
            video.evaluate('v=>new Promise(resolve=>v.addEventListener("timeupdate",resolve,{once:true}))')
        assert video.evaluate('v=>v.currentTime>=7 && v.currentTime<=14.5')
        click(page.get_by_text('批准加入工作画布',exact=True),'Approve these two references, without modifying either file.')
        expect(page.locator('#message a')).to_be_visible()
        hold('The reviewed clip and document are now on the same board.',1100)
        click('#message a','Open the workspace at the matching timecode.')
        expect(page.locator('article[data-type=document]')).to_contain_text('采访提纲')
        expect(page.locator('article[data-type=media]')).to_contain_text('图书馆')
        expect(page.locator('#cards article')).to_have_count(2)
        click('#present','Present the source document and the original video together.')
        expect(page.locator('#stage')).to_be_visible()
        speech=page.locator('article[data-type=media] p').last.bounding_box()
        assert speech['y']+speech['height']<=666,speech
        hold('Two live sources, one workspace. The original recording is intact.',1900)
        page.goto(url+'/activity.html')
        expect(page.locator('.rule')).to_have_count(1)
        expect(page.locator('#matches article')).to_have_count(0)
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
        page.close()
        browser.close()
    assert not errors,errors
    print('PASS: real media arrival, resource policy, Chinese CLIP + Whisper, 7–14 s, approval, board, 390px')
    if not CHECK:movie.save(DEST)

if __name__=='__main__':
    with TemporaryDirectory(prefix='autos-activity-') as temp,sync_playwright() as pw:
        run(Path(temp),pw)
