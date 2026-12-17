"""Real controller and browser, temporary workspace, no recording or personal files."""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]


@contextmanager
def service(directory):
    env={k:v for k,v in os.environ.items() if not k.startswith(('AGENTICOS_', 'AUTOS_', 'OPENAI_', 'OLLAMA_'))}
    env.update(PORT='0',AGENTICOS_WORKSPACE=str(directory/'notes'),AGENTICOS_DATA=str(directory/'state'),
               AUTOS_EXPORT_DIR=str(directory/'output'),AUTOS_WEB_URLS='["https://www.example.com/"]')
    child=subprocess.Popen(['node','agentic-os/server/index.js','--system'],cwd=ROOT,env=env,
                           stdout=subprocess.PIPE,text=True,encoding='utf8')
    try:
        line=child.stdout.readline()
        assert 'http://127.0.0.1:' in line,line
        yield line.split()[-1]
    finally:
        child.terminate()
        child.wait(timeout=8)


def run(folder,browser):
    output=folder/'output'
    source=folder/'notes'
    output.mkdir()
    source.mkdir()
    docs={'summary.md':'# 云杉项目\n2026-01-04 原型验收\n\n小组已核对交付版本。',
          'followup.md':'# 云杉项目\n2026-01-12 第二轮验证\n\nTODO\n## 行程\n会议\n## 预算\n- 住宿：1800 元',
          'table.csv':'项目,日期,命中率(%)\n云杉,2026-01,60\n云杉,2026-02,80'}
    for name,text in docs.items():
        (source/name).write_text(text,encoding='utf8',newline='\n')
    errors=[]
    with service(folder) as url:
        page=browser.new_page(viewport={'width':1280,'height':800})
        page.set_default_timeout(15000)
        page.on('dialog',lambda d:d.accept())
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url)
        expect(page.locator('#status')).to_have_text('本地服务在线')
        page.locator('a[href="/autos.html"]').click()
        page.get_by_role('button',name='followup.md').click()
        expect(page.locator('#total')).to_have_text('¥1,800')
        page.get_by_role('link',name='返回桌面').click()
        page.locator('#intent').fill('分析云杉项目进展')
        page.locator('#intent').press('Enter')
        expect(page.locator('.metric strong')).to_have_text('80',timeout=20000)
        field=page.locator('#intent')
        for _ in range(2):
            field.fill('分析云杉项目进展')
            field.press('Enter')
            expect(field).to_have_value('',timeout=20000)
            expect(page.locator('.metric strong')).to_have_text('80')
        page.locator('#pin').click()
        expect(page.locator('[data-folder]')).to_have_count(1)
        page.keyboard.press('Escape')
        page.locator('#control').click()
        check=page.locator('[data-document]')
        expect(check).to_have_count(2)
        for i in range(2):
            check.nth(i).check()
        page.locator('#formats [value=docx]').check()
        page.locator('#preview').click()
        expect(page.locator('#reject')).to_be_enabled()
        expect(page.locator('#approve')).to_be_disabled()
        page.locator('#reject').click()
        expect(page.locator('#notice')).to_contain_text('rejected')
        assert not list(output.iterdir())
        page.locator('#grant').click()
        expect(page.locator('#permission')).to_have_text('Access granted')
        page.locator('#preview').click()
        expect(page.locator('#approve')).to_be_enabled()
        page.locator('#approve').click()
        expect(page.locator('#notice')).to_contain_text('Files written: 4')
        files=sorted(output.iterdir())
        assert len(files)==4
        for file in files:
            if file.suffix=='.docx':
                with ZipFile(file) as package:
                    assert package.testzip() is None
                    assert '云杉项目' in package.read('word/document.xml').decode()
            else:
                assert file.read_text(encoding='utf8') in docs.values()
        page.locator('#revoke').click()
        expect(page.locator('#permission')).to_have_text('Writes blocked')
        page.locator('#preview').click()
        expect(page.locator('#reject')).to_be_enabled()
        expect(page.locator('#approve')).to_be_disabled()
        assert files==sorted(output.iterdir())
        with page.expect_download() as download:
            page.locator('#audit').click()
        records=[json.loads(line) for line in download.value.path().read_text(encoding='utf8').splitlines()]
        assert {'rejected','granted','accepted','written','revoked'} <= {entry['outcome'] for entry in records}
        assert '小组已核对' not in str(records)
        expect(page.locator('#layout')).to_contain_text('hit')
        page.locator('#first').select_option('timeline')
        expect(page.locator('#refresh')).to_be_enabled()
        page.locator('#lang').click()
        expect(page.locator('#approve')).to_have_text('批准并写入')
        page.set_viewport_size({'width':390,'height':844})
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
        page.close()
    with service(folder) as url:
        page=browser.new_page()
        page.on('dialog',lambda d:d.accept())
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.goto(url)
        page.locator('#resume').click()
        expect(page.locator('[data-type]').first).to_have_attribute('data-type','timeline')
        page.locator('#control').click()
        expect(page.locator('#first')).to_have_value('timeline')
        expect(page.locator('#permission')).to_have_text('Writes blocked')
        page.locator('#forget').click()
        expect(page.locator('#first')).to_have_value('auto')
        page.goto(url+'/canvas.html')
        expect(page.locator('#count')).to_have_text('3/3')
        expect(page.locator('#folderCount')).to_have_text('0')
        expect(page.locator('#welcome')).to_be_visible()
        page.close()
    assert all((source/name).read_text(encoding='utf8')==text for name,text in docs.items())
    assert not errors,errors
    print('PASS: cold/warm, preview, reject, approve 4 files, revoke, ledger, Chinese UI, mobile, restart, forget')


if __name__=='__main__':
    (ROOT/'build').mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT/'build') as tmp,sync_playwright() as p:
        browser=p.chromium.launch(channel=os.getenv('AUTOS_BROWSER','chrome'),
                                  args=['--disable-gpu','--renderer-process-limit=1'])
        try:
            run(Path(tmp),browser)
        finally:
            browser.close()
