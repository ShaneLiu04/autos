const $ = selector => document.querySelector(selector);
const api = window.autos;
const field = $('input');
const cancelVoice=attachDictation(api,field);
const commands = new Map();
let epoch = 0;

function submit(command) {
  field.value=command;
  $('form').requestSubmit();
}

function menu(items) {
  commands.clear();
  const aside=$('aside');
  aside.replaceChildren();
  if (!items.length) {
    const hint=document.createElement('p');
    hint.textContent='选择文件后，这里会显示当前资料支持的操作。双报告支持正文对比，也可识别标准指标表。';
    aside.append(hint);
  }
  for (const {key,id,level,label,command} of items) {
    const button=document.createElement('button');
    button.dataset.command=command;
    button.dataset.id=id;
    const tier=document.createElement('em');
    tier.textContent=level;
    const shortcut=document.createElement('kbd');
    shortcut.textContent=`Alt ${key}`;
    button.append(tier,label,shortcut);
    button.onclick=()=>submit(command);
    commands.set(key,button);
    aside.append(button);
  }
}

function display(label, title, detail, lines = [],active) {
  $('#metrics').hidden=true;
  $('#metrics').replaceChildren();
  $('pre').hidden=false;
  $('label').textContent = label;
  $('h1').textContent = title;
  $('#detail').textContent = detail;
  $('pre').textContent = lines.join('\n');
  $('pre').scrollTop = 0;
  commands.forEach(btn=>btn.classList.toggle('active',btn.dataset.id===active));
}

function showComparison({rows,actions,empty,type},capability) {
  $('pre').hidden=true;
  const container=$('#metrics');
  container.hidden=false;
  container.scrollTop=0;
  const controls=document.createElement('span');
  for (const command of actions) {
    const button=document.createElement('button');
    button.textContent=command;
    button.onclick=()=>submit(command);
    controls.append(button);
  }
  controls.append(' · 15 秒内');
  $('#detail').append(controls);
  const token=epoch;
  setTimeout(()=>{
    if (epoch!==token || !controls.isConnected) return;
    const refresh=document.createElement('button');
    refresh.textContent='重新对比快照';
    refresh.onclick=()=>[...commands.values()].find(btn=>btn.dataset.id===capability)?.click();
    controls.replaceChildren(refresh);
  },15000);
  if (!rows.length) container.textContent=empty;
  for (const row of rows) {
    const item=document.createElement('details');
    const summary=document.createElement('summary');
    const badge=document.createElement('strong');
    badge.textContent=row.status;
    badge.classList.toggle('regression',row.status==='退化');
    badge.classList.toggle('unmatched',!!row.unmatched);
    summary.append(badge,row.name);
    if (type==='metric-comparison') summary.append(`　${row.before} → ${row.after}`);
    item.append(summary);
    for (const ref of row.evidence || [row]) {
      const evidence=document.createElement('div');
      const source=ref.role?`${ref.role} · ${ref.name} · `:'';
      evidence.textContent=`${source}第 ${ref.line} 行 · ${ref.raw}`;
      item.append(evidence);
    }
    container.append(item);
  }
}

function reset(title = '先选择一份资料') {
  cancelVoice();
  epoch++;
  field.value = '';
  $('#name').textContent = '尚未授权';
  $('#name').title='';
  menu([]);
  $('#forget').hidden = true;
  display('AUTOS  /  INTENT',title,'跨资料分析使用意图画布；单文件操作需选择文件。',[
    '支持 Markdown、TXT · UTF-8 · 最大 128 KiB',
    '本次授权随 Esc 返回或撤销而结束。',
    '对比两份报告：按 Ctrl Shift O，先选基线，再选当前。'
  ]);
}

async function pick(pair) {
  reset(pair?'选择基线和当前报告':'等待选择文件');
  const token = epoch;
  const {value, error} = await (pair?api.choosePair():api.choose());
  if (token !== epoch) return;
  if (!value) return reset(error || '已取消 · 未读取文件');
  $('#name').textContent = value.name;
  $('#name').title=value.name;
  menu(value.commands);
  $('#forget').hidden = false;
  if (pair) {
    field.focus();
    return submit(value.commands[0].command);
  }
  display('AUTOS  /  CONTEXT','已授权本次只读访问','选择左侧操作，或直接输入指令。',
    value.commands.map(item=>item.command));
  field.focus();
}
$('#pick').onclick=()=>pick(false);
$('#pair').onclick=()=>pick(true);

$('#forget').onclick = async () => {
  reset('已撤销授权');
  await api.clear();
};
$('#back').onclick = () => api.hide();
$('#canvas').onclick = async () => {
  cancelVoice();
  const {error} = await api.canvas(field.value.trim());
  if (error) display('AUTOS  /  CANVAS','画布不可用',error);
};
$('#tasks').onclick = async () => {
  cancelVoice();
  const {error} = await api.tasks();
  if (error) display('AUTOS  /  TASKS','任务中心不可用',error);
};
$('#quit').onclick = () => api.quit();

$('form').onsubmit = async event => {
  event.preventDefault();
  cancelVoice();
  if (/^(?:打开创作室|咔哒一下|找回草稿|继续写作|open studio|resume writing)$/i.test(field.value.trim()))
    return $('#canvas').click();
  if ($('#forget').hidden && /项目|里程碑|趋势|知识库|检索资料|视频|图片|照片|音频|录音|画面|说了什么|语音|字幕/.test(field.value))
    return $('#canvas').click();
  const token = ++epoch;
  const {value, error} = await api.run(field.value);
  if (token !== epoch) return;
  if (error) return display('AUTOS  /  INTENT',error,'未执行其他操作');
  if (value.cleared) return reset(value.summary);
  display(`${value.level}  /  ${value.label}  ·  ${value.elapsed} ms`,
    value.summary,value.method,value.lines,value.capability);
  if (['metric-comparison','section-comparison'].includes(value.surface?.type))
    showComparison(value.surface,value.capability);
};
document.addEventListener('keydown', e => {
  if (e.isComposing || e.repeat) return;
  if (e.key === 'Escape') { cancelVoice(); api.hide(); }
  else if (e.ctrlKey && e.key === 'Enter') $('#canvas').click();
  else if (e.ctrlKey && e.code === 'KeyO') $(e.shiftKey?'#pair':'#pick').click();
  else if (e.ctrlKey && e.code === 'KeyT') $('#tasks').click();
  else if (e.altKey && /^Digit[1-9]$/.test(e.code)) commands.get(Number(e.code.at(-1)))?.click();
  else if (e.ctrlKey && e.code === 'KeyD') $('#forget').click();
  else return;
  e.preventDefault();
});
api.onShow(key => {
  $('#key').textContent = key || '快捷键冲突 · 请设置 AUTOS_HOTKEY';
  field.focus();
});
api.onClear(() => reset());
reset();
