const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
const staticLabels = all('[data-zh]').map(node => [node, node.textContent]);
let zh = false;
const t = (en, cn) => zh ? cn : en;
const localTime = value => new Date(value).toLocaleString(t('en-US', 'zh-CN'));
const number = value => value == null ? '—' : value.toLocaleString(t('en-US', 'zh-CN'));

let profile = 'autos_studio';
let state, updated, review, noticeTimer;
let revision = 0;
let busy = false;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function request(body) {
  const cookie = document.cookie.split(/;\s*/).find(c => c.startsWith(profile + '_csrf='));
  const response = await fetch('/api/control', body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-matrix-csrf': decodeURIComponent(cookie?.split('=')[1] || '') },
    body: JSON.stringify(body),
  } : { cache: 'no-store' });
  profile = response.headers.get('X-Autos-Profile') || profile;
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${response.status}`);
  }
  return body?.action === 'audit' ? response.blob() : response.json();
}

function notify(message, error = false) {
  clearTimeout(noticeTimer);
  $('notice').classList.toggle('error', error);
  $('notice').textContent = message;
  if (!error) noticeTimer = setTimeout(() => $('notice').textContent = '', 5500);
}

function download(blob) {
  const link = element('a');
  link.download = 'autos-activity-ledger.jsonl';
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

const selected = () => all('[data-document]:checked').map(input => input.value);
const formats = () => all('#formats input:checked').map(input => input.value);

function invalidate() {
  revision++;
  review = null;
  renderReview();
}

function renderReview() {
  const count = selected().length;
  $('count').textContent = `${count} / 20 ${t('selected', '已选')}`;
  for (const input of all('[data-document]')) input.disabled = !input.checked && count >= 20;
  $('preview').disabled = !state?.directory || !count || !formats().length;
  $('reject').disabled = !review;
  $('approve').disabled = !review || !state?.granted;
  $('manifest').replaceChildren();
  $('expiry').textContent = '';
  if (!review) {
    $('hint').textContent = t('Select up to 20 drafts and at least one format. Previewing writes no files and needs no grant.',
      '选择最多 20 篇草稿和至少一种格式。预览无需授权，不会写入文件。');
    return;
  }
  $('expiry').textContent = `${t('Expires', '失效时间')} ${localTime(review.expires)}`;
  $('manifest').append(element('small', `${t('Batch', '批次')} · ${review.batch}`), element('bdi', review.directory));
  for (const doc of review.documents) {
    const details = element('details');
    details.append(element('summary', `${doc.name} · v${doc.version}`), element('small', doc.hash));
    $('manifest').append(details);
  }
  $('manifest').append(element('p', `${review.files.length} ${t('output files', '个输出文件')}`));
  for (const file of review.files) $('manifest').append(element('bdi', file));
  $('hint').textContent = state.granted
    ? t('Existing files are never replaced. Changing the selection cancels this review.', '不会覆盖已有文件。更改选择将取消本次预览。')
    : t('Grant access to the folder above before approving.', '请先授权上方目录，再批准写入。');
}

function renderExports() {
  const { directory, granted, documents } = state;
  $('directory').textContent = directory || t('No usable directory', '没有可用目录');
  $('permission').textContent = granted ? t('Access granted', '已授权') : t('Writes blocked', '禁止写入');
  $('permission').classList.toggle('active', granted);
  $('grant').disabled = !directory || granted;
  // A missing directory can still have a stored grant.
  $('revoke').disabled = !!directory && !granted;
  const checked = new Set(selected());
  $('drafts').replaceChildren();
  if (!documents.length) $('drafts').append(element('p', t('No eligible Markdown drafts.', '暂无可导出的 Markdown 草稿。')));
  for (const doc of documents) {
    const input = element('input');
    input.type = 'checkbox';
    input.dataset.document = input.value = doc.id;
    input.checked = checked.has(doc.id);
    const label = element('label');
    label.append(input, element('bdi', doc.name), element('small', `v${doc.version}`));
    $('drafts').append(label);
  }
  renderReview();
}

function metrics(id, values) {
  $(id).replaceChildren(...values.map(([label, value]) => {
    const item = element('div');
    item.append(element('dt', label), element('dd', number(value)));
    return item;
  }));
}

function renderMemory() {
  const { preferences, folders, clips, styles, content, viewer, writer, last } = state.cache;
  $('first').value = preferences.first;
  metrics('personal', [[t('Pinned folders', '置顶文件夹'), folders], [t('Citations', '引用'), clips], [t('Styles', '写作风格'), styles]]);
  for (const [id, label, cache] of [['content', t('Content', '内容'), content], ['viewer', t('Views', '视图'), viewer]]) {
    metrics(id + '-stats', [[label, cache.entries], [t('Hits', '命中'), cache.hits], [t('Misses', '未命中'), cache.misses]]);
  }
  const hit = value => value ? t('hit', '命中') : t('miss', '未命中');
  $('layout').textContent = `${t('Content invalidations', '内容失效次数')}: ${number(content.invalidations)} · ` +
    (last ? `${t('Last view', '上次视图')}: ${number(last.elapsedMs)} ms · ${number(last.layoutCalls)} ${t('layout calls', '次布局')} · ${hit(last.viewerHit)}`
      : t('No view measured yet', '暂无视图记录'));
  $('writer-state').textContent = [
    writer.enabled ? t('Reuse on', '复用已开启') : t('Reuse off', '复用已关闭'),
    writer.resident ? t('Resident', '进程驻留') : t('Not resident', '进程未驻留'),
  ].join(' · ');
  metrics('writer-stats', [
    [t('Calls', '调用'), writer.calls], [t('Hits', '命中'), writer.hits], [t('Tokens reused', '复用 token'), writer.reusedTokens],
    [t('Input tokens', '输入 token'), writer.inputTokens], [t('Output tokens', '输出 token'), writer.outputTokens],
    [t('Last reuse', '上次复用'), writer.last?.reusedTokens],
  ]);
  $('generation').textContent = writer.last
    ? `${t('Last generation', '上次生成')}: ${number(writer.last.elapsedMs)} ms · ${hit(writer.last.hit)}`
    : t('No recent generation', '暂无最近生成记录');
}

function renderWeb() {
  const pages = $('pages');
  pages.replaceChildren();
  $('allowed').textContent = `${state.web.filter(page => page.allowed).length} / ${state.web.length} ${t('approved', '已授权')}`;
  if (!state.web.length) pages.append(element('article', t('No public URLs configured at startup.', '启动时未配置公开网址。')));
  for (const page of state.web) {
    const row = element('article', null, 'row');
    const info = element('div', null, 'grow');
    const time = page.lastSuccessfulAt || page.updatedAt;
    info.append(element('bdi', page.url), element('small', page.allowed ? t('Approved', '已授权') : t('Not approved', '未授权')));
    if (time) {
      const minutes = Math.max(0, Math.floor((updated - Date.parse(time)) / 60000));
      const age = minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / 1440)} d`;
      info.append(element('p', `${t('Last fetched', '上次获取')} ${localTime(time)} · ${t('Snapshot age', '快照年龄')} ${age}`));
    } else info.append(element('p', t('No offline copy', '无离线快照')));
    if (page.stale) info.append(element('p', t('Refresh failed · using previous offline copy', '刷新失败 · 正在使用旧的离线快照'), 'warning'));
    if (page.error) info.append(element('p', page.error, 'warning'));
    const actions = element('div', null, 'actions');
    const labels = { enable: t('Approve & fetch', '批准并获取'), refresh: t('Refresh', '刷新'), revoke: t('Revoke', '撤销') };
    for (const operation of page.allowed ? ['refresh', 'revoke'] : ['enable']) {
      const button = element('button', labels[operation], operation === 'revoke' ? 'danger' : '');
      button.onclick = () => {
        if (operation !== 'refresh' && !confirm(`${labels[operation]}?\n\n${page.url}`)) return;
        run({ action: 'web', id: page.id, operation });
      };
      actions.append(button);
    }
    row.append(info, actions);
    pages.append(row);
  }
}

function renderLedger() {
  const names = { preview: '预览', grant: '授权', revoke: '撤销', reject: '拒绝', approve: '批准', write: '写入', audit: '下载记录',
    'web-source':'网页资料','local-source':'本地资料','forget-personalization':'清除个性化数据',
    cleared:'已清除',fetched:'已获取',failed:'失败',
    ready: '就绪', granted: '已授权', revoked: '已撤销', rejected: '已拒绝', written: '已写入', exported: '已导出', denied: '已阻止' };
  const translate = value => zh && Object.hasOwn(names, value) ? names[value] : value;
  $('events').replaceChildren();
  if (!state.events.length) $('events').append(element('p', t('No recorded actions yet.', '暂无操作记录。')));
  for (const event of state.events) {
    const details = element('details');
    const summary = element('summary', `${translate(event.action)} · ${translate(event.outcome)}`, event.outcome === 'denied' ? 'warning' : '');
    summary.append(element('small', localTime(event.time)));
    details.append(summary, element('bdi', JSON.stringify(event, null, 2)));
    $('events').append(details);
  }
}

function render() {
  $('controls').disabled = busy || !state;
  $('controls').hidden = !state && !busy;
  $('refresh').disabled = $('lang').disabled = busy;
  $('status').textContent = busy ? t('Working…', '处理中…') : state
    ? `${t('Updated', '更新于')} ${localTime(updated)}` : t('Status unavailable', '状态不可用');
  if (busy || !state) return;
  renderExports();
  renderMemory();
  renderWeb();
  renderLedger();
  markSection();
}

// Serialize commands. Never retry a publication, even if the response was lost.
async function run(body) {
  if (busy) return;
  const action = body?.action;
  if (action !== 'grant') invalidate();
  const start = revision;
  busy = true;
  notify('');
  render();
  let result, error;
  if (body) {
    try {
      result = await request(body);
      if (action === 'audit') download(result);
    } catch (e) {
      invalidate();
      error = e.message;
      if (action === 'approve') error += t(' Check the folder and ledger before trying again.', ' 重试前请检查目录和导出记录。');
    }
  }
  try {
    state = await request();
    updated = Date.now();
    if (action === 'preview' && start === revision && result) review = result;
    if (review && (review.expires <= updated || review.directory !== state.directory ||
      review.documents.some(doc => !state.documents.some(d => d.id === doc.id && d.version === doc.version && d.hash === doc.hash)))) {
      invalidate();
      error = t('Review expired or drafts changed. Preview again.', '预览已过期或草稿已更改，请重新预览。');
    }
  } catch {
    state = null;
    invalidate();
    error = [error, t('Could not refresh status. Controls are paused.', '无法刷新状态，操作已暂停。')].filter(Boolean).join(' ');
  }
  busy = false;
  render();
  const receipt = action === 'approve' && result
    ? `${t('Files written', '已写入文件')}: ${result.files.length} · ${number(result.bytes)} B · ${result.directory}` : '';
  if (error) notify([receipt, error].filter(Boolean).join(' · '), true);
  else if (result?.error) notify(result.error, true);
  else if (receipt) notify(receipt);
  else if (action === 'reject') notify(t('Batch rejected. No files written.', '批次已拒绝，未写入文件。'));
  else if (action === 'preview' && review) $('review').scrollIntoView({ block: 'nearest' });
  else if (body) notify(t('Status updated.', '状态已更新。'));
}

$('lang').onclick = () => {
  zh = !zh;
  document.documentElement.lang = t('en', 'zh-CN');
  for (const [node, en] of staticLabels) node.textContent = t(en, node.dataset.zh);
  render();
};
$('refresh').onclick = () => run();
$('drafts').onchange = $('formats').onchange = invalidate;
$('preview').onclick = () => run({ action: 'preview', ids: selected(), formats: formats() });
$('first').onchange = () => run({ action: 'preference', first: $('first').value });
for (const action of ['audit', 'clear-viewer', 'clear-kv']) $(action).onclick = () => run({ action });

$('forget').onclick = () => {
  if (confirm(t('Clear queries, pinned folders, citations, sample preference and pending reviews? Drafts, approvals and source files will remain.',
    '清除查询、置顶文件夹、引用、样本偏好和待审记录？草稿、已有授权和源文件将保留。'))) run({ action: 'forget-personalization' });
};
$('grant').onclick = () => {
  if (confirm(`${t('Allow reviewed exports to this directory? This does not write files.', '允许向此目录导出已审批的文件？本次授权不会写入文件。')}\n\n${state.directory}`)) run({ action: 'grant' });
};
$('revoke').onclick = () => {
  if (confirm(t('Revoke access and cancel pending reviews? Exported files will remain.', '撤销授权并取消待审批次？已导出的文件将保留。'))) run({ action: 'revoke' });
};
for (const action of ['approve', 'reject']) {
  $(action).onclick = () => {
    if (!review) return;
    const question = action === 'approve' ? t('Write these files now?', '立即写入以下文件？') : t('Reject this batch without writing?', '拒绝此批次且不写入文件？');
    if (!confirm([question, review.directory, ...review.files].join('\n'))) return;
    if (Date.now() >= review.expires) return expire();
    run({ action, token: review.token });
  };
}

function expire() {
  invalidate();
  notify(t('Review expired. Preview again.', '预览已过期，请重新预览。'), true);
}
setInterval(() => { if (review && Date.now() >= review.expires) expire(); }, 1000);

const links = all('nav a');
function markSection() {
  const current = all('section').filter(section => section.getBoundingClientRect().top <= 155).pop();
  const bottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  for (const link of links) {
    if (link.hash === '#' + (bottom ? 'ledger' : current?.id || 'exports')) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}
for (const link of links) link.onclick = invalidate;
window.addEventListener('scroll', markSection, { passive: true });
window.addEventListener('hashchange', invalidate);
window.addEventListener('pagehide', invalidate);
window.addEventListener('pageshow', event => { if (event.persisted) run(); });
markSection();
run();
