const $ = selector => document.querySelector(selector);
const api = window.autos;
const field = $('input');
const cancelVoice=attachDictation(api,field);
const commands = new Map();
let epoch = 0;
let picture=false;
let pictureQuery=null;
field.addEventListener('input',()=>{
  if (!picture || pictureQuery===null || field.value.trim()===pictureQuery) return;
  pictureQuery=null;
  epoch++;
  display('AUTOS  /  VISION','核对新的描述','按回车重新匹配，图片仍仅限本次使用。');
});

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
const toBoard=$('#to-board');
const visualQuery=$('#visual-query');
visualQuery.hidden=!api.boardDraft;
toBoard.hidden=!api.boardDraft;
let transferring=false;
function sending(value) {
  transferring=value;
  for (const source of sources) source.readOnly=value;
  previewSize();
}
fromWindow.hidden=!api.readWindowSelection;
let importing=null;
function stopImport() {
  if (!importing) return;
  importing=null;
  api.cancelWindowSelection();
}
function dismissPreview() {
  if (transferring) {
    api.cancelBoardDraft();
    sending(false);
  }
  stopImport();
  if (preview.open) preview.close();
  for (const source of sources) source.value='';
  $('#selection-info').textContent='';
  $('#accept').disabled=true;
}

function reset(title = '说出目标，或选择本次资料') {
  picture=false;
  pictureQuery=null;
  field.placeholder='输入意图，例如：分析星舟项目过去半年的进展';
  dismissPreview();
  cancelVoice();
  epoch++;
  field.value = '';
  $('#name').textContent = '尚未授权';
  $('#name').title='';
  menu([]);
  $('#forget').hidden = true;
  display('AUTOS  /  INTENT',title,'按住 F8 听写，核对文字后按回车。Esc 清除临时授权。',
    api.boardDraft?[
      '能力中心　 /　运行能力：检查检索质量',
      '工作画布　 /　证据与时间　 /　控制中心',
      'Ctrl I 选择图片　 ·　Ctrl Shift V 导入选区'
    ]:[
      '支持 Markdown、TXT · UTF-8 · 最大 128 KiB',
      'Ctrl I 选择图片　 ·　Ctrl Shift V 导入选区',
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
$('#picture').hidden=!api.image;
$('#picture').onclick=async()=>{
  reset('等待选择图片');
  const token=epoch;
  const {value,error}=await api.image();
  if (epoch!==token) return;
  if (!value) return reset(error||'已取消图片授权');
  picture=true;
  $('aside').replaceChildren();
  const img=document.createElement('img');
  img.alt='本次选择的图片';
  img.src=value.image;
  $('aside').append(img);
  $('#name').textContent=value.name;
  $('#forget').hidden=false;
  display('AUTOS  /  VISION','用一句话核对这张图','按住 F8 说出画面描述，核对文字后按回车。',[
    '本地 CLIP · 仅本次图片与描述',
    '没有自动截图，不写入长期索引。'
  ]);
  field.placeholder='描述画面，例如：海边的灯塔';
  field.focus();
};

function previewSize() {
  const bytes=sources.map(source=>new TextEncoder().encode(source.value).length);
  const invalid=sources.some((source,i)=>bytes[i]>131072 || source.value.includes('\0') ||
    ((i===0 || bytes[i]>0) && !source.value.trim()));
  $('#selection-info').textContent=bytes.some(n=>n>131072)?'单段超过 128 KiB，请缩短文本':
    `A · ${bytes[0]} 字节　 B · ${bytes[1]} 字节`;
  $('#accept').disabled=invalid || !!importing || transferring;
  toBoard.disabled=$('#accept').disabled || !!bytes[1] || sources[0].value.length>4000;
  visualQuery.disabled=toBoard.disabled || sources[0].value.length>80 || /[\r\n]/.test(sources[0].value);
  fromWindow.disabled=!!importing || transferring || sources.every(source=>source.value);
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
visualQuery.onclick=()=>{
  if (!preview.open || visualQuery.disabled) return;
  const query=sources[0].value.trim();
  dismissPreview();
  field.value='订阅画面：'+query;
  field.focus();
  display('AUTOS  /  DISCOVERY','核对画面描述','回车后选择本地目录和关联文档。确认前不开始订阅。');
};
toBoard.onclick=async()=>{
  if (!preview.open || toBoard.disabled) return;
  const token=++epoch;
  sending(true);
  $('#selection-info').textContent='正在打开本地工作画布…';
  const {error}=await api.boardDraft(sources[0].value);
  if (token!==epoch || !preview.open) return;
  sending(false);
  if (error) $('#selection-info').textContent=error;
};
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
if (api.onGoals) {
  const goals=$('#goals');
  goals.hidden=false;
  const activity=$('#activity');
  activity.hidden=false;
  activity.onclick=async()=>{
    cancelVoice();
    const {error}=await api.canvas('主动发现');
    if (error) display('AUTOS / ACTIVITY','主动发现不可用',error);
  };
  api.onGoals((count,discoveries)=>{
    activity.textContent=discoveries?`新片段 · ${discoveries}`:'主动发现';
    goals.textContent=count?`待审草稿 · ${count}`:'持续意图';
    goals.classList.toggle('pending',!!count);
  });
  goals.onclick=async()=>{
    cancelVoice();
    const {error}=await api.canvas('持续意图');
    if (error) display('AUTOS / GOALS','持续意图不可用',error);
  };
}

$('form').onsubmit = async event => {
  event.preventDefault();
  cancelVoice();
  if (picture) {
    if (/^(?:stop|取消|停止|撤销授权)[。.!！]?$/i.test(field.value.trim())) return $('#forget').click();
    const token=++epoch;
    const text=field.value.trim();
    pictureQuery=text;
    display('AUTOS  /  VISION','正在本地核对…',text);
    const {value,error}=await api.matchImage(text);
    if (epoch!==token || field.value.trim()!==text) return;
    if (error) return display('AUTOS  /  VISION','无法匹配',error);
    display('AUTOS  /  VISION',`图文相似度 ${value.score.toFixed(3)}`,text,[
      '候选场景：'+value.labels.join(' · '),
      '余弦相似度不是识别概率，也不是开放式问答。',
      '可继续更换描述；Esc 清除本次图片。'
    ]);
    if (api.onGoals && text.length<=80) {
      const watch=document.createElement('button');
      watch.textContent='用这段描述预览订阅';
      watch.title='只带入已核对的文字，不传图片；另行确认目录和文档。';
      watch.onclick=async()=>{
        if (epoch!==token||field.value.trim()!==text) return;
        cancelVoice();
        const {error}=await api.canvas('订阅画面：'+text);
        if (error && epoch===token) display('AUTOS  /  VISION','无法打开订阅',error);
      };
      $('#detail').append(watch);
    }
    return;
  }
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
  else if (e.ctrlKey && e.code === 'KeyI') $('#picture').click();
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
