"""Rebuild the README artwork. The two languages share geometry and status labels."""
import argparse
import base64
from html import escape
from io import BytesIO
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / "docs/assets"
ART.mkdir(parents=True, exist_ok=True)
(ROOT / "build").mkdir(exist_ok=True)
ink, muted, line = "#122c43", "#425d72", "#c6d6e2"
teal, blue, amber = "#006b63", "#2859a5", "#98500a"
FONT = "Segoe UI, Microsoft YaHei, Noto Sans CJK SC, PingFang SC, sans-serif"


def logo():
    return '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96" role="img" aria-label="AutOS">
<rect width="96" height="96" rx="25" fill="#0b2336"/>
<path d="M12 75 43 18h14L26 75Z" fill="#75efdb"/>
<path d="m42 75 16-30 24 30H66l-6-8-4 8Z" fill="#f4fcff"/>
<circle cx="73" cy="26" r="6" fill="#ff9c81"/></svg>'''


class Diagram:
    def __init__(self, zh, number, title, subtitle, height):
        self.zh = zh
        self.parts = [f'''<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="{height}" viewBox="0 0 1200 {height}"
 role="img" aria-labelledby="title desc" font-family="{FONT}">
<title id="title">{escape(self.tr(title))}</title>
<desc id="desc">{escape(self.tr(subtitle))}</desc>
<defs><marker id="arrow" orient="auto-start-reverse" markerWidth="8" markerHeight="8" refX="6" refY="4">
<path d="M1 1 6 4 1 7" fill="none" stroke="#4b7185" stroke-width="1.4"/></marker></defs>''']
        self.rect(0, 0, 1200, height, "#f3f7fa", "none", 24)
        self.rect(32, 32, 54, 54, ink, "none", 14)
        self.text(59, 68, number, 24, "#7ef3db", 700)
        self.text(108, 55, title, 31, ink, 700, "start")
        self.text(108, 85, subtitle, 19, muted, 400, "start")

    def tr(self, label):
        return label[int(self.zh)] if isinstance(label, tuple) else label

    def text(self, x, y, value, size=20, color=ink, weight=400, anchor="middle", width=1130):
        self.parts.append(f'<text x="{x}" y="{y}" font-size="{size}" fill="{color}" '
                          f'font-weight="{weight}" text-anchor="{anchor}" data-limit="{width}">'
                          f'{escape(self.tr(value))}</text>')

    def rect(self, x, y, w, h, fill="#fff", stroke=line, radius=14, dashed=False):
        dash = ' stroke-dasharray="7 5"' if dashed else ''
        self.parts.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" '
                          f'fill="{fill}" stroke="{stroke}" stroke-width="1.6"{dash}/>')

    def edge(self, path, both=False):
        back = ' marker-start="url(#arrow)"' if both else ''
        self.parts.append(f'<path d="{path}" fill="none" stroke="#4b7185" stroke-width="2.4" '
                          f'marker-end="url(#arrow)"{back}/>')

    def card(self, x, y, w, h, title, rows, color=teal, planned=False):
        self.rect(x, y, w, h, "#fff8eb" if planned else "#fff", "#d29b54" if planned else line, 15, planned)
        cy = y + (h - 28 * len(rows)) / 2
        self.text(x+w/2, cy+7, title, 23, color, 700, width=w-20)
        for n, row in enumerate(rows):
            self.text(x+w/2, cy+39+n*28, row, 19, muted, width=w-18)

    def group(self, y, title):
        self.text(34, y, title, 18, blue, 700, "start")

    def write(self, name):
        target = ART / f"{name}{'.zh-CN' if self.zh else ''}.svg"
        target.write_text('\n'.join(self.parts+['</svg>'])+'\n',encoding="utf8")
        return target


def architecture(zh):
    d=Diagram(zh,"01",("AutOS  /  Runtime architecture","AutOS  /  系统运行架构"),
              ("From an instruction to a reviewable change, with the source still intact.",
               "从用户意图到可审阅的变更，原始资料保持不变。"),804)
    d.card(32,119,336,90,("Intent bar","统一意图入口"),[("Hotkey · Text · Local dictation¹","全局快捷键 · 文字 · 本地听写¹")])
    d.card(832,119,336,90,("Dynamic surface","动态内容空间"),[("Canvas · Timeline · Studio","画布 · 时间轴 · 创作室")])
    d.edge("M200 209 V252")
    d.edge("M1000 252 V209")
    d.edge("M832 164 H600 V252")
    d.text(600,148,("Review · Correct · Stop","审阅 · 纠正 · 停止"),19,muted,600)
    d.card(32,254,336,162,("Intent Runtime","意图运行时"),[
        ("Resolve scope and follow-ups","解析范围与上下文"),
        ("Rules → routing → planning","规则 → 分流 → 规划"),
        ("Supersede stale requests","新指令取代过期请求")],blue)
    d.card(432,254,336,162,("Agent Runtime","执行运行时"),[
        ("Select tools and plan steps","能力选择与任务编排"),
        ("Pause for approval","等待用户确认"),
        ("Track jobs and outcomes","跟踪任务与交付结果")],blue)
    d.card(832,254,336,162,("Surface Runtime","界面运行时"),[
        ("Bind data to components","数据绑定与组件装配"),
        ("Inspect evidence and edits","回查证据与变更"),
        ("Export Word · PPTX · Markdown","导出 Word · PPTX · Markdown")],blue)
    d.edge("M368 335 H430")
    d.edge("M768 335 H830")
    d.edge("M200 418 V480",True)
    d.edge("M504 418 V451 H424 V480",True)
    d.edge("M692 418 V480",True)
    d.edge("M1000 418 V480",True)
    d.card(32,482,492,142,("Content Runtime","内容运行时"),[
        ("Index · extract · verify source versions","索引 · 解析 · 核验来源版本"),
        ("Files · images · speech · timed clips","文件 · 图片 · 语音 · 时间片段")])
    d.card(550,482,284,142,("Local inference","本地推理"),[
        ("Qwen · CLIP · Whisper","写作 · 图文检索 · 转写"),
        ("Optional CPU workers","可选 CPU 工作进程")])
    d.card(860,482,308,142,("Saved state","持久状态"),[
        ("Queries · Layouts · Revisions","查询 · 布局 · 修订"),
        ("SQLite per workspace","按工作区保存至 SQLite")])
    d.rect(32,654,1136,84,ink,"none")
    d.text(600,688,("Trust & control","信任与控制"),23,"#84f0db",700)
    d.text(600,718,("Source grants    /    Version checks    /    Explicit approval    /    Event history",
                    "来源授权　 /　 版本复核　 /　 人工审批　 /　 事件记录"),20,"#eff9ff")
    d.text(34,778,("¹ Requires supported local speech recognition. Arrows show logical flows, not separate OS processes.",
                   "¹ 听写需本机支持。箭头表示逻辑交互，模块不一定是独立的操作系统进程。"),17,muted,400,"start")
    return d.write("runtime")


def content(zh):
    d=Diagram(zh,"02",("AutOS  /  Content lifecycle","AutOS  /  内容认知与缓存生命周期"),
              ("A saved question follows new data. A citation points to an exact version.",
               "语义目录跟随资料更新，证据引用锁定确切版本。"),798)
    d.group(133,("QUERY TIME    /    Answer from the current workspace","前台 · 查询时　 /　 按当前工作区与权限组织内容"))
    cards=[
        (("Intent","用户意图"),[("Question or correction","提问或纠正"),("Scope and time range","项目与时间范围")]),
        (("Retrieve","检索与关联"),[("Terms + vectors","词项与向量召回"),("Rank candidate facts","排序候选事实")]),
        (("Verify","回查原文"),[("Permission + digest","复核权限与摘要"),("Line or time range","定位行号或时间段")]),
        (("Compose","组织与交付"),[("Charts · Clips · Drafts","图表 · 片段 · 草稿"),("Review and export","审阅后导出")])]
    for i,(title,rows) in enumerate(cards):
        x=32+i*296
        d.card(x,153,248,126,title,rows,blue)
        if i: d.edge(f"M{x-48} 216 H{x-2}")
    d.edge("M452 339 V281")
    d.edge("M748 339 V281")
    d.edge("M1044 281 V339",True)
    d.rect(32,340,850,188,"#e2f4f0","#acd9d1")
    d.text(58,375,("Content store   /   SQLite","工作区内容索引   /   SQLite"),22,teal,700,"start")
    for x,title,rows in [
        (48,("Index","检索索引"),[("FTS5 · Embeddings","FTS5 · 向量"),("Model signature","模型签名")]),
        (327,("Knowledge","结构化知识"),[("Summaries · Metrics","摘要 · 指标"),("Dates · Relations","日期 · 关联")]),
        (606,("Provenance","证据来源"),[("SHA-256 · File ID","SHA-256 · 文件标识"),("Lines · Timestamps","原行 · 时间码")])]:
        d.card(x,393,260,119,title,rows)
    d.card(920,340,248,188,("Work history","工作记忆"),[
        ("Saved intents","固定的意图"),("Draft revisions","文稿修订"),("Task decisions","任务审批记录")])
    d.group(570,("IDLE TIME    /    Reuse unchanged work","后台 · 空闲时　 /　 复用未变更资料的处理结果"))
    d.card(32,590,248,126,("Sources","原始资料"),[
        ("Authorized files","已授权文件"),("Text · Media · Tables","文本 · 媒体 · 表格")])
    d.card(328,590,248,126,("Refresh","增量更新"),[
        ("Decode changed files","解析发生变化的资料"),("Rebuild affected rows","重建受影响的记录")])
    d.card(624,590,248,126,("Invalidate","失效处理"),[
        ("Deletion · Revocation","删除 · 撤销权限"),("Drop stale references","移除旧引用")])
    d.card(920,590,248,126,("Writer KV · opt-in","写作 KV · 按需启用"),[
        ("Exact token prefix","精确前缀复用"),("RAM only · 120 s idle","内存驻留 · 空闲 120 秒")],amber)
    d.edge("M280 653 H326")
    d.edge("M576 653 H622")
    d.edge("M452 590 V530")
    d.edge("M748 590 V530")
    d.text(34,766,("Refreshing an index does not train a model. Exported copies are outside the workspace.",
                   "更新索引不等于训练模型。已导出的副本不会随工作区撤权而自动收回。"),18,muted,400,"start")
    return d.write("content")


def screenshot(name,index):
    with Image.open(ROOT/f"docs/demos/{name}.gif") as gif:
        gif.seek(index)
        buf=BytesIO()
        gif.convert('RGB').crop((0,0,1280,666)).save(buf,"PNG")
        return "data:image/png;base64,"+base64.b64encode(buf.getvalue()).decode()


def hero(page):
    # Only actual product frames. The desktop chrome and background frame the montage.
    html='''<style>
      body{margin:0;background:#081b2c}main{height:560px;width:1600px;position:relative;overflow:hidden;
      background:radial-gradient(ellipse at 75% 10%,#1f626b,transparent 58%),radial-gradient(ellipse at 20% 80%,#263e66,transparent 46%),#0a1d31}
      figure{margin:0;position:absolute;background:#172c40;border:1px solid #abbfd259;
      padding:0 4px 4px;box-shadow:0 15px 58px #0008;border-radius:17px;overflow:hidden}
      div{font:500 14px/32px "Segoe UI",sans-serif;color:#d6f3fe;padding-left:10px}
      span{color:#80ecda;letter-spacing:4px;margin-right:14px}
      img{display:block;width:100%;border-radius:0 0 12px 12px}
    </style><main>'''
    for file,index,title,x,y,w,angle in [
        ('04-sources',13,'Canvas',24,52,780,-4),
        ('06-writing',6,'Studio',803,51,760,4),
        ('05-media',58,'Media',385,73,820,0)]:
        html+=f'''<figure style="width:{w}px;left:{x}px;top:{y}px;transform:rotate({angle}deg)">
          <div><span>●●●</span>AutOS &nbsp; / &nbsp; {title}</div>
          <img src="{screenshot(file,index)}"></figure>'''
    page.goto('about:blank')
    page.set_content(html+'</main>')
    page.locator('main').screenshot(path=ART/'hero.png')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',default='chrome')
    parser.add_argument('--diagrams-only',action='store_true')
    args=parser.parse_args()
    (ART/'autos.svg').write_text(logo()+'\n',encoding='utf8')
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel=args.browser,args=['--disable-gpu'])
        page=browser.new_page(viewport={'width':1600,'height':900})
        for zh in [False,True]:
            for diagram in [architecture(zh),content(zh)]:
                page.goto(diagram.as_uri())
                overflow=page.evaluate('''[...document.querySelectorAll("text")].filter(t=>
                   t.getComputedTextLength()>Number(t.dataset.limit) ||
                   t.getBBox().x<0 || t.getBBox().x+t.getBBox().width>1200).map(t=>t.textContent)''')
                if overflow:
                    raise ValueError(f"{diagram.name}: {overflow}")
                page.locator('svg').first.screenshot(path=ROOT/'build'/f'{diagram.stem}.png')
        if not args.diagrams_only:
            hero(page)
        browser.close()
