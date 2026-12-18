"""A12 + A13: real local services, synthetic sources, visible browser actions."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect
from recording import Recording

ROOT=Path(__file__).resolve().parents[2]
DEST=ROOT/'docs/demos/12-13-history.gif'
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

def run(root,browser):
    source=root/'sources'
    source.mkdir()
    csv=source/'延迟测试.csv'
    original='项目,月份,P95 延迟(ms)\n星舟,2026-10,251\n星舟,2026-11,215\n星舟,2026-12,184\n'
    csv.write_text(original,encoding='utf8')
    (source/'上线评审.md').write_text('# 星舟项目\n2026-12-12 灰度门槛：P95 延迟不超过 200 ms\n2026-11-20 完成首轮压测',encoding='utf8')
    first='满足 200 ms 门槛，建议扩大灰度范围'
    second='更正后超过门槛，暂停扩大灰度'
    movie=Recording(root,'12+13')
    page=browser.new_context(viewport={'width':1280,'height':666}).new_page()
    movie.attach(page)
    page.set_default_timeout(12000)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    at=page.locator
    def hold(text,ms=1100):
        if not CHECK: movie.hold(text,ms)
    def click(loc,text):
        if isinstance(loc,str): loc=at(loc)
        if CHECK: loc.click()
        else: movie.click(loc,text)
    with service(root) as url:
        page.goto(url+'/board.html')
        expect(at('#new')).to_be_enabled()
        if CHECK:
            page.fill('#intent','分析星舟项目进展')
            page.press('#intent','Enter')
        else: movie.ask('分析星舟项目进展','Review the release gate for Project Xingzhou.')
        expect(at('#proposed div')).to_have_count(2)
        click('#accept','Build a board from the latency test and review notes.')
        expect(at('.series button').last).to_contain_text('184')
        hold('December P95 latency: 184 ms. Is the rollout ready?',950)
        click('.trace-link','Follow this specific row into the evidence index.')
        expect(at('.fact')).to_have_count(2)
        expect(at('.fact[aria-pressed=true]')).to_contain_text('184ms')
        expect(at('.periods b')).to_have_text(['251ms','215ms','184ms'])
        hold('Business time: 251, 215, then 184 ms. Only December is selected.',950)
        related=at('.fact.related').filter(has_text='灰度门槛')
        expect(related).to_have_count(1)
        hold('Same project and month: a suggested link, not a proven cause.',1150)
        click(related,'Confirm the release criterion from the meeting notes.')
        page.fill('#decision',first)
        click('#with-board','Include a read-only copy of the board.')
        hold('Save my decision with both source versions.',950)
        click('#save','Create a local checkpoint.')
        expect(at('#detail h2')).to_have_text(first)
        expect(at('#detail details')).to_have_count(2)
        hold('Two confirmed references. Both match the live sources.',950)
        page.goto('about:blank')
    with service(root) as url:
        page.goto(url+'/history.html#timeline')
        expect(at('#detail h2')).to_have_text(first)
        hold('The service restarted. The original decision is still here.',1000)
        csv.write_text(original.replace(',184',',236'),encoding='utf8')
        expect(at('#pending')).to_have_text('待复核 1',timeout=16000)
        expect(at('#detail .changed')).to_have_count(1)
        expect(at('#detail .delta')).to_have_text('Δ +52ms')
        expect(at('#detail .stable')).to_have_count(1)
        hold('The CSV was corrected: 184 to 236 ms. The rule did not change.',1500)
        click('#detail .changed summary','Compare the original row with the current row.')
        expect(at('#detail .raw').first).to_contain_text('2026-12,236')
        hold('Same source and month. Different values and version hashes.',1350)
        click('.recall','Inspect the board as it was when the decision was made.')
        expect(at('#snapshot')).to_be_visible()
        expect(at('.frozen')).to_contain_text('184ms')
        hold('Historical view: 184 ms. No files or jobs are rolled back.',1450)
        click('#close','Return to the live comparison.')
        click(page.get_by_role('button',name='按当前证据复核'),'Review the current facts. The old decision stays intact.')
        expect(at('#basket button')).to_have_count(2)
        page.fill('#decision',second)
        hold('At 236 ms, I recommend pausing the rollout.',950)
        click('#save','Append a new decision. Do not overwrite the first one.')
        expect(at('#detail h2')).to_have_text(second)
        expect(at('#records button')).to_have_count(2)
        expect(at('#pending')).to_have_text('待复核 0')
        hold('Two decisions, linked to the exact evidence reviewed each time.',1400)
        click('#explore','Start from the measurement instead.')
        reverse=at('.linked').filter(has_text='236ms').locator('.trace')
        expect(reverse).to_have_text('追溯 2 条决定')
        hold('The corrected value links back to two decision versions.',900)
        click(reverse,'Trace only the decisions that actually cite this evidence.')
        expect(at('#record-title')).to_have_text('依赖这条证据')
        click(page.get_by_role('button',name='前一版'),'Travel back to the earlier decision.')
        expect(at('#detail h2')).to_have_text(first)
        hold('The earlier decision still explains why 184 ms mattered.',1350)
        if not CHECK:
            movie.hold('AutOS: which decisions depend on a corrected measurement?',1150)
            movie.frames.insert(0,movie.frames.pop())
            movie.times.insert(0,movie.times.pop())
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
        page.click('.recall')
        expect(at('#snapshot')).to_be_visible()
        other=page.context.new_page()
        other.goto(url+'/canvas.html')
        other.click('#sources')
        sourceToggle=other.locator('#files button',has_text='延迟测试.csv')
        expect(sourceToggle).to_have_attribute('aria-checked','true')
        sourceToggle.click()
        expect(sourceToggle).to_have_attribute('aria-checked','false')
        page.bring_to_front()
        expect(at('#snapshot')).to_be_hidden(timeout=12000)
        expect(at('#records button')).to_have_count(0)
        expect(at('#archive')).to_be_empty()
        expect(at('#detail')).not_to_contain_text('184')
        other.close()
        page.close()
    assert not errors,errors
    print('Verified: related facts, durable checkpoint, selective impact, historical board, revision, 390px and withdrawal')
    if not CHECK: movie.save(DEST)

if __name__=='__main__':
    with TemporaryDirectory(prefix='autos-history-') as temp,sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome')
        run(Path(temp),browser)
        browser.close()
