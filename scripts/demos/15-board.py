"""Record A15 in real Chrome against an isolated, restartable system workspace."""
from contextlib import contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect
from recording import Recording

ROOT=Path(__file__).resolve().parents[2]
DEST=ROOT/'docs/demos/15-board.gif'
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
        yield f'http://127.0.0.1:{port}/board.html'
    finally:
        child.terminate()
        child.wait(timeout=10)

def run(root,browser):
    source=root/'sources'
    source.mkdir()
    csv=source/'检索质量.csv'
    original='项目,月份,首条命中率(%)\n'+''.join(
        f'星舟,2026-{i:02},{value}\n' for i,value in enumerate([62,71,69.8,77,81,86.4],7))
    csv.write_text(original,encoding='utf8')
    (source/'发布决策.md').write_text('# 星舟项目\n2026-11-12 确认首条命中率目标为 90%。\n2026-12-01 灰度范围扩大至 20%。',encoding='utf8')
    (source/'实验记录.md').write_text('# 星舟项目\n2026-09-12 长文档检索出现回退。\n2026-10-03 引入重排，复核困难样本。',encoding='utf8')
    note='发布评审：达到 90% 后再申请全量上线。'
    page=browser.new_page(viewport={'width':1280,'height':666})
    page.set_default_timeout(12000)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    movie=Recording(root,'A15')
    movie.attach(page)
    def hold(text,ms=1200):
        if not CHECK: movie.hold(text,ms)
    def click(loc,text):
        if isinstance(loc,str): loc=page.locator(loc)
        if CHECK: loc.click()
        else: movie.click(loc,text)
    def ready(url):
        page.goto(url)
        expect(page.locator('#new')).to_be_enabled()
    trend=page.locator('article[data-type=trend]')
    cards=page.locator('#cards article')
    memo=page.locator('article[data-type=note]')
    with service(root) as url:
        ready(url)
        query='分析星舟项目进展'
        if CHECK:
            page.fill('#intent',query)
            page.press('#intent','Enter')
        else:
            movie.ask(query,'One request: review Project Xingzhou.')
        expect(page.locator('#proposed div')).to_have_count(3)
        hold('Review the proposed sources before adding them.',1050)
        click('#accept','Build the board from the authorized sources.')
        expect(cards).to_have_count(3)
        expect(trend.locator('pre')).to_contain_text('86.4')
        hold('A live metric series and two source documents.',1200)
        click(trend.locator('.series button').nth(2),'Check the September dip against the original CSV row.')
        expect(trend.locator('pre')).to_contain_text('69.8')
        evidence=trend.locator('pre').bounding_box()
        assert evidence['y']+evidence['height']<=666, evidence
        hold('September: 69.8%. The original row stays attached.',1100)
        click('#new','Add a review decision without editing the source.')
        page.fill('#body',note)
        hold('Keep the release threshold as a local note.',850)
        click('#save','Save the decision.')
        expect(memo).to_contain_text(note)
        expect(trend.locator('pre')).to_contain_text('69.8')
        click('[data-mode=brief]','Switch to a briefing: lead with the decision and latest value.')
        expect(cards.first).to_have_attribute('data-type','note')
        expect(trend.locator('.big-value')).to_have_text('86.4%')
        hold('Same evidence, a different layout. The note is intact.',1300)
        first=cards.nth(0).locator('.grip')
        target=cards.nth(1).locator('.grip')
        first.scroll_into_view_if_needed()
        a,b=first.bounding_box(),target.bounding_box()
        start=(a['x']+7,a['y']+8)
        end=(b['x']+7,b['y']+8)
        page.mouse.move(*start)
        page.mouse.down()
        try:
            movie.caption='Drag the metric ahead of the note.'
            for i in range(1,9):
                movie.pointer=tuple(round(x+(y-x)*i/8) for x,y in zip(start,end))
                page.mouse.move(*movie.pointer,steps=2)
                if not CHECK: movie._frame(80)
        finally:
            page.mouse.up()
        expect(cards.first).to_have_attribute('data-type','trend')
        trend.locator('select[aria-label="卡片宽度"]').select_option('8')
        expect(trend).to_have_attribute('style','--span: 8;')
        memo.locator('select[aria-label="卡片宽度"]').select_option('4')
        expect(memo).to_have_attribute('style','--span: 4;')
        hold('Resize the two cards to a 2:1 split.',1050)
        click('#template','Remember this layout, not a copy of the data.')
        expect(page.locator('#apply')).to_be_visible()
        click('#present','Present without editing controls.')
        expect(page.locator('#stage')).to_be_visible()
        expect(page.locator('.timeline')).to_have_count(2)
        expect(trend.locator('svg')).to_have_count(1)
        if not CHECK:
            movie.hold('From project data to a briefing you can verify and update.',1250)
            movie.frames.insert(0,movie.frames.pop())
            movie.times.insert(0,movie.times.pop())
        hold('The briefing is ready to present.',1450)
        page.goto('about:blank')
    with service(root) as url:
        ready(url)
        expect(cards.first).to_have_attribute('data-type','trend')
        expect(trend.locator('.big-value')).to_have_text('86.4%')
        expect(memo).to_contain_text(note)
        expect(page.locator('#apply')).to_be_visible()
        hold('After a service restart: layout, evidence and note restored.',1350)
        csv.write_text(original.replace('86.4','91.2'),encoding='utf8')
        review=page.get_by_role('button',name='核对新版')
        expect(review).to_be_visible(timeout=16000)
        expect(trend).to_have_count(0)
        hold('A new CSV arrived. The old metric is hidden until review.',1350)
        click(review,'Inspect the changed row before updating.')
        expect(page.locator('#proposed div')).to_have_count(1)
        expect(page.locator('#proposed')).to_contain_text('91.2')
        hold('One changed point: December now reads 91.2%.',1550)
        click('#accept','Update just this reference.')
        expect(trend.locator('.big-value')).to_have_text('91.2%')
        expect(trend).to_have_attribute('style','--span: 8;')
        expect(memo).to_contain_text(note)
        expect(cards).to_have_count(4)
        click('#present','Keep the same briefing. Show the verified update.')
        hold('91.2% verified. The human decision stays unchanged.',1950)
        page.press('body','Escape')
        expect(page.locator('#stage')).to_be_hidden()
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
        page.close()
    assert not errors,errors
    print('A15 verified: compose, evidence, note, briefing, drag, resize, restart, review and present')
    if not CHECK: movie.save(DEST)

if __name__=='__main__':
    with TemporaryDirectory(prefix='autos-a15-') as folder,sync_playwright() as driver:
        browser=driver.chromium.launch(channel='chrome')
        run(Path(folder),browser)
        browser.close()
