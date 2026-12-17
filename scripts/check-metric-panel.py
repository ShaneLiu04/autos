"""Exercise the real panel + DesktopContext in Chrome, substituting only Electron IPC."""
from pathlib import Path
import json
import subprocess
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
bridge = """
import {DesktopContext} from './agentic-os/desktop/context.js';
import {createInterface} from 'node:readline';
const ctx=new DesktopContext();
for await (const line of createInterface({input:process.stdin})) {
  const [op,text]=JSON.parse(line);
  try {
    const value=op==='choose'?ctx.select('docs/metrics-example.md'):
      op==='pair'?ctx.selectPair('docs/metrics-baseline.md','docs/metrics-current.md'):
      op==='text'?ctx.selectText(text):
      op==='run'?await ctx.run(text):ctx.clear();
    console.log(JSON.stringify({value:['choose','pair','text'].includes(op)?{name:value,commands:ctx.commands()}:value}));
  } catch(e) { console.log(JSON.stringify({error:e.message})); }
}
"""

with sync_playwright() as driver, subprocess.Popen(
    ['node', '--input-type=module', '-e', bridge], cwd=root, text=True,
    encoding='utf-8', stdin=subprocess.PIPE, stdout=subprocess.PIPE
) as node:
    def invoke(op, text=None):
        node.stdin.write(json.dumps([op, text]) + '\n')
        node.stdin.flush()
        return json.loads(node.stdout.readline())

    browser = driver.chromium.launch(channel='chrome')
    page = browser.new_page(viewport={'width': 850, 'height': 518})
    page.set_default_timeout(5000)
    page.expose_function('invoke', invoke)
    page.add_init_script("""window.autos={
      choose:()=>invoke('choose'),choosePair:()=>invoke('pair'),run:text=>invoke('run',text),
      useSelection:parts=>invoke('text',parts),
      readWindowSelection:()=>new Promise(resolve=>window.deliverSelection=resolve),
      cancelWindowSelection:()=>{window.cancelledImport=true;},
      clear:()=>invoke('clear'),onShow(){},onClear(){}
    }""")
    page.goto((root / 'agentic-os/desktop/panel.html').as_uri())
    page.click('#pick')
    expect(page.locator('#name')).to_have_text('metrics-example.md')
    page.keyboard.press('Alt+4')
    rows = page.locator('#metrics details')
    expect(rows).to_have_count(4)
    page.click('#detail button')
    expect(rows).to_have_count(2)
    rows.first.locator('summary').click()
    expect(rows.first.locator('div')).to_contain_text('第 7 行')
    expect(rows.first.locator('div')).to_contain_text('180 | 225')
    page.click('#detail button')
    expect(rows).to_have_count(4)
    page.click('#forget')
    expect(rows).to_have_count(0)
    expect(page.locator('#name')).to_have_text('尚未授权')
    page.keyboard.press('Control+Shift+O')
    expect(rows).to_have_count(7)
    expect(page.locator('h1')).to_contain_text('2 项退化 · 3 项待核对')
    expect(page.locator('[data-command="打开文件"]')).to_have_count(0)
    page.get_by_text('只看退化项', exact=True).click()
    expect(rows).to_have_count(2)
    rows.first.locator('summary').click()
    expect(rows.first.locator('div')).to_have_count(2)
    expect(rows.first).to_contain_text('基线 · metrics-baseline.md · 第 5 行')
    expect(rows.first).to_contain_text('当前 · metrics-current.md · 第 8 行')
    page.get_by_text('只看待核对', exact=True).click()
    expect(rows).to_have_count(3)
    expect(rows.first).to_contain_text('单位不同')
    page.get_by_text('全部指标', exact=True).click()
    expect(rows).to_have_count(7)
    page.keyboard.press('Alt+5')
    expect(page.locator('h1')).to_contain_text('组正文')
    expect(page.locator('aside .active')).to_contain_text('对比正文')
    expect(rows).to_have_count(3)
    decision=rows.filter(has_text='发布决定')
    decision.locator('summary').click()
    expect(decision).to_contain_text('按原计划扩大试点范围')
    expect(decision).to_contain_text('暂停扩大试点')
    page.get_by_text('全部章节', exact=True).click()
    expect(rows).to_have_count(4)
    expect(rows.filter(has_text='测试环境')).to_contain_text('未变')
    page.keyboard.press('Alt+4')
    expect(rows).to_have_count(7)
    assert page.evaluate('document.body.scrollWidth <= innerWidth')
    page.click('#forget')
    expect(rows).to_have_count(0)
    expect(page.locator('aside button')).to_have_count(0)
    assert 'metrics-current' not in page.locator('body').inner_html()
    page.keyboard.press('Control+Shift+V')
    expect(page.locator('#preview')).to_be_visible()
    page.click('#import-window')
    expect(page.locator('#accept')).to_be_disabled()
    page.fill('#source-a','手动输入')
    assert page.evaluate('window.cancelledImport')
    page.evaluate("window.deliverSelection({value:'迟到的内容'})")
    expect(page.locator('#source-a')).to_have_value('手动输入')
    page.click('#import-window')
    page.evaluate("window.deliverSelection({value:'只进入预览'})")
    expect(page.locator('#source-b')).to_have_value('只进入预览')
    expect(page.locator('aside button')).to_have_count(0)
    page.click('#discard')
    page.click('#selection')
    page.click('#import-window')
    page.click('#discard')
    page.click('#selection')
    page.evaluate("window.deliverSelection({value:'已取消的内容'})")
    expect(page.locator('#source-a')).to_have_value('')
    page.click('#import-window')
    page.evaluate("window.deliverSelection({error:'无法访问'})")
    expect(page.locator('#selection-info')).to_contain_text('手动粘贴')
    page.fill('#source-a','中'*44000)
    expect(page.locator('#accept')).to_be_disabled()
    page.keyboard.press('Escape')
    expect(page.locator('#preview')).to_be_hidden()
    expect(page.locator('#source-a')).to_have_value('')
    page.click('#selection')
    page.fill('#source-a','会议\n对比指标')
    page.click('#accept')
    page.click('[data-id="file.find"]')
    expect(page.locator('input')).to_have_value('查找 ')
    page.keyboard.insert_text('会议')
    page.keyboard.press('Enter')
    expect(page.locator('pre')).to_have_text('1 · 会议')
    page.click('#selection')
    for name,value in [('a',180),('b',225)]:
        page.fill('#source-'+name,f'指标\t数值\t单位\t优化方向\n首屏\t{value}\tms\t越低越好')
    page.click('#accept')
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text('退化')
    rows.first.locator('summary').click()
    expect(rows.first).to_contain_text('选区 B · 第 2 行')
    page.click('#forget')
    expect(rows).to_have_count(0)
    browser.close()
    print('Panel PASS: file, pair, selection preview, cancel, literal search, spreadsheet evidence and revoke')
