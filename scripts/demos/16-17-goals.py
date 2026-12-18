"""Record a real, unattended threshold crossing. Use temporary local fixtures only."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import json
import os
import sqlite3
import subprocess
import sys
import time
from playwright.sync_api import sync_playwright,expect
from recording import Recording

ROOT=Path(__file__).resolve().parents[2]
DEST=ROOT/'docs/demos/16-17-goals.gif'
CHECK='--check' in sys.argv
SERVER="""
import {createAppServer} from './agentic-os/server/index.js';
const app=createAppServer({system:true,isolated:true,media:false,craft:false,
  workspaceDir:process.argv[1],dataDir:process.argv[2],llmOptions:{offline:true}});
app.server.listen(0,'127.0.0.1',async()=>{
  await app.space.scanning;
  console.log(app.server.address().port);
});
"""

@contextmanager
def service(root):
    env={k:v for k,v in os.environ.items() if not k.startswith(('AUTOS_','AGENTICOS_','OPENAI_','OLLAMA_'))}
    child=subprocess.Popen(['node','--input-type=module','-e',SERVER,str(root/'sources'),str(root/'db')],
                           cwd=ROOT,env=env,stdout=subprocess.PIPE,text=True)
    try:
        port=int(child.stdout.readline())
        yield f'http://127.0.0.1:{port}'
    finally:
        child.terminate()
        child.wait(timeout=10)

def unattended(root):
    # No browser or HTTP request is allowed to cause the observation.
    until=time.monotonic()+12
    db=sqlite3.connect((root/'db/cognitive.db').as_uri()+'?mode=ro',uri=True)
    try:
        while time.monotonic()<until:
            row=db.execute('SELECT data FROM autos_goals').fetchone()
            if row and (draft:=json.loads(row[0]).get('draft')):
                assert draft['point']['value']==236 and draft['memory']
                assert db.execute('SELECT version FROM autos_boards').fetchone()[0]==0
                return draft['id']
            Event().wait(.15)
        raise AssertionError('No draft was produced while all windows were closed')
    finally:
        db.close()

def run(root,driver):
    source=root/'sources'
    source.mkdir()
    csv=source/'性能回归.csv'
    baseline='项目,月份,P95 延迟(ms)\n星舟,2026-11,192\n星舟,2026-12,184\n'
    csv.write_text(baseline,encoding='utf8')
    intent='持续关注星舟项目，P95 延迟超过 200 毫秒'
    habit='先对照灰度环境，再复测高峰时段。'
    errors=[]
    movie=Recording(root,'16+17')
    def desktop(url):
        browser=driver.chromium.launch(channel='chrome')
        page=browser.new_page(viewport={'width':1280,'height':666})
        page.set_default_timeout(10000)
        def report(error):
            errors.append(str(error))
            print('Browser error:', error, flush=True)
        page.on('pageerror',report)
        page.goto(url)
        movie.attach(page)
        return browser,page
    def click(selector,caption):
        node=page.locator(selector) if isinstance(selector,str) else selector
        if CHECK: node.click()
        else: movie.click(node,caption)
    def hold(caption,ms=1350):
        if not CHECK: movie.hold(caption,ms)
    with service(root) as url:
        browser,page=desktop(url)
        if CHECK:
            page.fill('#intent',intent)
            page.press('#intent','Enter')
        else: movie.ask(intent,'Watch Project Xingzhou. Draft a review when P95 exceeds 200 ms.')
        expect(page.locator('#setup')).to_be_visible()
        expect(page.locator('#limit')).to_have_value('200')
        expect(page.locator('#baseline')).to_contain_text('184')
        hold('Confirm the exact source, threshold, expiry and trigger budget.',1550)
        click('#start','Authorize a standing goal, not an automatic release.')
        expect(page.locator('#goals')).to_contain_text('跟踪中')
        hold('184 ms is below the threshold. No draft yet.',1150)
        click(page.get_by_text('记住偏好',exact=True),'Choose how this metric should be reviewed.')
        page.select_option('#style','evidence')
        page.fill('#instruction',habit)
        hold('My preference: evidence first, then check the rollout environment.',1250)
        click('#remember','Save the preference only for this source and metric.')
        expect(page.locator('#detail')).to_contain_text(habit)
        hold('Close every browser window. The local service stays running.',1400)
        browser.close()
        csv.write_text(baseline.replace('184','236'),encoding='utf8')
        draft_id=unattended(root)
        print('Unattended PASS: no browser, no HTTP calls, no board writes')
    with service(root) as url:
        if '--electron' in sys.argv or '--voice' in sys.argv:
            (root/'profile').mkdir(exist_ok=True)
            args=['node','agentic-os/node_modules/electron/cli.js','scripts/check-goals-electron.mjs','--system']
            if '--voice' in sys.argv:
                args.append('--voice')
            subprocess.run(args,
                env={**os.environ,'AUTOS_SYSTEM_PORT':url.rsplit(':',1)[1],'AUTOS_TEST_PROFILE':str(root/'profile')},
                cwd=ROOT,check=True,timeout=50)
        browser,page=desktop(url)
        expect(page.locator('#inbox')).to_be_visible()
        hold('Reopen after a service restart. One draft is waiting.',1450)
        click('#inbox','Inspect what happened while the desktop was closed.')
        report=page.locator('#report')
        expect(report).to_contain_text('184 → 236 ms')
        expect(report).to_contain_text(habit)
        restored=page.evaluate("fetch('/api/goals').then(r=>r.json())")['goals'][0]
        assert restored['draft']['id']==draft_id and restored['used']==1
        hold('236 ms, 36 ms over the limit. My review preference was applied.',2100)
        if not CHECK:
            movie.hold('A standing goal turned a data change into a draft while the browser was closed.',1250)
            movie.frames.insert(0,movie.frames.pop())
            movie.times.insert(0,movie.times.pop())
        click(page.locator('#detail summary'),'Inspect the local execution trace.')
        hold('One trigger. No duplicate after restart.',1100)
        click(page.get_by_text('审核并加入画布',exact=True),'Review the exact text before writing to the work board.')
        expect(page.locator('#copy')).to_have_text(report.inner_text())
        page.fill('#decision','暂停扩大灰度，先复测高峰时段。')
        hold('Attach my decision to the measured evidence. Nothing runs automatically.',1450)
        click('#publish','Approve one local note, with no external action.')
        expect(page.locator('#detail')).to_contain_text('已批准')
        click(page.locator('#detail a'),'Open the approved report on my work board.')
        expect(page.locator('#cards article')).to_have_count(1)
        expect(page.locator('#cards')).to_contain_text(habit)
        hold('The report is editable. The standing goal is still active.',1700)
        click('a[href="/history.html"]','Follow my decision back to its source.')
        click('#timeline','Open the decision timeline.')
        expect(page.locator('#detail h2')).to_contain_text('暂停扩大灰度')
        expect(page.locator('#detail')).to_contain_text('236ms')
        hold('The decision is linked to the exact version I reviewed.',1450)
        page.goto(url+'/goals.html')
        page.set_viewport_size({'width':390,'height':844})
        expect(page.locator('#detail')).to_contain_text('236')
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
        page.get_by_text('暂停',exact=True).click()
        expect(page.locator('#goals')).to_contain_text('已暂停')
        page.get_by_text('恢复',exact=True).click()
        expect(page.locator('#goals')).to_contain_text('跟踪中')
        expect(page.locator('#report')).to_have_count(0)
        page.goto(url+'/board.html')
        page.click('#choices [data-type="trend"]')
        page.locator('.series button').first.click()
        page.click('.watch-link')
        page.wait_for_url('**/goals.html*')
        expect(page.locator('#goals')).to_contain_text('跟踪中',timeout=12000)
        expect(page.locator('#setup')).to_be_visible()
        expect(page.locator('#limit')).to_have_value('200')
        expect(page.locator('#baseline')).to_contain_text('236')
        page.click('#cancel')
        page.fill('#intent','改成 250 毫秒')
        page.press('#intent','Enter')
        expect(page.locator('#limit')).to_have_value('250')
        page.click('#start')
        expect(page.locator('#goals')).to_contain_text('250 ms')
        page.click('#memories')
        page.get_by_text('停用',exact=True).click()
        expect(page.locator('#detail')).not_to_contain_text(habit)
        page.click('#memories')
        page.once('dialog',lambda dialog:dialog.accept())
        page.get_by_text('忘记',exact=True).click()
        expect(page.locator('#memories')).to_contain_text('0')
        browser.close()
    assert not errors,errors
    if not CHECK: movie.save(DEST)

if __name__=='__main__':
    with TemporaryDirectory(prefix='autos-intent-') as temp,sync_playwright() as pw:
        run(Path(temp),pw)
