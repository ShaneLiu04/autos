"""A15 smoke test: real temporary system service, browser, optional Electron handoff."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
server = """
import {createAppServer} from './agentic-os/server/index.js';
const app=createAppServer({system:true,isolated:true,craft:process.argv[3]==='yes',
  dataDir:process.argv[1],workspaceDir:process.argv[2],llmOptions:{offline:true}});
app.server.listen(0,'127.0.0.1',async()=>{
  await app.space.scan();
  console.log(app.server.address().port);
});
"""
with TemporaryDirectory(prefix='autos-board-') as temp:
    folder=Path(temp)
    source=folder/'source'
    source.mkdir()
    (source/'report.md').write_text('# 星舟项目\n发布决定：先复核首屏延迟。',encoding='utf8')
    (source/'metrics.csv').write_text('项目,日期,首屏延迟(ms)\n星舟,2026-09,180\n星舟,2026-10,225\n',encoding='utf8')
    (source/'P001.jpg').write_bytes((root/'agentic-os/media-examples/P001.jpg').read_bytes())
    craft='--craft' in sys.argv
    if craft:
        (source/'trip.md').write_text('# Travel\n## 行程\n走路\n## 预算\n- 住宿：1800 元',encoding='utf8')
    child=subprocess.Popen(['node','--input-type=module','-e',server,str(folder/'data'),str(source),'yes' if craft else 'no'],
                           cwd=root,stdout=subprocess.PIPE,text=True)
    try:
        port=str(int(child.stdout.readline()))
        url=f'http://127.0.0.1:{port}'
        if '--electron' in sys.argv:
            subprocess.run(['node','agentic-os/node_modules/electron/cli.js','scripts/check-board-electron.mjs','--system'],
                           cwd=root,env={**os.environ,'AUTOS_SYSTEM_PORT':port,'AUTOS_BOARD_TEST_PROFILE':str(folder/'profile')},
                           check=True,timeout=35)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel='chrome')
            page=browser.new_context().new_page()
            page.set_default_timeout(6000)
            page.goto(url)
            def post(route,body):
                return page.evaluate("""async ([route,body])=>{
                  const csrf=document.cookie.split(/;\\s*/).find(c=>c.startsWith('autos_system_csrf=')).split('=')[1];
                  const res=await fetch('/api/'+route,{method:'POST',body:JSON.stringify(body),
                     headers:{'Content-Type':'application/json','x-matrix-csrf':csrf}});
                  if(!res.ok)throw new Error(await res.text());
                  return res.json();
                }""",[route,body])
            result=post('canvas',{'action':'ask','intent':'文件名：P001'})
            assert result['media']['indexed']==1, result['media']
            shot=result['surface']['sections'][0]['items'][0]
            post('canvas',{**shot,'action':'cite'})
            page.click('a[href="/board.html"]')
            page.click('#choices [data-type="trend"]')
            expect(page.locator('#cards pre')).to_contain_text('225')
            page.locator('.series button').first.click()
            expect(page.locator('#cards pre')).to_contain_text('180')
            page.locator('#choices button',has_text='report.md').click()
            expect(page.locator('#cards')).to_contain_text('先复核')
            page.click('#new')
            page.fill('#body','待检查 <b>文字</b>')
            page.click('#save')
            note=page.locator('article[data-type="note"]')
            expect(note).to_contain_text('<b>文字</b>')
            note.get_by_text('上移').click()
            expect(page.locator('#cards article').nth(1)).to_have_attribute('data-type','note')
            page.reload()
            expect(note).to_contain_text('待检查')
            note.get_by_text('编辑').click()
            page.fill('#body','已核对')
            page.click('#save')
            expect(note).to_contain_text('已核对')
            page.click('#choices [data-type="media"]')
            assert page.locator('#cards img').evaluate('async img=>{await img.decode();return img.naturalWidth}')>0
            if craft:
                revision=post('workspace',{'action':'open','file':'trip.md'})['view']
                post('tasks',{'action':'submit','key':page.evaluate('crypto.randomUUID()'),
                              'file':'trip.md','version':revision['version'],'cap':1700})
                page.click('#reload')
                page.click('#choices [data-type="task"]')
                task=page.locator('article[data-type="task"]')
                expect(task).to_contain_text('等待审批',timeout=30000)
                job=page.evaluate("fetch('/api/tasks').then(r=>r.json()).then(d=>d.jobs[0])")
                review=page.context.new_page()
                review.goto(url+task.locator('a').get_attribute('href'))
                expect(review.locator('#detail')).to_contain_text(job['craftId'])
                review.goto(url+'/tasks.html#job=missing')
                review.reload()
                expect(review.locator('#detail')).to_contain_text('此任务当前不可用')
                review.close()
                post('tasks',{'action':'reject','id':job['id'],'craftId':job['craftId']})
                expect(task).to_contain_text('已拒绝',timeout=30000)
                print('Java PASS: five card types, approval and rejection state updates')
            page.set_viewport_size({'width':390,'height':844})
            assert page.evaluate('document.body.scrollWidth<=innerWidth')
            for item in ('document','trend'):
                page.locator(f'article[data-type="{item}"]').get_by_text('移除').click()
                expect(page.locator(f'article[data-type="{item}"]')).to_have_count(0)
            post('canvas',{'action':'ask','intent':'分析星舟项目进展'})
            page.click('#reload')
            page.once('dialog',lambda dialog: dialog.accept())
            page.click('#collect')
            expect(page.locator('article[data-type="trend"]')).to_have_count(1)
            expect(page.locator('article[data-type="document"]')).to_have_count(1)
            browser.close()
            print('Browser PASS: trend evidence, document, notes, order, reload, edit, 390px, remove')
    finally:
        child.terminate()
        child.wait(timeout=10)
