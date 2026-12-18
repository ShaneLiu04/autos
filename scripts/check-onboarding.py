"""Exercise the bilingual README walkthrough in an isolated system workspace."""
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
import subprocess
from playwright.sync_api import sync_playwright,expect

root=Path(__file__).resolve().parents[1]
service="""
import {createAppServer} from './agentic-os/server/index.js';
const app=createAppServer({system:true,isolated:true,desktop:process.argv[3]==='native',media:false,
  workspaceDir:process.argv[1],dataDir:process.argv[2],llmOptions:{offline:true}});
app.server.listen(0,'127.0.0.1',async()=>{
  await app.space.scanning;
  console.log(app.server.address().port);
});
"""
def check(browser,profile):
    with TemporaryDirectory(prefix='autos-onboarding-') as tmp:
        workspace=Path(tmp)/'source'
        shutil.copytree(root/'agentic-os/canvas-examples',workspace)
        proc=subprocess.Popen(['node','--input-type=module','-e',service,str(workspace),str(Path(tmp)/'data'),profile],
                              cwd=root,stdout=subprocess.PIPE,text=True)
        try:
            url='http://127.0.0.1:'+str(int(proc.stdout.readline()))
            page=browser.new_page(viewport={'width':1280,'height':760})
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.set_default_timeout(10000)
            page.goto(url)
            if profile=='native':
                page.click('#language')
            expect(page.locator('#autos-dock')).to_have_count(int(profile=='native'))
            page.locator('#suggestions button',has_text='Review Xingzhou' if profile=='native' else '复盘星舟项目').click()
            point=page.locator('[data-type=trend] [data-evidence][title*="69.8"]').first
            point.click()
            expect(page.locator('#detail mark')).to_contain_text('69.8')
            page.keyboard.press('Escape')
            page.keyboard.press('Control+k')
            palette=page.locator('#autos-palette')
            expect(palette).to_be_visible()
            palette.locator('button',has_text='Work board' if profile=='native' else '工作画布').click()
            page.once('dialog',lambda dialog:dialog.accept())
            page.click('#collect')
            page.locator('.series button',has_text='69.8').first.click()
            page.locator('.trace-link').first.click()
            expect(page.locator('.fact[aria-pressed=true]')).to_contain_text('69.8')
            page.locator('.fact.related',has_text='长文档召回退化').click()
            page.fill('#decision','复核长文档召回')
            page.click('#save')
            expect(page.locator('#detail h2')).to_have_text('复核长文档召回')
            page.keyboard.press('Control+k')
            palette.locator('input').fill('工作画布')
            page.keyboard.press('Enter')
            page.click('#new')
            page.fill('#body','Review complete')
            page.click('#save')
            expect(page.locator('#cards')).to_contain_text('Review complete')
            page.fill('#intent','brief')
            page.press('#intent','Enter')
            expect(page.locator('[data-mode=brief]')).to_have_attribute('aria-pressed','true')
            page.click('#present')
            page.keyboard.press('Escape')
            expect(page.locator('#stage')).to_be_hidden()
            page.goto(url)
            page.set_viewport_size({'width':390,'height':844})
            page.keyboard.press('Control+k')
            expect(palette).to_be_visible()
            assert page.evaluate('document.body.scrollWidth<=innerWidth')
            assert not errors,errors
            page.close()
            print(profile,'PASS: Home, 69.8% CSV evidence, palette, board, history, briefing and mobile width')
        finally:
            proc.terminate()
            proc.wait(timeout=10)

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome')
    for profile in ('native','web'):
        check(browser,profile)
    browser.close()
