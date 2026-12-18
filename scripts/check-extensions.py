"""Import the external SDK example through a browser, not the example shortcut."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
server="""
import {createAppServer} from './agentic-os/server/index.js';
const app=createAppServer({system:true,isolated:true,desktop:true,media:process.argv[3]==='speech',craft:false,
  workspaceDir:process.argv[1],dataDir:process.argv[2],llmOptions:{offline:true}});
app.server.listen(0,'127.0.0.1',async()=>{
  await app.space.scanning;
  console.log(app.server.address().port);
});
"""
with TemporaryDirectory(prefix='autos-sdk-') as temp:
    folder=Path(temp)
    source=folder/'source'
    source.mkdir()
    doc=source/'review.md'
    doc.write_bytes((root/'sdk/examples/review.md').read_bytes())
    if '--speech' in sys.argv:
        (source/'C001.mp4').write_bytes((root/'agentic-os/media-examples/C001.mp4').read_bytes())
    proc=subprocess.Popen(['node','--input-type=module','-e',server,str(source),str(folder/'db'),
                           'speech' if '--speech' in sys.argv else 'text'],
                          cwd=root,stdout=subprocess.PIPE,text=True)
    try:
        url='http://127.0.0.1:'+str(int(proc.stdout.readline()))
        with sync_playwright() as driver:
            browser=driver.chromium.launch(channel='chrome')
            page=browser.new_page()
            page.set_default_timeout(9000)
            page.goto(url+'/extensions.html')
            expect(page.locator('#catalog')).to_contain_text('暂无')
            page.set_input_files('#file',root/'sdk/examples/follow-up.autos.json')
            expect(page.locator('#scope')).to_contain_text('notes.followup')
            page.click('#accept')
            page.select_option('#source',label='review.md')
            page.click('#grant')
            page.click('#accept')
            expect(page.locator('#run')).to_be_visible()
            page.goto(url)
            expect(page.locator('.extension-action')).to_have_text('待办事项提取')
            page.click('#language')
            expect(page.locator('#autos-dock a[href="/board.html"]')).to_have_text('Work board')
            page.keyboard.press('Control+k')
            palette=page.locator('#autos-palette')
            expect(palette).to_be_visible()
            palette.locator('input').fill('列出待办')
            expect(palette.locator('button')).to_have_count(2)
            page.keyboard.press('ArrowDown')
            page.keyboard.press('Enter')
            expect(page.locator('#output>div')).to_have_count(2)
            page.click('#pin')
            page.click('#accept')
            page.click('#surface a')
            expect(page.locator('.extension-view')).to_contain_text('回归')
            doc.write_text('# revision\n- [ ] replacement',encoding='utf8')
            expect(page.locator('article[data-type=unavailable]')).to_be_visible(timeout=12000)
            page.goto(url)
            expect(page.locator('#language')).to_have_text('中文')
            page.click('#language')
            expect(page.locator('#changed-extensions')).to_be_visible(timeout=10000)
            expect(page.locator('.extension-action')).to_have_count(0)
            page.keyboard.press('Control+k')
            palette.locator('input').fill('列出待办')
            expect(palette.locator('button')).to_have_count(1)
            page.keyboard.press('Escape')
            expect(palette).to_be_hidden()
            page.click('#changed-extensions')
            expect(page.locator('#catalog')).to_contain_text('版本变化')
            expect(page.locator('#run')).to_have_count(0)
            page.set_viewport_size({'width':390,'height':844})
            assert page.evaluate('document.body.scrollWidth<=innerWidth')
            page.click('#uninstall')
            page.click('#accept')
            expect(page.locator('#catalog')).to_contain_text('暂无')
            if '--speech' in sys.argv:
                page.set_input_files('#file',root/'sdk/examples/interview.autos.json')
                expect(page.locator('#scope')).to_contain_text('interview.locations')
                page.click('#accept')
                page.select_option('#source',label='C001.mp4')
                page.click('#grant')
                page.click('#accept')
                page.click('#run')
                expect(page.locator('#output')).to_contain_text('图书馆')
                expect(page.locator('#output')).to_contain_text('秒')
                print('Real transcript extension PASS:',page.locator('#output>div').first.inner_text())
            browser.close()
            print('SDK PASS: external file, approval, two rows, invalidation notice, mobile width and uninstall')
    finally:
        proc.terminate()
        proc.wait(timeout=10)
