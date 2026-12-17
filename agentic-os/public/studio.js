'use strict';

const $ = id => document.getElementById(id);
const editor = $('editor');
const article = document.querySelector('article');
const labels = {
  control: ['Controls', '控制中心'],
  studio: ['Studio', '创作室'], back: ['← Canvas', '← 画布'], undo: ['↶ Undo', '↶ 撤销'],
  export: ['Export ▾', '导出 ▾'], drafts: ['Rediscovered', '重新发现的草稿'], tools: ['Style & sources', '风格与素材'],
  outline: ['Outline', '文章大纲'], save: ['Save edits', '保存修改'], original: ['Original', '原文'],
  body: ['Section text', '章节正文'], proposal: ['Proposal · editable', '提案 · 可编辑'],
  continue: ['Continue', '续写'], rewrite: ['Rewrite', '改写'], generate: ['Generate ↗', '生成 ↗'],
  stop: ['■ Stop · Esc', '■ 停止 · Esc'], discard: ['Discard', '放弃'], approve: ['Approve ✓', '采纳 ✓'],
  style: ['Writing sample', '写作样本'], sources: ['Source library', '素材库'], close: ['Close', '关闭'],
  loading: ['Looking for unfinished drafts…', '正在查找未完成的草稿…'],
  none: ['No unfinished drafts found.', '暂未发现未完成的草稿。'],
  choose: ['Choose a draft to begin.', '请选择要编辑的草稿。'],
  intro: ['Opening', '开篇'], saved: ['Saved', '已保存'], dirty: ['Unsaved', '未保存'],
  reviewing: ['In review', '待审阅'], section: ['Whole section', '整节'],
  selected: ['Selected', '已选'], chars: ['chars', '字'], words: ['words', '词'],
  prompt: ['What should come next?', '接下来写什么？'], revision: ['How should this read?', '你希望怎样改写？'],
  hint: ['Start writing here…', '在这里开始写作…'], working: ['Writing a proposal…', '正在生成提案…'],
  stopping: ['Stopping…', '正在停止…'], canceled: ['Generation stopped.', '已停止生成。'],
  local: ['No model connected', '未连接模型'], default: ['No sample', '不使用样本'],
  noSample: ['Use the draft’s own voice.', '沿用草稿本身的语气。'],
  samples: ['Samples', '样本'], avg: ['Avg. words', '平均词数'], sentence: ['Per sentence', '每句词数'],
  noAssets: ['No source media available.', '暂无可用素材。'], attach: ['Attach', '添加'], detach: ['Detach', '移除'],
  up: ['Move up', '上移'], down: ['Move down', '下移'], attached: ['Attached', '已添加'],
  confirm: ['Leave without saving your edits?', '放弃尚未保存的修改？'],
  saveFirst: ['Save your edits first', '请先保存修改'], error: ['Studio error', '创作室错误'],
  failed: ['Could not load Studio. Reload to retry.', '无法加载创作室，请刷新重试。'],
  approved: ['Proposal approved.', '已采纳提案。'], restored: ['Previous version restored.', '已恢复上一版本。'],
};
const translations = [
  ['Unfinished marker', '包含未完成标记'], ['Empty section', '正文为空'], ['Trailing punctuation', '结尾悬空'],
  ['No samples', '无样本'], ['Conclusion first', '结论先行'], ['No clear conclusion-first pattern', '未见明显结论式开头'],
  ['Often first person', '常用第一人称'], ['Rarely first person', '少用第一人称'],
  ['Invalid section range', '选取范围无效'], ['Failed to fetch', '无法连接服务'],
  ['Version conflict', '版本冲突'], ['Draft not found', '找不到草稿'], ['Section not found', '找不到章节'],
  ['Keep edits inside the selection','请只编辑目标选区'],
  ['Source changed. Refresh Studio.','原文件已变化，请刷新创作室。'],
  ['Writing sample changed or revoked','写作样本已变化或撤销授权'],
  ['Remove stale media before export','导出前请移除已失效的素材'],
  ['Proposal expired or superseded','提案已过期或被替代'],
  ['No change proposed. Try a more specific instruction.','提案没有变化，请尝试更明确的要求。'],
  ['Keep the outline intact. Edit section content only.','请保持大纲不变，只改写章节正文。'],
];
let zh = false;
const t = name => labels[name][Number(zh)];
const translate = value => translations.find(pair => pair.includes(value))?.[Number(zh)] ?? value;
const pad = n => String(n).padStart(2, '0');
const normalized = text => text.replace(/\r\n?/g, '\n');
let library = { drafts: [], styles: [], assets: [], ready: false };
let doc, section, proposal, request, busy = false, failed = false, mode = 'continue', profile = 'autos_studio';
let noticeTimer, clock;
const dirty = () => section && !proposal && editor.value !== normalized(section.text);
const locked = () => Boolean(request || proposal || busy);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $('message').textContent = error ? `${t('error')}: ${translate(message)}` : message;
  $('notice').hidden = false;
  if (!error) noticeTimer = setTimeout(() => $('notice').hidden = true, 2600);
}

async function api(body, download = false) {
  const csrf = document.cookie.split(/;\s*/).find(c=>c.startsWith(profile+'_csrf='))?.split('=')[1];
  const response = await fetch('/api/studio' + (download ? '/export' : ''), body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-matrix-csrf': decodeURIComponent(csrf || '') },
    body: JSON.stringify(body),
  } : {});
  profile=response.headers.get('X-Autos-Profile') || profile;
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `${response.status} ${response.statusText}`);
  }
  return download ? response.blob() : response.json();
}

function drawRail() {
  $('draftCount').textContent = pad(library.drafts.length);
  $('sectionCount').textContent = pad(doc?.sections.length || 0);
  const drafts = library.drafts.map(draft => {
    const button = el('button');
    button.dataset.draft = draft.id;
    button.title = draft.name;
    button.setAttribute('aria-current', String(doc?.id === draft.id));
    button.append(el('strong', draft.title || draft.name));
    if (draft.reasons.length) button.append(el('small', draft.reasons.map(translate).join(' · ')));
    button.onclick = () => openDraft(draft.id);
    return button;
  });
  $('drafts').replaceChildren(...drafts);
  if (!drafts.length && library.ready) $('drafts').textContent = t('none');
  $('outline').replaceChildren(...(doc?.sections || []).map((item, i) => {
    const button = el('button');
    button.dataset.section = item.id;
    button.setAttribute('aria-current', String(section === item));
    button.append(el('small', pad(i + 1)), el('span', item.title || t('intro')));
    button.onclick = () => {
      if (locked()) return;
      if (section !== item && (!dirty() || confirm(t('confirm')))) selectSection(doc, item.id);
      closePanels();
    };
    return button;
  }));
}

function drawProfile() {
  const profile = library.styles.find(style => style.id === $('style').value)?.profile;
  $('profile').replaceChildren();
  if (!profile?.samples) {
    $('profile').textContent = t('noSample');
    return;
  }
  $('profile').append(
    el('strong', translate(profile.voice)),
    el('div', `${t('samples')}: ${profile.samples} · ${t('avg')}: ${profile.avgWords}`),
    el('div', `${t('sentence')}: ${profile.avgSentence}`),
    el('p', translate(profile.lead)),
  );
}

function mediaRow(asset, index) {
  const row = el('div', null, 'media');
  row.dataset.key = asset.key;
  const icon = el('span', asset.kind === 'audio' ? '♫' : '▧', 'placeholder');
  row.append(icon);
  if (asset.url && /^\/api\/[^/]/.test(asset.url)) {
    const url = new URL(asset.url, location.origin);
    if (url.origin === location.origin && url.pathname.startsWith('/api/')) {
      const video=asset.kind==='video';
      const image = el(video?'video':'img');
      if (video) {
        image.muted=true;
        image.playsInline=true;
        image.preload='metadata';
        image.onloadedmetadata=()=>{image.currentTime=asset.start;};
      }
      image.alt = '';
      image.loading = 'lazy';
      image.onerror = () => image.replaceWith(icon);
      image.src = url.href;
      icon.replaceWith(image);
    }
  }
  const caption = el('div', null, 'caption');
  const time = asset.kind!=='image' && asset.start != null && asset.end != null ? ` · ${asset.start}–${asset.end}s` : '';
  caption.title = `${asset.label}\n${asset.source}${time}`;
  caption.append(el('strong', asset.label), el('small', `${asset.source}${time}`));
  row.append(caption);
  function control(action, glyph, blocked = false) {
    const button = el('button', glyph);
    button.dataset.action = action;
    button.dataset.blocked = String(blocked);
    button.title = `${t(action)} · ${asset.label}`;
    button.setAttribute('aria-label', button.title);
    button.onclick = () => change(action, { key: asset.key });
    row.append(button);
  }
  if (index != null) {
    control('up', '↑', index === 0);
    control('down', '↓', index === section.assets.length - 1);
    control('detach', '×');
  } else if (section?.assets.some(item => item.key === asset.key)) {
    const mark = el('span', '✓');
    mark.title = t('attached');
    row.append(mark);
  } else control('attach', '+');
  return row;
}

function render() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  document.title = `${t('studio')} · AutOS`;
  $('lang').textContent = zh ? 'EN' : '中文';
  $('editLabel').dataset.t = proposal ? 'proposal' : 'body';
  document.querySelectorAll('[data-t]').forEach(node => node.textContent = t(node.dataset.t));
  $('close').setAttribute('aria-label', t('close'));
  $('empty').hidden = Boolean(section);
  article.hidden = !section;
  $('empty').textContent = t(failed ? 'failed' : !library.ready ? 'loading' : library.drafts.length ? 'choose' : 'none');
  drawRail();
  const chosen = $('style').value;
  $('style').setAttribute('aria-label', t('style'));
  $('style').replaceChildren(new Option(t('default'), ''), ...library.styles.map(style => new Option(style.name, style.id)));
  $('style').value = chosen;
  drawProfile();
  $('sourceCount').textContent = pad(library.assets.length);
  $('sources').replaceChildren(...library.assets.map(asset => mediaRow(asset)));
  if (!library.assets.length) $('sources').textContent = t('noAssets');
  $('model').textContent = library.model || t('local');
  $('model').title = $('model').textContent;
  if (section) {
    $('version').textContent = `v${doc.version}`;
    $('filename').textContent = $('filename').title = doc.name;
    $('title').textContent = $('title').title = doc.title || doc.name;
    $('number').textContent = pad(doc.sections.indexOf(section) + 1);
    $('sectionTitle').textContent = $('sectionTitle').title = section.title || t('intro');
    $('issues').textContent = proposal ? '' : section.issues.map(translate).join(' · ');
    $('attached').replaceChildren(...section.assets.map(mediaRow));
    $('attached').hidden = Boolean(proposal);
    $('pages').classList.toggle('review', Boolean(proposal));
    $('original').hidden = $('review').hidden = !proposal;
    $('editLabel').classList.toggle('sr', !proposal);
    editor.placeholder = t('hint');
    $('engine').textContent = proposal ? `${proposal.engine} · ${proposal.elapsed} ms` : '';
  }
  sync();
}

function scope() {
  const { selectionStart: start, selectionEnd: end } = editor;
  const ranged = start !== end;
  $('scope').textContent = ranged ? `${t('selected')} · ${end - start} ${t('chars')}` : t('section');
  if (!section || !ranged) return { start: 0, end: section?.text.length || 0 };
  // Textarea offsets count CRLF as one character; the API indexes the original string.
  const raw = offset => {
    let pos = 0;
    while ((pos = section.text.indexOf('\r\n', pos)) !== -1 && pos < offset) {
      offset++;
      pos += 2;
    }
    return offset;
  };
  return { start: raw(start), end: raw(end) };
}

function reviewedText(source) {
  if (editor.value === normalized(source)) return source;
  return source.includes('\r\n') ? editor.value.replace(/\n/g, '\r\n') : editor.value;
}

function sync() {
  const pending = locked();
  const unsaved = dirty();
  const blocked = Boolean(!section || pending || unsaved);
  $('docx').disabled = $('md').disabled = blocked;
  $('undo').disabled = blocked || !doc?.canUndo;
  $('save').disabled = pending || !unsaved;
  $('save').hidden = Boolean(proposal);
  $('style').disabled = pending;
  $('generate').disabled = !library.model || blocked || (mode === 'rewrite' && !editor.value);
  $('generate').title = unsaved ? t('saveFirst') : '';
  $('discard').disabled = $('approve').disabled = busy;
  $('stop').disabled = Boolean(request?.stopping);
  $('composer').hidden = Boolean(request || proposal);
  $('progress').hidden = !request;
  $('working').textContent = t(request?.stopping ? 'stopping' : 'working');
  $('instruction').placeholder = t(mode === 'continue' ? 'prompt' : 'revision');
  $('instruction').setAttribute('aria-label', $('instruction').placeholder);
  editor.readOnly = Boolean(request || busy);
  $('saved').textContent = t(proposal ? 'reviewing' : unsaved ? 'dirty' : 'saved');
  const text = editor.value.trim();
  $('count').textContent = zh ? `${text.length} ${t('chars')}` : `${text ? text.split(/\s+/).length : 0} ${t('words')}`;
  document.querySelectorAll('#rail button').forEach(button => button.disabled = pending);
  document.querySelectorAll('.media button').forEach(button => {
    button.disabled = blocked || button.dataset.blocked === 'true';
  });
  scope();
}

function selectSection(next, id=next.focus) {
  const item = next.sections.find(s => s.id === id) || next.sections.find(s => s.issues.length) || next.sections[0];
  const switching=next.id!==doc?.id;
  if (next.id !== doc?.id || item?.id !== section?.id) $('instruction').value = '';
  doc = next;
  const draft=library.drafts.find(d=>d.id===next.id);
  if (draft) draft.reasons=[...new Set(next.sections.flatMap(s=>s.issues))];
  section = item;
  proposal = null;
  editor.value = item?.text || '';
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  render();
  if (switching) {
    $('style').value=library.styles.some(s=>s.id===next.style)?next.style:'';
    drawProfile();
  }
}

async function transact(task) {
  if (busy || request) return;
  busy = true;
  $('notice').hidden = true;
  sync();
  try { await task(); }
  catch (error) { notify(error.message, true); }
  finally { busy = false; sync(); }
}

function openDraft(id) {
  if (locked()) return;
  closePanels();
  if (doc?.id === id || (dirty() && !confirm(t('confirm')))) return;
  return transact(async () => selectSection(await api({ action: 'open', id })));
}

const identity = () => ({ id: doc.id, version: doc.version, hash: doc.hash });
function change(action, extra = {}) {
  if (locked() && !(proposal && action === 'apply')) return;
  return transact(async () => {
    const body = { action, ...identity(), ...extra };
    if (action !== 'undo') body.section = section.id;
    const next = await api(body);
    selectSection(next, section.id);
    if (action === 'apply') {
      $('instruction').value = '';
      notify(t('approved'));
    } else if (action === 'undo') notify(t('restored'));
  });
}

function highlightChange(before, after) {
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let suffix = 0;
  while (suffix < Math.min(before.length, after.length) - start &&
    before.at(-1 - suffix) === after.at(-1 - suffix)) suffix++;
  for (const area of [$('before'), editor]) {
    area.setSelectionRange(start, area.value.length - suffix);
  }
  editor.focus();
  $('before').scrollTop = editor.scrollTop;
}

async function generate() {
  if ($('generate').disabled || locked()) return;
  const job = { requestId: crypto.randomUUID(), stopping: false };
  const body = { action: 'propose', ...identity(), section: section.id, ...scope(),
    style: $('style').value, instruction: $('instruction').value, mode, requestId: job.requestId };
  request = job;
  $('notice').hidden = true;
  sync();
  const started = Date.now();
  clock = setInterval(() => {
    if (!job.stopping) $('working').textContent = `${t('working')} ${Math.floor((Date.now() - started) / 1000)}s`;
  }, 1000);
  try {
    const result = await api(body);
    if (job.stopping || request !== job) {
      await api({ action: 'discard', token: result.token });
      return;
    }
    proposal = result;
    $('before').value = result.before;
    editor.value = result.after;
    render();
  } catch (error) {
    if (!job.stopping) notify(error.message, true);
  } finally {
    if (request === job && !job.stopping) {
      clearInterval(clock);
      request = null;
      sync();
      if (proposal) highlightChange($('before').value, editor.value);
    }
  }
}

async function stop() {
  if (!request || request.stopping) return;
  request.stopping = true;
  clearInterval(clock);
  sync();
  try {
    await api({ action: 'cancel', requestId: request.requestId });
    notify(t('canceled'));
  } catch (error) { notify(error.message, true); }
  finally { request = null; sync(); }
}

function discard() {
  if (!proposal || busy) return;
  return transact(async () => {
    await api({ action: 'discard', token: proposal.token });
    selectSection(doc, section.id);
  });
}

function download(format) {
  $('export').open = false;
  return transact(async () => {
    const blob = await api({ ...identity(), format }, true);
    const link = el('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${doc.name.replace(/\.(md|markdown)$/i, '')}-v${doc.version}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  });
}

function closePanels() {
  $('rail').classList.remove('open');
  $('tools').classList.remove('open');
  $('export').open = false;
}
for (const [button, panel] of [['showDrafts', 'rail'], ['showTools', 'tools']]) {
  $(button).onclick = () => {
    const open = $(panel).classList.contains('open');
    closePanels();
    $(panel).classList.toggle('open', !open);
  };
}
document.addEventListener('click', event => {
  if (!event.target.closest('details')) $('export').open = false;
  if (event.target.closest('main')) closePanels();
});
for (const value of ['continue', 'rewrite']) {
  $(value).onclick = () => {
    $(mode).setAttribute('aria-pressed', 'false');
    mode = value;
    $(mode).setAttribute('aria-pressed', 'true');
    sync();
  };
}
$('style').onchange = drawProfile;
$('lang').onclick = () => { zh = !zh; render(); };
$('close').onclick = () => $('notice').hidden = true;
$('undo').onclick = () => change('undo');
$('save').onclick = () => change('edit', { text: reviewedText(section.text) });
$('generate').onclick = generate;
$('stop').onclick = stop;
$('discard').onclick = discard;
$('approve').onclick = () => change('apply', { token: proposal.token, text: reviewedText(proposal.after) });
$('docx').onclick = () => download('docx');
$('md').onclick = () => download('md');
editor.oninput = sync;
editor.onselect = editor.onselectionchange = editor.onkeyup = editor.onmouseup = scope;
document.addEventListener('keydown', event => {
  if (event.isComposing) return;
  if (event.key === 'Escape') {
    if (request) stop();
    else if ($('export').open || document.querySelector('aside.open')) closePanels();
    else if (proposal) discard();
    else $('notice').hidden = true;
  }
  if (event.ctrlKey || event.metaKey) {
    if (event.key.toLowerCase() === 's') { event.preventDefault(); $('save').click(); }
    if (event.key === 'Enter' && !locked()) { event.preventDefault(); generate(); }
  }
});
window.addEventListener('beforeunload', event => {
  if (dirty() || proposal || request) { event.preventDefault(); event.returnValue = ''; }
});

async function load() {
  try {
    const data = await api();
    if (!data.ready) { setTimeout(load, 900); return; }
    library = data;
    if (data.current) selectSection(data.current);
    else {
      render();
      if (data.drafts.length) await openDraft(data.drafts[0].id);
    }
  } catch (error) {
    failed = true;
    render();
    notify(error.message, true);
  }
}
render();
load();
