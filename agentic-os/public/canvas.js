import {media,disposeMedia} from './media.js';
const $ = selector => document.querySelector(selector);
const input = $('#intent');
const detail = $('#detail');
const access = $('#access');
let state, selected, polling, saving;
let slide = 0, profile='autos_canvas';
const headers = () => {
  const cookie=profile+'_csrf=';
  return {'Content-Type':'application/json','x-matrix-csrf':
    document.cookie.split(/;\s*/).find(c=>c.startsWith(cookie))?.slice(cookie.length) || ''};
};

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function svg(tag, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

// A single continuous landscape behind both the desktop and its content.
for (let i = 0; i < 54; i++) {
  $('#waves').append(svg('path', {
    d: `M-10 ${330 + i * 5} C290 ${265 + i * 7} 390 ${550 - i} 680 ${444 + i}
        S1090 ${230 + i * 7} 1290 ${360 + i * 2}`,
    opacity: 0.25 - i * 0.004, 'stroke-width': 0.8
  }));
}
for (let i = 1; i <= 100; i++) {
  $('#sky').append(svg('circle', {
    cx: (i * 733) % 1280, cy: (i * i * 83) % 490, r: i % 5 ? 0.65 : 1.2,
    fill: '#a2eaff', opacity: (i % 9 + 1) / 14
  }));
}

async function api(path, options) {
  const response = await fetch('/api/canvas' + path, {cache: 'no-store', ...options});
  profile=response.headers.get('X-Autos-Profile') || profile;
  if (profile==='autos_system') {
    $('#board').hidden=false;
    $('header a').href='/';
    $('header a').title='AutOS Home';
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '无法读取工作空间');
  return data;
}

function dismissDetail() {
  selected = null;
  detail.close();
  $('pre').replaceChildren();
  $('#filename').textContent = '';
}

async function showEvidence(item) {
  selected = item;
  $('#month').hidden = true;
  $('#filename').textContent = item.source;
  const pre = $('pre');
  pre.textContent = '正在读取原文…';
  detail.showModal();
  try {
    const {id, hash, line} = item;
    const data = await api('/evidence?' + new URLSearchParams({id, hash, line}));
    if (selected !== item || !detail.open) return;
    const extracted = /\.(pdf|docx|xlsx)$/i.test(data.name) ? '提取文本 · ' : '';
    const freshness=data.url?` · ${data.stale?'刷新失败，离线快照':'网页快照'} ${new Date(data.lastSuccessfulAt).toLocaleString()}`:'';
    $('#filename').textContent = `${data.name} · ${extracted}第 ${data.line} 行${freshness}`;
    if (item.date) {
      $('#month').textContent = `关联 ${item.date.slice(0,7)} 的其他资料 →`;
      $('#month').hidden = false;
      $('#month').onclick = () => {
        dismissDetail();
        update({action:'month',id,hash,line});
      };
    }
    const lines = data.text.split(/\r?\n/);
    const index = data.line - 1;
    const mark = el('mark', lines[index]);
    pre.replaceChildren(lines.slice(0, index).join('\n') + (index ? '\n' : ''), mark,
      index < lines.length - 1 ? '\n' + lines.slice(index + 1).join('\n') : '');
    mark.scrollIntoView({block: 'center'});
  } catch {
    if (selected === item) pre.textContent = '原文已变化或暂时不可用，请关闭后重试。';
  }
}

function evidenceButton(item, caption) {
  const button = el('button');
  button.dataset.evidence = item.id;
  button.title = `${caption} · ${item.source} : ${item.line}`;
  button.setAttribute('aria-label', `查看原文：${button.title}`);
  button.onclick = () => showEvidence(item);
  return button;
}

const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 6});
function trend(card, {items, unit = ''}) {
  const values = items.map(item => item.value);
  const latest = values.at(-1);
  const delta = latest - values[0];
  const metric = el('div', '', 'metric');
  metric.append(el('strong', number.format(latest)), el('span', unit));
  if (items.length > 1) {
    const diff = `${delta > 0 ? '+' : ''}${number.format(delta)}${unit === '%' ? ' 个百分点' : unit}`;
    metric.append(el('small', `较首期 ${diff}`));
  }
  const viewport = el('div', '', 'viewport');
  const plot = el('div', '', 'plot');
  plot.style.minWidth = `${items.length * 70}px`;
  const chart = svg('svg', {viewBox: '0 0 1000 100', preserveAspectRatio: 'none', 'aria-hidden': true});
  const gradient = svg('linearGradient', {id: `area-${$('#sections').childElementCount}`, x2: 0, y2: 1});
  gradient.append(svg('stop', {offset: 0, 'stop-color': '#43eace', 'stop-opacity': .34}),
    svg('stop', {offset: 1, 'stop-color': '#48afff', 'stop-opacity': .02}));
  chart.append(gradient);
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const points = items.map((item, i) => {
    const x = (i + .5) / items.length * 100;
    const y = range ? 85 - (item.value - min) / range * 70 : 50;
    const value = number.format(item.value);
    const button = evidenceButton(item, `${item.label} ${value}${unit}`);
    button.style.left = `${x}%`;
    button.style.setProperty('--y', `${y}%`);
    button.append(el('b', value), el('i'), el('span', item.label));
    plot.append(button);
    return `${x * 10},${y}`;
  });
  const inset = 500 / items.length;
  chart.append(svg('polygon', {points: `${inset},100 ${points.join(' ')} ${1000 - inset},100`, fill: `url(#${gradient.id})`}),
    svg('polyline', {points: points.join(' '), fill: 'none', stroke: '#68f4db', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke'}));
  plot.prepend(chart);
  viewport.append(plot);
  card.append(metric, viewport);
}

function rows(card, section) {
  const list = el('div', '', 'rows');
  for (const item of section.items) {
    const button = evidenceButton(item, item.label);
    if (section.type === 'timeline') button.append(el('time', item.date));
    button.append(el('span', item.label));
    if (section.type === 'evidence') button.append(el('small', `${item.source} : ${item.line}`));
    if (item.url) button.append(el('small',item.stale?'离线旧快照':'网页快照'));
    button.append(el('b', '↗'));
    list.append(button);
  }
  card.append(list);
}

const components = new Map([['trend', trend], ['timeline', rows], ['evidence', rows], ['media',media]]);

function renderSurface(surface) {
  const grid = $('#sections');
  const oldFocus = document.activeElement;
  const buttons = () => [...grid.querySelectorAll('[data-evidence]')];
  const index = buttons().indexOf(oldFocus);
  const scroll = [...grid.querySelectorAll('.rows,.viewport')].map(node => [node.scrollLeft, node.scrollTop]);
  const top = window.scrollY;
  disposeMedia();
  grid.replaceChildren();
  $('#welcome').hidden = !!surface;
  $('#surface').hidden = !surface;
  document.body.classList.toggle('active', !!surface);
  const brief = surface?.mode==='brief';
  document.body.classList.toggle('brief',brief);
  $('#export').hidden = !brief || !surface.sections.length;
  $('#outline').hidden = !brief;
  $('#outline').replaceChildren();
  input.placeholder = surface ? '继续调整画布，或输入新的意图…' : '说出你的意图…';
  if (!surface) return;
  $('#title').textContent = surface.title;
  $('#context').textContent = `${surface.level}  ·  ${surface.layoutSource==='model'?'模型编排':'规则编排'}  ·  ${surface.intent}`;
  if (brief) {
    slide = Math.min(slide, Math.max(0,surface.sections.length-1));
    surface.sections.forEach((section,index)=>{
      const tab=el('button',`${index+1}　${section.title}`);
      tab.setAttribute('aria-pressed',String(index===slide));
      tab.onclick=()=>{slide=index;renderSurface(surface);};
      $('#outline').append(tab);
    });
  } else slide=0;
  for (const section of brief?surface.sections.slice(slide,slide+1):surface.sections) {
    const render = components.get(section.type);
    if (!render) continue;
    const card = el('section');
    card.dataset.type = section.type;
    card.append(el('h2', section.title));
    if (section.items.length) render(card, section);
    else card.append(el('p', '暂无可用资料'));
    grid.append(card);
  }
  if (!grid.children.length) grid.append(el('p', '暂无匹配内容，请调整意图或检查数据源。'));
  grid.querySelectorAll('.rows,.viewport').forEach((node, i) => node.scrollTo(...(scroll[i] || [0, 0])));
  if (index >= 0) (buttons().find(node => node.title === oldFocus.title) || buttons()[index] || input).focus({preventScroll: true});
  window.scrollTo(0, top);
}

function renderSources({sources}) {
  $('#count').textContent = `${sources.filter(s => s.allowed).length}/${sources.length}`;
  const files = $('#files');
  const focus = document.activeElement.dataset.source;
  const top = files.scrollTop;
  files.replaceChildren();
  for (const source of sources) {
    const button = el('button');
    button.dataset.source = source.id;
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-checked', String(source.allowed));
    button.append(el('span', source.name), el('small', [source.kind,...(source.warnings || [])].join(' · ')), el('i'));
    button.onclick = () => update({action: 'access', id: source.id, allowed: !source.allowed});
    files.append(button);
    if (focus === source.id) button.focus({preventScroll: true});
  }
  files.scrollTop = top;
  if (!sources.length) files.append(el('p', '尚未发现本地资料'));
}

function render(next) {
  if (selected && (![...next.sources,...next.web].some(s => s.id === selected.id && s.allowed) ||
      !next.surface?.sections.some(section => section.items.some(item =>
        item.id === selected.id && item.hash === selected.hash && item.line === selected.line &&
        item.lastSuccessfulAt===selected.lastSuccessfulAt && item.stale===selected.stale)))) {
    dismissDetail();
  }
  if (JSON.stringify(next.surface) !== JSON.stringify(state?.surface)) renderSurface(next.surface);
  $('#suggestion').textContent=`分析${next.projects[0] || ''}项目过去半年的进展`;
  if (next.media) {
    const {indexed,total,scenes,cues,degraded}=next.media;
    $('#clips').hidden=false;
    $('#clips').textContent=`已引用 ${next.clips.length}`;
    $('#clips').disabled=!next.clips.length;
    const presets=$('#presets').children;
    if (!next.projects.length || profile!=='autos_system') presets[0].textContent='寻找海边的灯塔照片';
    presets[1].textContent='树林里的视频说了什么';
    presets[3].textContent=profile==='autos_system'?'恢复全景':'语音：图书馆';
    $('#welcome p').textContent='记得画面，或曾经听到的一句话？';
    $('#sync').textContent=`媒体 ${indexed}/${total} · ${scenes} 段画面 · ${cues} 条转写`+
      (degraded?` · ${degraded} 项降级`:'');
  }
  if (!state || JSON.stringify(next.sources) !== JSON.stringify(state.sources)) renderSources(next);
  $('#folderCount').textContent=next.folders.length;
  $('#saved').replaceChildren();
  for (const folder of next.folders) {
    const row=el('div');
    const open=el('button',folder.name);
    open.dataset.folder=folder.id;
    open.onclick=()=>{
      $('#library').close();
      update({action:'recall',id:folder.id});
    };
    const remove=el('button','移除');
    remove.onclick=()=>update({action:'forget',id:folder.id});
    row.append(open,remove);
    $('#saved').append(row);
  }
  if (!next.folders.length) $('#saved').append(el('p','在画布中选择「固定为语义目录」即可保存。'));
  $('#stats').textContent = `${next.media?'本地媒体 · ':''}${next.stats.engine} · 已索引 ${next.stats.indexed} · 变更 ${next.stats.changed}`;
  const time = new Date().toLocaleTimeString('zh-CN', {hour12: false});
  if (!next.media) $('#sync').textContent = `${next.stats.changed ? `${next.stats.changed} 项变更 · ` : ''}已同步 ${time}`;
  state = next;
}

async function update(command) {
  if (saving) {
    if (saving.action!=='ask' || !['ask','stop','reset','access'].includes(command?.action)) return;
    saving.controller.abort();
  }
  if (!command && polling) return;
  const controller = new AbortController();
  const error = access.open ? $('#accessError') : $('#message');
  if (command) {
    saving = {action:command.action,controller};
    if (command.action==='ask') error.textContent='正在查找 · Esc 停止，或直接输入新的要求';
    else error.textContent='';
    polling?.abort();
  } else polling = controller;
  const draft = input.value;
  const timeout = setTimeout(() => controller.abort(), command?.action==='access' ? 310000 : 45000);
  try {
    const next = await api('', {
      signal: controller.signal,
      ...(command && {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(command)
      })
    });
    if (controller.signal.aborted) return;
    if (command) error.textContent=command.action==='stop'?'已停止 · 保留上一次画布':'';
    if (command || next.version !== state?.version || document.body.classList.contains('offline')) render(next);
    if (command?.action==='pin') $('#library').showModal();
    if (command?.action==='cite') $('#message').textContent='引用已保存 · 可继续查找或生成汇报稿';
    document.body.classList.remove('offline');
    if (command && command.action !== 'access') {
      if (command.intent === draft.trim() && input.value === draft) input.value = '';
      input.focus({preventScroll: true});
      window.scrollTo(0, 0);
    }
  } catch (err) {
    if (command && saving?.controller!==controller) return;
    if (command) error.textContent = err.message || '操作失败，请重试';
    else if (!saving) {
      document.body.classList.add('offline');
      $('#sync').textContent = '同步中断 · 正在重连';
    }
  } finally {
    clearTimeout(timeout);
    if (command && saving?.controller===controller) saving=null;
    if (polling===controller) polling=null;
  }
}

document.addEventListener('keydown',event=>{
  if (event.key!=='Escape' || event.isComposing || document.querySelector('dialog[open]')) return;
  if (saving?.action==='ask') return void update({action:'stop'});
  if (recognition) return recognition.abort();
  const player=document.querySelector('.am-stage video,.am-stage audio');
  if (player && !player.paused) player.pause();
});

$('#studio').onclick=()=>location.assign('/studio.html');
$('#board').onclick=()=>location.assign('/board.html');
$('#control').onclick=()=>location.assign('/control.html');
$('#sources').onclick = () => {
  $('#accessError').textContent = '';
  access.showModal();
};
$('#access button').onclick = () => access.close();
$('#detail button').onclick = dismissDetail;
detail.oncancel = dismissDetail;
$('#pin').onclick=()=>update({action:'pin'});
$('#folders').onclick=()=>$('#library').showModal();
$('#library button').onclick=()=>$('#library').close();
$('#export').onclick=async ()=>{
  const control=$('#export');
  control.disabled=true;
  $('#message').textContent='';
  try {
    const response=await fetch('/api/canvas/brief',{method:'POST',headers:headers(),
      body:JSON.stringify({version:state.version})});
    if (!response.ok) throw new Error((await response.json()).error);
    const a=el('a');
    a.href=URL.createObjectURL(await response.blob());
    a.download='AutOS.pptx';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),3000);
    $('#message').textContent='已生成可编辑汇报稿 · 包含来源、行号和版本摘要';
  } catch (err) {
    $('#message').textContent=err.message;
  } finally { control.disabled=false; }
};
$('#reset').onclick = () => update({action: 'reset'});
$('#clips').onclick = () => update({action:'ask',intent:'查看引用'});
window.addEventListener('autos-timeline',({detail:{id,hash}})=>update({action:'timeline',id,hash}));
window.addEventListener('autos-cite', ({detail})=>{
  const {id,hash,start,end,basis,key}=detail;
  if (key) update({action:'uncite',key});
  else update({action:'cite',id,hash,start,end,basis});
});
let recognition;
$('#dictate').onclick = async () => {
  if (recognition) return recognition.stop();
  const button = $('#dictate');
  const message = $('#message');
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const unavailable = '未检测到设备端中文听写。可用系统听写或键盘输入，未启用云端识别。';
  button.disabled=true;
  try {
    if (!Speech?.available || !('processLocally' in Speech.prototype) ||
        await Speech.available({langs:['zh-CN'],processLocally:true})!=='available') {
      message.textContent=unavailable;
      return;
    }
    const draft=input.value;
    const speech=new Speech();
    speech.lang='zh-CN';
    speech.processLocally=true;
    speech.interimResults=true;
    speech.onresult=e=>{
      if (speech===recognition) input.value=(draft+e.results[0][0].transcript).slice(0,240);
    };
    speech.onerror=()=>{message.textContent='未能完成听写，请检查本机语言包和麦克风许可。';};
    speech.onend=()=>{
      button.setAttribute('aria-pressed','false');
      if (message.textContent.startsWith('正在听写')) message.textContent='请核对意图后按回车执行';
      recognition=null;
      input.focus();
    };
    speech.start();
    recognition=speech;
    button.setAttribute('aria-pressed','true');
    message.textContent='正在听写 · 再按一次停止';
  } catch { message.textContent=unavailable; }
  finally { button.disabled=false; }
};
$('form').onsubmit = event => {
  event.preventDefault();
  if (recognition) return recognition.stop();
  if (/^(?:打开创作室|咔哒一下|找回草稿|继续写作|open studio|resume writing)$/i.test(input.value.trim())) {
    location.assign('/studio.html');
    return;
  }
  if (input.value.trim()) update({action: 'ask', intent: input.value.trim()});
};
for (const button of $('#presets').children) {
  button.onclick = () => update({action: 'ask', intent: button.textContent});
}
async function acceptIntent() {
  const intent = new URLSearchParams(location.hash.slice(1)).get('intent');
  if (intent) history.replaceState(null,'',location.pathname);
  if (intent && !state) await update();
  return update(intent ? {action:'ask',intent} : null);
}
window.addEventListener('hashchange',acceptIntent);
acceptIntent().then(()=>{if(location.hash==='#sources') $('#sources').click();});
setInterval(update, 1500);
