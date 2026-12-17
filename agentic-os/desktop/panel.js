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
  for (const {key,id,level,label,command,prompt} of items) {
    const button=document.createElement('button');
    button.dataset.command=command;
    button.dataset.id=id;
    const tier=document.createElement('em');
    tier.textContent=level;
    const shortcut=document.createElement('kbd');
    shortcut.textContent=`Alt ${key}`;
    button.append(tier,label,shortcut);
    button.onclick=()=>{
      if (!prompt) return submit(command);
      cancelVoice();
      field.value=command;
      field.focus();
      field.setSelectionRange(command.length,command.length);
    };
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

const preview=$('#preview');
const sources=[$('#source-a'),$('#source-b')];
const fromWindow=$('#import-window');
fromWindow.hidden=!api.readWindowSelection;
let importing=null;
function stopImport() {
  if (!importing) return;
  importing=null;
  api.cancelWindowSelection();
}
function dismissPreview() {
  stopImport();
  if (preview.open) preview.close();
  for (const source of sources) source.value='';
  $('#selection-info').textContent='';
  $('#accept').disabled=true;
}

function reset(title = '先选择一份资料') {
  dismissPreview();
  cancelVoice();
  epoch++;
  field.value = '';
  $('#name').textContent = '尚未授权';
  $('#name').title='';
  menu([]);
  $('#forget').hidden = true;
  display('AUTOS  /  INTENT',title,'Ctrl Shift V 打开临时选区，手动粘贴一段或两段文本。',[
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
  presentGrant(value,pair);
}
function presentGrant(value,pair) {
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

function previewSize() {
  const bytes=sources.map(source=>new TextEncoder().encode(source.value).length);
  const invalid=sources.some((source,i)=>bytes[i]>131072 || source.value.includes('\0') ||
    ((i===0 || bytes[i]>0) && !source.value.trim()));
  $('#selection-info').textContent=bytes.some(n=>n>131072)?'单段超过 128 KiB，请缩短文本':
    `A · ${bytes[0]} 字节　 B · ${bytes[1]} 字节`;
  $('#accept').disabled=invalid || !!importing;
  fromWindow.disabled=!!importing || sources.every(source=>source.value);
  $('#accept').textContent=bytes[1]?'仅本次对比':'仅本次使用';
}
sources.forEach(source=>source.oninput=()=>{
  stopImport();
  previewSize();
});
fromWindow.onclick=async()=>{
  const target=sources.find(source=>!source.value);
  if (!preview.open || importing || !target) return;
  const request=importing={};
  previewSize();
  $('#selection-info').textContent='正在读取上一窗口的选区…';
  try {
    const {value,error}=await api.readWindowSelection();
    if (importing!==request) return;
    if (error || !value) throw new Error();
    importing=null;
    target.value=value;
    previewSize();
    target.focus();
    $('#selection-info').textContent=`已导入选区 ${target===sources[0]?'A':'B'} · 核对后再确认`;
  } catch {
    if (importing!==request) return;
    importing=null;
    previewSize();
    $('#selection-info').textContent='选区不可用，请手动粘贴或重新唤起面板';
  }
};
window.addEventListener('blur',()=>{
  if (importing) {
    stopImport();
    previewSize();
    $('#selection-info').textContent='导入已取消，已有内容已保留';
  }
});
$('#selection').onclick=()=>{
  reset();
  api.clear();
  previewSize();
  preview.showModal();
};
preview.oncancel=event=>{
  event.preventDefault();
  dismissPreview();
};
$('#discard').onclick=dismissPreview;
$('#accept').onclick=async()=>{
  if (!preview.open || $('#accept').disabled) return;
  const parts=sources.map(source=>source.value).filter(Boolean);
  const token=++epoch;
  dismissPreview();
  const {value,error}=await api.useSelection(parts);
  if (token!==epoch) return;
  if (!value) return reset(error || '未授权选区');
  presentGrant(value,parts.length===2);
};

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
  if (preview.open || e.isComposing || e.repeat) return;
  if (e.key === 'Escape') { cancelVoice(); api.hide(); }
  else if (e.ctrlKey && e.key === 'Enter') $('#canvas').click();
  else if (e.ctrlKey && e.code === 'KeyO') $(e.shiftKey?'#pair':'#pick').click();
  else if (e.ctrlKey && e.shiftKey && e.code==='KeyV') $('#selection').click();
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
