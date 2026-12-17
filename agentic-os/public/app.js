const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const PALETTE = ['#3b82f6', '#38bdf8', '#8b5cf6', '#34d399', '#fbbf24', '#f87171', '#a78bfa', '#2dd4bf'];

const state = {
  surface: null,
  templates: [],
  model: null,
  style: null,
  sessions: {},
  wsPath: '',
  events: [],
  surfaces: [],
  capabilities: [],
  audit: [],
  modelTiers: {},
  selectedText: '',
  showEventContext: false,
  pendingConfirm: null,
  editingSectionId: null,
};

const LAST_SURFACE_KEY = 'matrix.lastSurfaceId';

function getCookie(name) {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : '';
}

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json' };
  const csrf = getCookie('matrix_csrf');
  if (csrf) headers['x-matrix-csrf'] = csrf;
  const res = await fetch(path, {
    headers: { ...headers, ...(options.headers || {}) },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg, ms = 3200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

/* ---------------- markdown ---------------- */
function inlineMd(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, href) => {
      const url = String(href).trim();
      if (!/^(https?:\/\/|\/|#)/i.test(url)) return label;
      return `<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`;
    });
}

function renderMarkdown(src) {
  const text = String(src ?? '').replace(/\r\n/g, '\n');
  const parts = [];
  const fence = /```([\w-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m;
  const pushText = (chunk) => {
    if (!chunk.trim()) return;
    let html = '';
    const lines = chunk.split('\n');
    let listOpen = false;
    let tableOpen = false;
    let para = [];
    const flushPara = () => {
      if (para.length) {
        html += `<p>${inlineMd(para.join(' '))}</p>`;
        para = [];
      }
    };
    const closeList = () => { if (listOpen) { html += '</ul>'; listOpen = false; } };
    const closeTable = () => { if (tableOpen) { html += '</tbody></table>'; tableOpen = false; } };
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        closeList(); closeTable(); flushPara();
        html += `<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`;
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(line)) {
        closeList(); flushPara();
        const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (/^[\s|:-]+$/.test(line)) continue;
        if (!tableOpen) {
          html += '<table class="viewer-table"><thead><tr>' + cells.map((c) => `<th>${inlineMd(c)}</th>`).join('') + '</tr></thead><tbody>';
          tableOpen = true;
        } else {
          html += '<tr>' + cells.map((c) => `<td>${inlineMd(c)}</td>`).join('') + '</tr>';
        }
        continue;
      }
      closeTable();
      if (/^\s*[-*]\s+/.test(line)) {
        flushPara();
        if (!listOpen) { html += '<ul>'; listOpen = true; }
        html += `<li>${inlineMd(line.replace(/^\s*[-*]\s+/, ''))}</li>`;
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        closeList(); flushPara();
        html += `<blockquote>${inlineMd(line.replace(/^\s*>\s?/, ''))}</blockquote>`;
        continue;
      }
      closeList();
      if (!line.trim()) { flushPara(); continue; }
      para.push(line.trim());
    }
    closeList(); closeTable(); flushPara();
    parts.push(html);
  };
  while ((m = fence.exec(text))) {
    pushText(text.slice(last, m.index));
    parts.push(`<pre><code>${esc(m[2])}</code></pre>`);
    last = m.index + m[0].length;
  }
  pushText(text.slice(last));
  return `<div class="md-content">${parts.join('')}</div>`;
}

/* ---------------- section renderers ---------------- */
function renderTable(data = {}) {
  const headers = data.headers || [];
  const rows = data.rows || [];
  const body = rows
    .map((r) => {
      const cells = Array.isArray(r) ? r : Object.values(r);
      const anomaly = data.highlightAnomalies && cells.some((c) => Number(c) < 0 || Number(c) >= 200000);
      return `<tr class="${anomaly ? 'anomaly' : ''}">${cells.map((c) => `<td>${inlineMd(c)}</td>`).join('')}</tr>`;
    })
    .join('');
  return `<table class="viewer-table">${headers.length ? `<thead><tr>${headers.map((h) => `<th>${inlineMd(h)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body}</tbody></table>`;
}

function renderPie(items = [], unit = '') {
  const total = items.reduce((a, b) => a + Math.max(0, Number(b.value) || 0), 0) || 1;
  let acc = 0;
  const r = 58;
  const c = 2 * Math.PI * r;
  const slices = items
    .map((it, i) => {
      const val = Math.max(0, Number(it.value) || 0);
      const frac = val / total;
      const dash = `${(frac * c).toFixed(2)} ${(c - frac * c).toFixed(2)}`;
      const offset = -acc * c;
      acc += frac;
      return `<circle cx="80" cy="80" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="26" stroke-dasharray="${dash}" stroke-dashoffset="${offset}" transform="rotate(-90 80 80)"></circle>`;
    })
    .join('');
  const legend = items
    .map((it, i) => `<div class="legend-item"><span class="legend-dot" style="background:${PALETTE[i % PALETTE.length]}"></span><span>${esc(it.label)}</span><span style="margin-left:auto;color:#8ea3c8">${esc(it.value)}${unit ? ' ' + unit : ''}</span></div>`)
    .join('');
  return `<div class="chart-wrap"><svg width="160" height="160" viewBox="0 0 160 160">${slices}<circle cx="80" cy="80" r="38" fill="#0b1222"/><text x="80" y="78" text-anchor="middle" fill="#dbe7ff" font-size="14" font-weight="700">${esc(data.total || total)}</text><text x="80" y="95" text-anchor="middle" fill="#7f96be" font-size="10">${esc(data.totalLabel || '总计')}</text></svg><div class="legend">${legend}</div></div>`;
}

function renderBar(items = [], unit = '') {
  const max = Math.max(...items.map((i) => Number(i.value) || 0), 1);
  return `<div class="progress-list">${items
    .map((it, i) => `<div class="progress-item"><div class="progress-label"><span>${esc(it.label)}</span><span>${esc(it.value)}${unit}</span></div><div class="progress-track"><div class="progress-fill" style="width:${Math.max(4, ((Number(it.value) || 0) / max) * 100)}%;background:linear-gradient(90deg, ${PALETTE[i % PALETTE.length]}, #38bdf8)"></div></div></div>`)
    .join('')}</div>`;
}

function renderProgress(data = {}) {
  const items = data.items || [];
  const max = Math.max(...items.map((i) => Number(i.value) || 0), 1);
  return `<div class="progress-list">${items
    .map((it, i) => `<div class="progress-item"><div class="progress-label"><span>${esc(it.label)}</span><span>${esc(it.value)}${data.unit || ''}</span></div><div class="progress-track"><div class="progress-fill" style="width:${Math.max(4, Math.min(100, ((Number(it.value) || 0) / max) * 100))}%;background:linear-gradient(90deg, ${PALETTE[i % PALETTE.length]}, #38bdf8)"></div></div></div>`)
    .join('')}</div>`;
}

function renderFileList(data = {}) {
  const items = data.items || [];
  if (!items.length) return '<p style="color:#8ea3c8;font-size:13px">目录为空</p>';
  return `<table class="file-list-table">${items
    .map((it) => {
      const size = it.size ? `${(it.size / 1024).toFixed(1)} KB` : '';
      return `<tr><td><span class="file-kind">${esc(it.type === 'dir' ? 'DIR' : (it.kind || 'file').toUpperCase())}</span> ${esc(it.name)}</td><td style="color:#7f96be">${esc(size)}</td><td style="color:${it.understood ? '#8ff0c8' : '#7f96be'}">${it.type === 'dir' ? '目录' : it.understood ? '已理解' : '待理解'}</td></tr>`;
    })
    .join('')}</table>`;
}

function renderTimeline(data = {}) {
  const items = data.items || [];
  return `<div class="timeline">${items
    .map(
      (it) => `<div class="timeline-item" data-time="${esc(it.time || it.date || '')}" data-label="${esc(it.label || it.text || '')}" style="cursor:pointer"><span class="timeline-dot"></span><span class="timeline-time">${esc(it.time || it.date || '')}</span><span class="timeline-label">${esc(it.label || it.text || '')}</span></div>`
    )
    .join('')}</div>`;
}

function renderSectionBody(section) {
  const d = section.data || {};
  switch (section.type) {
    case 'markdown':
      return renderMarkdown(d.content || d.text || '') + (d.note ? `<p style="color:#fbbf24;font-size:12px;margin-top:8px">✎ ${esc(d.note)}</p>` : '');
    case 'table':
      return renderTable(d);
    case 'chart':
      return (d.chart === 'bar' ? renderBar(d.items, d.unit ? ` ${d.unit}` : '') : renderPie(d.items || [], d.unit || '')) + (d.note ? `<p style="color:#fbbf24;font-size:12px">✎ ${esc(d.note)}</p>` : '');
    case 'insights':
      return `<ul class="insight-list">${(d.items || []).map((it) => `<li>${esc(typeof it === 'string' ? it : it.text || JSON.stringify(it))}</li>`).join('')}</ul>${(d.actions || []).length ? `<div class="action-row">${d.actions.map((a) => `<button class="action-btn" data-action="${esc(a)}">${esc(a)} ↗</button>`).join('')}</div>` : ''}${d.note ? `<p style="color:#fbbf24;font-size:12px;margin-top:8px">✎ ${esc(d.note)}</p>` : ''}`;
    case 'progress':
      return renderProgress(d) + (d.note ? `<p style="color:#fbbf24;font-size:12px">✎ ${esc(d.note)}</p>` : '');
    case 'file-list':
      return renderFileList(d);
    case 'search-modules':
      return (d.items || []).map((m) => `<div class="module-card"><div class="module-meta"><span>${esc(m.source || '来源')}</span><span class="module-votes">▲ ${esc(m.votes ?? '')} 赞同</span><span>💬 ${esc(m.comments ?? '')} 评论</span></div><div class="module-text">${esc(m.text || '')}</div></div>`).join('');
    case 'related':
      return `<ul class="insight-list">${(d.items || []).map((it) => `<li>${esc(it)}</li>`).join('')}</ul>`;
    case 'tags':
      return `${d.query ? `<p style="font-size:12.5px;color:#8ea3c8;margin:0 0 8px">检索词：${esc(d.query)}</p>` : ''}<div class="tag-row">${(d.items || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>${d.summary ? `<p style="font-size:13px;color:#c5d7f5;line-height:1.65;margin:10px 0 0">${esc(d.summary)}</p>` : ''}`;
    case 'summary':
      return `<p style="font-size:13.5px;line-height:1.75;color:#d7e4fa;margin:0">${esc(d.text || '')}</p>${d.tags ? `<div class="tag-row" style="margin-top:9px">${d.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}${d.style ? `<div class="tag-row" style="margin-top:9px"><span class="tag">当前风格 · ${esc(d.style)}</span></div>` : ''}`;
    case 'keypoints':
      return `<ul class="insight-list">${(d.items || []).map((it) => `<li>${esc(it)}</li>`).join('')}</ul>`;
    case 'conclusion':
      return `<div style="font-size:13.5px;line-height:1.72;color:#e7f0ff;background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.22);border-radius:10px;padding:11px 12px">${esc(d.text || '')}</div>${d.info ? `<div style="margin-top:10px">${Object.entries(d.info).map(([k, v]) => `<div class="kv-row"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('')}</div>` : ''}`;
    case 'style':
      return renderStyleProfile(d);
    case 'sources':
      return `<div class="kv-row" style="font-weight:600;color:#9db8e8"><span>来源</span><span>${(d.items || []).length} 项</span></div>${(d.items || []).map((s) => `<div class="kv-row"><span>${esc(s.path || s.name)}</span><span>${esc(s.note || '本地')}</span></div>`).join('')}${(d.checks || []).length ? `<div class="style-section-label">发布前检查</div><div class="pill-list">${d.checks.map((c) => `<span class="pill">${esc(c)}</span>`).join('')}</div>` : ''}`;
    case 'toc':
      return `<div class="toc-list">${(d.items || []).map((it, i) => `<div class="toc-item" data-toc="${i}">${esc(it)}</div>`).join('')}</div>`;
    case 'image':
      return `<div class="media-frame">${d.src ? `<img src="${esc(d.src)}" alt="${esc(d.name || 'image')}" />` : '<div style="padding:30px;color:#7f96be;font-size:13px">无图片预览</div>'}</div>${d.caption ? `<div class="media-caption">${esc(d.caption)}</div>` : ''}`;
    case 'video':
      return `<div class="media-frame">${d.poster ? `<img src="${esc(d.poster)}" alt="${esc(d.title || 'video')}" />` : '<div style="padding:30px;color:#7f96be;font-size:13px">视频素材播放中</div>'}</div><div class="media-caption">${esc(d.title || '')} · ${(d.segments || []).length} 个片段</div>`;
    case 'actions':
    case 'form': {
      const fields = (d.fields || [])
        .map(
          (f) => `<label class="form-field"><span>${esc(f.label || f.name)}</span><input data-field="${esc(f.name || f.label)}" type="${esc(f.type || 'text')}" placeholder="${esc(f.placeholder || '')}" value="${esc(f.value || (d.values && d.values[f.name]) || '')}" /></label>`
        )
        .join('');
      const actions = d.actions || (d.action ? [d.action] : []);
      return `<div class="form-grid">${fields}</div><div class="action-row">${actions.map((a) => `<button class="action-btn form-submit" data-form-action="${esc(a)}">${esc(a)} ↗</button>`).join('')}</div>${d.instruction ? `<p style="color:#fbbf24;font-size:12px;margin-top:8px">指令：${esc(d.instruction)}</p>` : ''}`;
    }
    case 'actions':
      return `<div class="action-row">${(d.items || []).map((a) => `<button class="action-btn" data-action="${esc(typeof a === 'string' ? a : a.label || '')}">${esc(typeof a === 'string' ? a : a.label || '')} ↗</button>`).join('')}</div>${d.instruction ? `<p style="color:#fbbf24;font-size:12px;margin-top:8px">指令：${esc(d.instruction)}</p>` : ''}`;
    case 'ppt':
      return `<div class="ppt-grid">${(d.slides || [])
        .map((s, i) => `<div class="ppt-slide ${s.layout === 'title' ? 'is-title' : ''}"><div class="ppt-no">SLIDE ${String(i + 1).padStart(2, '0')}</div><div class="ppt-title">${esc(s.title || '')}</div>${s.subtitle ? `<div class="ppt-sub">${esc(s.subtitle)}</div>` : ''}${(s.bullets || []).length ? `<ul>${s.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}</div>`)
        .join('')}</div>`;
    case 'dialog':
      return `<div class="dialog-stream">${(d.messages || [])
        .map((m) => `<div class="dialog-msg ${m.role === 'user' ? 'user' : 'assistant'}">${esc(m.text || '')}</div>`)
        .join('')}</div><div class="action-row">${(d.actions || []).map((a) => `<button class="action-btn" data-action="${esc(a)}">${esc(a)} ↗</button>`).join('')}</div>`;
    case 'browser': {
      const items = d.items || (d.url || d.text ? [{ title: d.title || d.url || '结果', url: d.url || 'local', text: d.text || '' }] : []);
      if (!items.length) return '<p style="color:#8ea3c8;font-size:13px">暂无网页结果</p>';
      return `${d.query ? `<p style="font-size:12.5px;color:#8ea3c8;margin:0 0 8px">检索：${esc(d.query)}</p>` : ''}${items
        .map(
          (it) => `<div class="module-card"><div class="module-meta"><span>${esc(it.title || '来源')}</span><span style="margin-left:auto;color:#7dd3fc">${esc(it.url || 'local')}</span></div><div class="module-text">${esc(it.text || '')}</div></div>`
        )
        .join('')}`;
    }
    case 'terminal':
    case 'code':
      return `<div class="terminal-box">${esc(d.content || d.text || '')}</div>`;
    case 'map':
      return `<div class="map-box">${(d.points || []).map((p, i) => `<span class="map-point" style="left:${8 + ((i * 27) % 70)}%;top:${12 + ((i * 33) % 64)}%">${esc(p.label || p)}</span>`).join('')}</div>`;
    case 'mindmap':
      return `<div class="mindmap">${(d.items || []).map((it, i) => `<div class="mindmap-node" style="margin-left:${(i % 3) * 14}px">${esc(typeof it === 'string' ? it : it.label || it.title || '')}</div>`).join('')}</div>`;
    default:
      return `<pre style="white-space:pre-wrap;font-size:12px;color:#c5d7f5">${esc(JSON.stringify(d, null, 2))}</pre>`;
  }
}

function renderStyleProfile(p = {}) {
  const samples = p.samples || {};
  return `<div class="style-panel">
    <div class="style-title">${esc(p.currentStyle || '未学习')} · ${p.learned ? '已学习本地样本' : '样本待索引'}</div>
    <div class="stat-grid">
      <div class="stat-box"><b>${samples.日记 ?? 0}</b><span>日记</span></div>
      <div class="stat-box"><b>${samples.工作 ?? 0}</b><span>工作</span></div>
      <div class="stat-box"><b>${samples.博客 ?? 0}</b><span>博客</span></div>
    </div>
    <div class="style-section-label">本地模板规范</div>
    <div class="pill-list">${(p.rules || []).map((r) => `<span class="pill">${esc(r)}</span>`).join('')}</div>
    <div class="style-section-label">不推荐项</div>
    <div class="pill-list">${(p.discouraged || []).map((r) => `<span class="pill" style="background:rgba(248,113,113,0.10);border-color:rgba(248,113,113,0.3);color:#ffc9c9">${esc(r)}</span>`).join('')}</div>
    <div class="style-section-label">对齐建议</div>
    <div class="pill-list">${(p.alignmentSuggestions || []).filter(Boolean).map((r) => `<span class="pill" style="background:rgba(52,211,153,0.10);border-color:rgba(52,211,153,0.3);color:#9ff0d1">${esc(r)}</span>`).join('')}</div>
  </div>`;
}

/* ---------------- surface rendering ---------------- */
function renderSurface() {
  const s = state.surface;
  if (!s) return;
  $('#surface-title').textContent = s.title;
  $('#surface-subtitle').textContent = s.subtitle || '';
  $('#surface-format').textContent = s.format || 'MD';
  $('#surface-meta').textContent = `12 栅格 · ${s.sections.length} 个区块 · ${s.generationMode || 'offline-template'}${s.degraded ? ' · 降级' : ''}`;
  const tier = state.surface.routeModel ? ` · ${state.surface.routeModel}` : '';
  $('#surface-route').textContent = `${s.routeLevel || 'L1'}${tier}${s.degraded ? ' · 降级' : ''}`;
  const routeEl = $('#surface-route');
  routeEl.style.color = s.degraded ? '#fbbf24' : '';
  routeEl.style.borderColor = s.degraded ? 'rgba(251,191,36,0.45)' : '';
  try { localStorage.setItem(LAST_SURFACE_KEY, s.id); } catch { /* ignore */ }
  const hist = $('#history-select');
  if (hist) {
    hist.innerHTML =
      `<option value="">历史 Surface (${state.surfaces.length})</option>` +
      state.surfaces.map((x) => `<option value="${esc(x.id)}" ${x.id === s.id ? 'selected' : ''}>${esc(x.title)} · ${esc(x.format || '')}</option>`).join('');
  }
  const sel = $('#template-select');
  sel.innerHTML = state.templates
    .map((t) => `<option value="${t.no}" ${t.no === s.templateNo ? 'selected' : ''}>模板 ${t.no}/22 · ${esc(t.name)}</option>`)
    .join('');
  const grid = $('#surface-grid');
  grid.innerHTML = s.sections
    .map((sec) => {
      const editable = sec.data?.editable || sec.type === 'markdown';
      const isEditing = state.editingSectionId === sec.id;
      const body = isEditing
        ? `<textarea class="inline-edit" data-edit-area>${esc(sec.data?.content || sec.data?.text || '')}</textarea>
           <div class="edit-actions"><button class="ghost-btn" data-edit-save>保存区块</button><button class="ghost-btn" data-edit-cancel>取消</button></div>`
        : renderSectionBody(sec);
      return `<article class="section-card" draggable="${isEditing ? 'false' : 'true'}" data-id="${esc(sec.id)}" style="grid-column: span ${sec.span}">
        <div class="section-head">
          <span class="drag-handle" title="拖拽排序">⠿</span>
          <span class="section-id">/${esc(sec.id)}</span>
          <span class="section-title">${esc(sec.title || '')}</span>
          <span class="section-span">${sec.span}/12</span>
          <span class="section-ops">
            <button class="op-btn" data-narrow title="缩小宽度">－</button>
            <button class="op-btn" data-widen title="加宽">＋</button>
            ${editable ? '<button class="op-btn" data-edit title="原位编辑内容">✎</button>' : ''}
          </span>
        </div>
        <div class="section-body">${body}</div>
      </article>`;
    })
    .join('');
  bindSectionEvents();
}

function bindSectionEvents() {
  const grid = $('#surface-grid');
  let dragId = null;
  $$('.section-card').forEach((card) => {
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('button')) return;
      $$('.section-card').forEach((c) => c.classList.remove('selected'));
      card.classList.add('selected');
      const input = $('#command-input');
      input.value = `/${card.dataset.id} `;
      $('#command-hint').textContent = `已选中区块 /${card.dataset.id}，继续输入指令（如：修改成预算 / 简化 / 改标题为 行程重点）`;
      input.focus();
    });
    card.addEventListener('dragstart', (ev) => {
      dragId = card.dataset.id;
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', dragId);
    });
    card.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      card.classList.add('dragover');
    });
    card.addEventListener('dragleave', () => card.classList.remove('dragover'));
    card.addEventListener('drop', (ev) => {
      ev.preventDefault();
      card.classList.remove('dragover');
      const fromId = ev.dataTransfer.getData('text/plain') || dragId;
      if (!fromId || fromId === card.dataset.id) return;
      const sections = [...state.surface.sections];
      const fromIdx = sections.findIndex((x) => x.id === fromId);
      const toIdx = sections.findIndex((x) => x.id === card.dataset.id);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = sections.splice(fromIdx, 1);
      sections.splice(toIdx, 0, moved);
      persistLayout(sections);
    });
    card.querySelector('[data-widen]')?.addEventListener('click', () => adjustSpan(card.dataset.id, 1));
    card.querySelector('[data-narrow]')?.addEventListener('click', () => adjustSpan(card.dataset.id, -1));
    card.querySelector('[data-edit]')?.addEventListener('click', () => {
      state.editingSectionId = card.dataset.id;
      renderSurface();
    });
    card.querySelector('[data-edit-cancel]')?.addEventListener('click', () => {
      state.editingSectionId = null;
      renderSurface();
    });
    card.querySelector('[data-edit-save]')?.addEventListener('click', async () => {
      const area = card.querySelector('[data-edit-area]');
      try {
        const res = await api(`/api/surfaces/${state.surface.id}/sections/${card.dataset.id}`, {
          method: 'POST',
          body: { content: area.value, data: { editable: true } },
        });
        state.surface = res.surface;
        state.editingSectionId = null;
        renderSurface();
        toast('区块内容已原位保存（其余区块保持不变）');
        refreshState();
      } catch (err) {
        toast(`保存失败：${err.message}`);
      }
    });
  });
  // form submissions
  grid.querySelectorAll('.form-submit').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.section-card');
      const values = {};
      card.querySelectorAll('[data-field]').forEach((inp) => { values[inp.dataset.field] = inp.value; });
      const action = btn.dataset.formAction;
      try {
        const res = await api('/api/surface-action', {
          method: 'POST',
          body: { surfaceId: state.surface?.id, sectionId: card.dataset.id, action, values },
        });
        handleIntentResult(res);
      } catch (err) {
        toast(`提交失败：${err.message}`);
      }
    });
  });
  grid.querySelectorAll('.action-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      if (!action) return;
      if (/旅行计划|glencoe/i.test(action)) submitIntent(`/newapp 帮我做一个glencoe两日旅行计划`);
      else submitIntent(`基于当前界面，${action}`, { surfaceId: state.surface?.id });
    });
  });
  grid.querySelectorAll('.toc-item').forEach((el) => {
    el.addEventListener('click', () => {
      toast(`跳转到章节：${el.textContent}`);
    });
  });
  grid.querySelectorAll('.timeline-item').forEach((el) => {
    el.addEventListener('click', () => {
      grid.querySelectorAll('.timeline-item').forEach((x) => (x.style.opacity = '0.55'));
      el.style.opacity = '1';
      toast(`定位到片段 ${el.dataset.time}：${el.dataset.label}`);
    });
  });
}

function adjustSpan(id, delta) {
  const sections = state.surface.sections.map((s) => ({ ...s }));
  const target = sections.find((s) => s.id === id);
  if (!target) return;
  target.span = Math.min(12, Math.max(1, target.span + delta));
  persistLayout(sections);
}

async function persistLayout(sections) {
  try {
    const res = await api(`/api/surfaces/${state.surface.id}/layout`, {
      method: 'POST',
      body: { sections: sections.map((s) => ({ id: s.id, span: s.span })) },
    });
    state.surface = res.surface;
    renderSurface();
    flashSaved();
  } catch (err) {
    toast(`保存布局失败：${err.message}`);
  }
}

function flashSaved() {
  const el = $('#save-state');
  el.textContent = '已保存';
  el.classList.add('ok');
}

/* ---------------- intent handling ---------------- */
function showWorkbench() {
  $('#landing').classList.add('hidden');
  $('#workbench').classList.remove('hidden');
}

function showLanding() {
  $('#workbench').classList.add('hidden');
  $('#landing').classList.remove('hidden');
}

function handleIntentResult(res) {
  if (!res) return;
  if (res.kind === 'reset') {
    state.surface = null;
    try { localStorage.removeItem(LAST_SURFACE_KEY); } catch { /* ignore */ }
    showLanding();
    return;
  }
  if (res.kind === 'confirm') {
    state.pendingConfirm = res;
    $('#confirm-text').textContent = res.message || '该操作需要确认。';
    $('#confirm-modal').classList.remove('hidden');
    return;
  }
  if (res.kind === 'message') {
    toast(res.message, 4200);
    refreshState();
    return;
  }
  if (res.kind === 'error') {
    toast(res.message || '执行失败', 4200);
    return;
  }
  if (res.surface) {
    state.surface = res.surface;
    showWorkbench();
    renderSurface();
    flashSaved();
    const r = res.route || {};
    const tier = r.modelTier ? ` · 档位 ${r.modelTier}` : '';
    $('#command-hint').textContent = `路由 ${r.level || '?'}${tier}：${r.reason || ''}${res.cached ? ' · 命中缓存' : ''} · ${res.latencyMs ?? 0}ms`;
    if (res.message) toast(res.message, 3800);
    refreshState();
  } else if (res.message) {
    toast(res.message, 3600);
  }
}

async function submitIntent(text, extra = {}) {
  const input = String(text || '').trim();
  const selection = extra.selection || '';
  if (!input && !selection) return;
  try {
    const res = await api('/api/intent', {
      method: 'POST',
      body: { text: input, surfaceId: state.surface?.id || null, ...extra },
    });
    handleIntentResult(res);
  } catch (err) {
    toast(`请求失败：${err.message}`, 4600);
  }
}

async function confirmAction(approved) {
  const pending = state.pendingConfirm;
  if (!pending) return;
  try {
    const res = await api('/api/confirm', {
      method: 'POST',
      body: { confirmId: pending.confirmId, approved, sessionId: pending.sessionId },
    });
    toast(res.approved ? '已确认执行，并写入操作审计' : '已取消该操作', 3200);
    if (res.approved && res.result?.result?.path) toast(`已写入：${res.result.result.path}`, 3600);
    refreshState();
    loadWorkspace(state.wsPath);
  } catch (err) {
    toast(`确认失败：${err.message}`);
  } finally {
    state.pendingConfirm = null;
    $('#confirm-modal').classList.add('hidden');
  }
}

async function refreshState() {
  try {
    const st = await api('/api/state');
    state.templates = st.templates || [];
    state.model = st.model;
    state.style = st.style;
    state.surfaces = st.surfaces || [];
    state.capabilities = st.capabilities || [];
    state.audit = st.audit || [];
    state.modelTiers = st.modelTiers || {};
    const embMode = st.model.embeddingMode === 'model' ? `embedding: ${st.model.embedding}` : 'embedding: 离线词法降级';
    $('#model-badge').textContent = st.model.configured
      ? `model: ${st.model.modelId} · ${embMode}${st.model.degraded ? ' · 降级' : ''}`
      : `offline-rules · 已降级（规则+词法检索）· ${st.demo ? 'DEMO 演示工作区' : '真实工作区'}`;
    renderLandingChips(Boolean(st.demo));
    renderStylePanel();
    renderGovernance(st);
    const hist = $('#history-select');
    if (hist && state.surface) {
      hist.innerHTML =
        `<option value="">历史 Surface (${state.surfaces.length})</option>` +
        state.surfaces.map((x) => `<option value="${esc(x.id)}" ${x.id === state.surface.id ? 'selected' : ''}>${esc(x.title)} · ${esc(x.format || '')}</option>`).join('');
    }
  } catch {
    /* ignore */
  }
}

function renderLandingChips(demo) {
  const box = $('#landing-chips');
  if (!box) return;
  const demoChips = [
    ['把本地旅行文件融合成杭州西湖与十里琅珰旅行计划', '杭州旅行计划'],
    ['打开伦敦旅行计划并套用模板', '伦敦五日 · 模板局部修改'],
    ['本地有个在森林里漫步的视频，主要说了什么', '视频片段索引（伴随标注）'],
    ['打开 Harness.md 帮我做文档优化和风格对齐', '文档工作台'],
    ['搜索 OpenClaw 和 Hermes Agent 的爆火是炒作还是 AI Coding 的真正落地', '搜索知识模块'],
    ['咔哒 帮我继续创作没写完的文档', '咔哒 · 旧材料再创作'],
    ['分析测试数据的 csv 异常项并生成结论', '表格异常分析'],
    ['基于 Harness 文档做一份汇报 PPT', 'PPT 动态生成'],
    ['打开计算器', '旧入口直达（需 OS adapter）'],
  ];
  const realChips = [
    ['列出当前工作区有哪些文件', '浏览真实工作区'],
    ['分析当前工作区的 csv 表格异常并生成结论', '表格异常分析'],
    ['搜索当前工作区里的项目资料并总结', '检索与总结'],
    ['生成一份当前项目的工作汇报 PPT', 'PPT 生成'],
    ['分析运行时日志并做异常排查', '日志初筛'],
  ];
  box.innerHTML = (demo ? demoChips : realChips)
    .map(([intent, label]) => `<button class="chip" data-intent="${esc(intent)}">${esc(label)}</button>`)
    .join('');
}

function renderGovernance(st = {}) {
  const el = $('#governance-panel');
  if (!el) return;
  const caps = state.capabilities || [];
  const audit = state.audit || [];
  const cache = st.cache || {};
  el.innerHTML = `
    <div class="gov-section-title">能力发现 · Capabilities (${caps.length})</div>
    ${caps.map((c) => `<div class="gov-row"><span>${esc(c.name.replace('mcp__matrix_safe_workspace_', 'workspace_'))}<br/><span style="color:#6f84aa;font-size:10.5px">${esc(c.description || '')}</span></span><span class="tag-mini">${esc(c.permission)}${c.requiresConfirm ? ' · 需确认' : ''}</span></div>`).join('')}
    <div class="gov-section-title">认知缓存生命周期</div>
    <div class="gov-row"><span>热 / 温 / 冷</span><span>${cache.lifecycle ? `${cache.lifecycle.hot} / ${cache.lifecycle.warm} / ${cache.lifecycle.cold}` : '-'}</span></div>
    <div class="gov-row"><span>内容理解进度</span><span>${st.stats ? `${st.stats.understood} / ${st.stats.files} 已理解（待处理 ${st.stats.pending}）` : '-'}</span></div>
    <div class="gov-row"><span>语义索引分块 / 事实</span><span>${st.stats ? `${st.stats.chunks} / ${st.stats.knowledge}` : '-'}</span></div>
    <div class="gov-row"><span>Response Cache 复用（前缀/模型校验）</span><span>${cache.prefix ? `${cache.prefix.entries} 条 · ${cache.prefix.hits} 次命中` : '-'}</span></div>
    <div class="gov-row"><span>Viewer 模板复用</span><span>${cache.viewer ? `${cache.viewer.totalReuse} 次` : '-'}</span></div>
    <div class="gov-row"><span>意图路由缓存</span><span>${cache.routes ? `${cache.routes.entries} 条 · ${cache.routes.hits} 次命中` : '-'}</span></div>
    <div class="gov-section-title">操作审计 (${audit.length})</div>
    ${audit.slice(0, 20).map((a) => `<div class="gov-row"><span>${esc(a.action.replace('mcp__matrix_safe_workspace_', 'workspace_'))}<br/><span style="color:#6f84aa;font-size:10.5px">${esc(a.target || '')} · ${new Date(a.ts).toLocaleTimeString('zh-CN', { hour12: false })}</span></span><span class="${a.allowed ? 'ok' : 'deny'}">${a.allowed ? '允许' : '拒绝'}</span></div>`).join('')}
  `;
}

function renderStylePanel() {
  $('#style-panel').innerHTML = renderStyleProfile(state.style || {});
}

/* ---------------- workspace browser ---------------- */
async function loadWorkspace(rel = '') {
  state.wsPath = rel;
  $('#file-breadcrumb').textContent = `workspace${rel ? ' / ' + rel.replace(/\//g, ' / ') : ''}`;
  try {
    const res = await api(`/api/files?path=${encodeURIComponent(rel)}`);
    const list = $('#file-list');
    const up = rel ? `<div class="file-item" data-up="1"><span class="file-kind">↑</span><span class="fname">上一级</span></div>` : '';
    list.innerHTML =
      up +
      res.items
        .map((it) => {
          const meta = it.type === 'dir' ? '目录' : `${(it.size / 1024).toFixed(1)} KB`;
          return `<div class="file-item ${it.understood ? 'understood' : ''}" data-path="${esc(it.path)}" data-type="${it.type}">
            <span class="file-kind">${esc(it.type === 'dir' ? 'DIR' : (it.kind || 'file').slice(0, 3).toUpperCase())}</span>
            <span class="fname">${esc(it.name)}</span><span class="fmeta">${esc(meta)}</span>
          </div>`;
        })
        .join('');
    list.querySelectorAll('.file-item').forEach((el) => {
      el.addEventListener('click', () => {
        if (el.dataset.up) {
          const parts = state.wsPath.split('/').filter(Boolean);
          parts.pop();
          loadWorkspace(parts.join('/'));
          return;
        }
        if (el.dataset.type === 'dir') loadWorkspace(el.dataset.path);
        else submitIntent(`/open ${el.dataset.path}`);
      });
    });
  } catch (err) {
    $('#file-list').innerHTML = `<p style="color:#f87171;font-size:12px">${esc(err.message)}</p>`;
  }
}

/* ---------------- events ---------------- */
function eventSummary(ev) {
  const p = ev.payload || {};
  switch (ev.type) {
    case 'RUNTIME.INTENT.ROUTED':
      return `${p.level}${p.modelTier ? ` · ${p.modelTier}` : ''}${p.model ? ` · ${p.model}` : ''} · ${p.reason || ''}`;
    case 'RUNTIME.AGENT.STEP':
      return `[${p.index ?? 0}] ${p.step} · ${p.status}${p.category ? ` · ${p.category}` : ''}${p.executed === false ? ' · executed=false' : ''}`;
    case 'RUNTIME.SURFACE.INTERACTION':
      return `surface=${p.surfaceId || ''} · action=${p.action || ''}`;
    case 'RUNTIME.SURFACE.FORM_SUBMITTED':
      return `form: ${p.action || ''} · fields=${(p.fields || []).join(',')}`;
    case 'RUNTIME.RESPONSE_CACHE.REUSED':
      return `prefix ${p.prefixHash || ''} · model=${p.model || ''}`;
    case 'RUNTIME.AGENT.PIPELINE':
      return `mode=${p.mode} · autonomous=${p.autonomous}`;
    case 'RUNTIME.SECURITY.INJECTION_DETECTED':
      return `注入风险：${p.path || ''}`;
    case 'RUNTIME.DEGRADED':
      return `降级：${p.stage || ''} · ${p.reason || ''}`;
    case 'RUNTIME.TOOL.STARTED':
      return `${p.tool} · ${JSON.stringify(p.args || {})}`;
    case 'RUNTIME.TOOL.FINISHED':
      return `${p.tool} · ${p.status}${p.error ? ` · ${p.error}` : ''}`;
    case 'RUNTIME.AGENT.MESSAGE':
      return p.message || '';
    case 'RUNTIME.SESSION.STARTED':
      return `${p.intent || ''}`;
    case 'RUNTIME.SESSION.FINISHED':
      return `status=${p.status || ''}`;
    case 'RUNTIME.SURFACE.CREATED':
      return `${p.title || ''} · 模板 ${p.templateNo}/22`;
    case 'RUNTIME.SURFACE.UPDATED':
      return `模板 ${p.templateNo}/22 · ${p.templateName || ''}`;
    case 'RUNTIME.SURFACE.SECTION_UPDATED':
      return `/${p.sectionId} ← ${p.instruction || ''}`;
    case 'RUNTIME.CACHE.HIT':
      return `复用 ${p.surfaceId || ''}`;
    case 'RUNTIME.CONTENT.INDEXED':
      return `${p.path} · ${p.kind}`;
    case 'RUNTIME.CONTENT.UNDERSTOOD':
      return `${p.path} · ${p.model} · ${p.summary || ''}`;
    case 'RUNTIME.KERNEL.STARTED':
      return `model=${p.model}`;
    default:
      return JSON.stringify(p);
  }
}

function appendEvent(ev, prepend = false) {
  if (state.events.some((x) => x.id === ev.id)) return;
  state.events.push(ev);
  if (state.events.length > 200) state.events.shift();
  const list = $('#event-list');
  if (!list) return;
  const time = new Date(ev.ts).toLocaleTimeString('zh-CN', { hour12: false });
  const row = document.createElement('div');
  row.className = `event-row ${/ERROR|error/.test(ev.type + (ev.payload?.status || '')) ? 'err' : ''}`;
  const bodyText = state.showEventContext ? JSON.stringify(ev.payload || {}, null, 2) : eventSummary(ev);
  row.innerHTML = `<div><span class="ev-type">${esc(ev.type)}</span><span class="ev-time">${time}</span></div><div class="ev-body ${state.showEventContext ? 'context' : ''}">${esc(bodyText)}</div>`;
  if (prepend) list.prepend(row);
  else list.appendChild(row);
  list.scrollTop = list.scrollHeight;
}

function rerenderEvents() {
  const list = $('#event-list');
  if (!list) return;
  list.innerHTML = '';
  const keep = state.events;
  state.events = [];
  for (const ev of keep) appendEvent(ev);
}

function connectEvents() {
  const es = new EventSource('/api/events');
  es.onmessage = (msg) => {
    try {
      const ev = JSON.parse(msg.data);
      appendEvent(ev);
      if (/CONTENT\.(INDEXED|UNDERSTOOD)|SURFACE\.(CREATED|UPDATED)/.test(ev.type) && /CONTENT\.UNDERSTOOD/.test(ev.type)) {
        loadWorkspace(state.wsPath);
      }
    } catch {
      /* ignore malformed */
    }
  };
  es.onerror = () => {
    /* EventSource auto-reconnects */
  };
}

/* ---------------- voice ---------------- */
function startVoice(targetInput) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    toast('当前浏览器不支持 Web Speech 语音输入');
    return;
  }
  const rec = new SR();
  rec.lang = 'zh-CN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  rec.onresult = (e) => {
    let interim = '';
    let final = '';
    for (let i = e.resultIndex; i < e.results.length; i += 1) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) final += t;
      else interim += t;
    }
    targetInput.value = final || interim;
    if (final) {
      targetInput.focus();
      toast(`语音识别：${final}（按回车或发送执行）`);
    }
  };
  rec.onerror = (e) => toast(`语音识别失败：${e.error}`);
  rec.start();
  toast('正在聆听… 语音是一等输入（边说边识别）');
}

/* ---------------- wiring ---------------- */
function bindUI() {
  const landingInput = $('#intent-input');
  const commandInput = $('#command-input');
  $('#send-btn').addEventListener('click', () => {
    const v = landingInput.value.trim();
    landingInput.value = '';
    submitIntent(v);
  });
  landingInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#send-btn').click();
    }
  });
  $('#command-send-btn').addEventListener('click', () => {
    const v = commandInput.value.trim();
    commandInput.value = '';
    submitIntent(v);
  });
  commandInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#command-send-btn').click();
    }
  });
  $('#voice-btn').addEventListener('click', () => startVoice(landingInput));
  $('#command-voice-btn').addEventListener('click', () => startVoice(commandInput));
  $('#landing-chips').addEventListener('click', (ev) => {
    const chip = ev.target.closest('.chip');
    if (chip?.dataset.intent) submitIntent(chip.dataset.intent);
  });

  $('#back-btn').addEventListener('click', () => showLanding());
  $('#regen-btn').addEventListener('click', () => {
    if (!state.surface) return;
    submitIntent(state.surface.intent || state.surface.title, { force: true });
  });
  $('#toggle-side').addEventListener('click', () => $('#side-panels').classList.toggle('collapsed'));
  $('#template-select').addEventListener('change', async (e) => {
    if (!state.surface) return;
    try {
      const res = await api('/api/template', {
        method: 'POST',
        body: { surfaceId: state.surface.id, templateNo: Number(e.target.value) },
      });
      state.surface = res.surface;
      renderSurface();
      toast(res.message);
    } catch (err) {
      toast(`模板切换失败：${err.message}`);
    }
  });

  $$('.side-tabs .tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      $$('.side-tabs .tab').forEach((t) => t.classList.remove('active'));
      $$('.side-panel').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      const panel = $(`.side-panel[data-panel="${tab.dataset.tab}"]`);
      panel?.classList.add('active');
      if (tab.dataset.tab === 'workspace') loadWorkspace(state.wsPath);
      if (tab.dataset.tab === 'governance') refreshState();
    });
  });
  $('#clear-events').addEventListener('click', () => {
    state.events = [];
    $('#event-list').innerHTML = '';
  });
  $('#events-context').addEventListener('click', (e) => {
    state.showEventContext = !state.showEventContext;
    e.currentTarget.style.color = state.showEventContext ? '#7dd3fc' : '';
    rerenderEvents();
  });
  $('#events-reset').addEventListener('click', () => {
    $('#event-list').scrollTop = 0;
    toast('事件流视图已复位（日志仍持久化）');
  });

  $('#confirm-ok').addEventListener('click', () => confirmAction(true));
  $('#confirm-cancel').addEventListener('click', () => confirmAction(false));

  $('#history-select').addEventListener('change', async (e) => {
    const id = e.target.value;
    if (!id) return;
    try {
      const surface = await api(`/api/surfaces/${encodeURIComponent(id)}`);
      state.surface = surface;
      showWorkbench();
      renderSurface();
      flashSaved();
      toast(`已恢复 Surface「${surface.title}」（界面具备连续性）`);
    } catch (err) {
      toast(`加载历史 Surface 失败：${err.message}`);
    }
  });

  // system context awareness: foreground text selection becomes a first-class input
  document.addEventListener('mouseup', (ev) => {
    const bar = $('#selection-bar');
    if (!bar) return;
    if (ev.target.closest('#selection-bar')) return;
    const sel = window.getSelection();
    const text = sel ? String(sel).trim() : '';
    if (text.length >= 2 && ev.target.closest('#surface-grid')) {
      state.selectedText = text;
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      bar.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - 360))}px`;
      bar.style.top = `${Math.min(rect.bottom + 8, window.innerHeight - 60)}px`;
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  });
  $$('#selection-bar button').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('#selection-bar').classList.add('hidden');
      const sel = state.selectedText;
      if (!sel) return;
      submitIntent(`${btn.dataset.sel}选区内容`, { selection: sel, force: true });
    });
  });

  // keyboard shortcuts: Ctrl+K / Alt+Space focus IntentBar, Esc back to canvas
  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if ((e.ctrlKey && k === 'k') || (e.altKey && e.code === 'Space')) {
      e.preventDefault();
      const target = $('#workbench').classList.contains('hidden') ? $('#intent-input') : $('#command-input');
      target.focus();
      target.select?.();
    } else if (e.key === 'Escape') {
      if (!$('#confirm-modal').classList.contains('hidden')) {
        confirmAction(false);
      } else if (!$('#workbench').classList.contains('hidden')) {
        showLanding();
      }
    }
  });
}

async function boot() {
  bindUI();
  await refreshState();
  connectEvents();
  try {
    const st = await api('/api/state');
    for (const ev of st.events || []) appendEvent(ev);
  } catch {
    /* ignore */
  }
  // interface continuity: restore the last Surface after reload
  try {
    const lastId = localStorage.getItem(LAST_SURFACE_KEY);
    if (lastId) {
      const surface = await api(`/api/surfaces/${encodeURIComponent(lastId)}`);
      if (surface && surface.id) {
        state.surface = surface;
        showWorkbench();
        renderSurface();
        flashSaved();
      }
    }
  } catch {
    /* no restorable surface */
  }
  loadWorkspace('');
}

boot();
