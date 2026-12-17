const surfaces = new Map();
const basisNames = new Map([
  ['vision', '画面'], ['speech', '语音'], ['subtitle', '字幕'], ['filename', '文件名']
]);

export function disposeMedia() {
  for (const dispose of surfaces.values()) dispose();
  surfaces.clear();
}

function node(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function button(key, text, value = '') {
  const control = node('button', text);
  control.type = 'button';
  control.dataset[key] = value;
  return control;
}

const seconds = value => Number.isFinite(value) ? Math.max(0, value) : 0;
const pad = value => String(value).padStart(2, '0');

function clock(value, precise = false) {
  const millis = Math.round(seconds(value) * 1000);
  const total = Math.floor(millis / 1000);
  const hours = Math.floor(total / 3600);
  const fraction = precise && millis % 1000 ? `.${String(millis % 1000).padStart(3, '0')}` : '';
  return `${hours ? pad(hours) + ':' : ''}${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}${fraction}`;
}

function range(item, precise = false) {
  if (item.kind === 'image') return '图片';
  const end = seconds(item.end) || seconds(item.duration);
  return clock(item.start, precise) + (end > seconds(item.start) ? ` – ${clock(end, precise)}` : '');
}

function citation(item) {
  return `${item.source} · ${range(item, true)} · #${String(item.hash).slice(0, 12)}`;
}

export function media(card, section) {
  surfaces.get(card)?.();
  const items = section.items.filter(item => item && ['video', 'audio', 'image'].includes(item.kind));
  if (!items.length) return;

  const root = node('div', '', 'autos-media');
  const preview = node('div', '', 'am-preview');
  const stage = node('div', '', 'am-stage');
  const status = node('span', '', 'am-status');
  status.setAttribute('role', 'status');
  const toolbar = node('div', '', 'am-toolbar');
  const source = node('span', '', 'am-source');
  const play = button('play', '▶ 从此处播放');
  const copy = button('copy', '复制引用');
  const timeline = button('timeline','展开时间轴');
  const cite = button('cite', '引用到画布');
  toolbar.append(source, play, timeline, copy, cite);
  preview.append(stage, toolbar);
  const list = node('ol', '', 'am-results');
  list.setAttribute('aria-label', '匹配结果');
  root.append(preview, list);
  card.append(root);

  let selected, player, pendingStart, copyTimer;
  function release() {
    if (!player) return;
    player.onerror = player.onloadedmetadata = null;
    player.pause?.();
    player.removeAttribute('src');
    player.load?.();
    player = null;
    stage.replaceChildren();
  }
  surfaces.set(card, () => {
    clearTimeout(copyTimer);
    surfaces.delete(card);
    release();
    root.remove();
  });

  function seek() {
    if (player.readyState < 1) return;
    player.currentTime = Number.isFinite(player.duration)
      ? Math.min(pendingStart, player.duration) : pendingStart;
  }

  function select(item, start, autoplay) {
    const previous = selected;
    selected = item;
    pendingStart = seconds(start);
    if (previous !== item) {
      rows.get(previous)?.setAttribute('aria-pressed', 'false');
      rows.get(item).setAttribute('aria-pressed', 'true');
      source.textContent = `${item.source} · ${range(item, true)}`;
      cite.textContent = item.key ? '移除引用' : '引用到画布';
      source.title = copy.title = citation(item);
      copy.textContent = '复制引用';
      play.hidden = item.kind === 'image';
      timeline.hidden = item.kind === 'image';
      status.textContent = '';
    }
    // Reuse the decoder when moving between matches in the same snapshot.
    if (!player || player.error || previous.id !== item.id ||
        previous.hash !== item.hash || previous.kind !== item.kind) {
      release();
      const image = item.kind === 'image';
      player = node(image ? 'img' : item.kind);
      player.setAttribute('aria-label', item.source);
      if (image) {
        player.alt = item.label || item.source;
      } else {
        player.controls = true;
        player.preload = 'metadata';
        player.playsInline = true;
        player.onloadedmetadata = seek;
        if (item.kind === 'audio') {
          stage.append(node('span', '♫', 'am-note'), node('strong', item.source));
        }
      }
      player.onerror = () => { status.textContent = '无法预览，请检查原文件、访问权限或媒体格式。'; };
      stage.append(player, status);
      player.src = '/api/canvas/media?' + new URLSearchParams({id: item.id, hash: item.hash});
    }
    if (item.kind === 'image' || !autoplay) return;
    status.textContent = '';
    seek();
    const current = player;
    current.play().catch(error => {
      if (current === player && !current.error && error.name !== 'AbortError') {
        status.textContent = '请使用播放器控件开始播放。';
      }
    });
  }

  const rows = new Map();
  items.forEach((item, index) => {
    const entry = node('li');
    const segment = button('segment', '', index);
    rows.set(item, segment);
    segment.setAttribute('aria-pressed', 'false');
    const meta = node('span', '', 'am-meta');
    meta.append(node('b', pad(index + 1)), node('span', range(item)),
      node('span', basisNames.get(item.basis) || '匹配'));
    if (Number.isFinite(item.score)) meta.append(node('small', `余弦相似度 ${item.score.toFixed(3)}`));
    const description = item.basis==='vision' ? `画面候选 · ${item.label}` : item.label;
    segment.append(meta, node('strong', description || item.source));
    if (item.label && item.label !== item.source) segment.append(node('small', item.source));
    segment.title = citation(item);
    segment.onclick = () => select(item, item.start, true);
    entry.append(segment);
    if (item.kind !== 'image' && Array.isArray(item.speech)) {
      for (const line of item.speech) {
        if (!line?.text) continue;
        const cue = button('speech', '', seconds(line.start));
        cue.append(node('span', `▶ ${clock(line.start,true)} · ${line.origin === 'subtitle' ? '字幕' : '转写'}`),
          node('span', line.text));
        cue.onclick = () => select(item, line.start, true);
        entry.append(cue);
      }
    }
    list.append(entry);
    if (item.kind !== 'image' && !item.speech?.length)
      entry.append(node('small','此片段没有可用的语音或字幕证据。'));
  });

  play.onclick = () => select(selected, selected.start, true);
  timeline.onclick = () => window.dispatchEvent(new CustomEvent('autos-timeline',{detail:selected}));
  cite.onclick = () => window.dispatchEvent(new CustomEvent('autos-cite', {detail: selected}));
  copy.onclick = async () => {
    const item = selected;
    const text = citation(item);
    try {
      await navigator.clipboard.writeText(text);
      if (selected !== item || !root.isConnected) return;
      copy.textContent = '已复制';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copy.textContent = '复制引用'; }, 1800);
    } catch {
      if (selected === item && root.isConnected) window.prompt('请手动复制引用', text);
    }
  };
  select(items[0], items[0].start, false);
}
