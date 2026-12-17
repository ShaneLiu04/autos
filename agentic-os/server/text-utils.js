import crypto from 'node:crypto';

export function sha1(text) {
  return crypto.createHash('sha1').update(String(text)).digest('hex');
}

export function shortId(prefix = 'id') {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function truncate(text, max = 400) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + '…';
}

export function stripMarkdown(md) {
  return String(md ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/[*_`>#-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeQuery(q) {
  const text = String(q ?? '').trim();
  const terms = new Set();
  // 1) alphanumeric tokens embedded anywhere (e.g. A27, REL-17, 15%, 61) — critical for CJK/word boundary cases
  for (const m of text.matchAll(/[A-Za-z0-9][A-Za-z0-9_.%-]*/g)) {
    const w = m[0];
    if (w.length >= 2) terms.add(w);
  }
  // 2) whitespace/punctuation separated parts (Chinese phrases, compound tokens)
  for (const part of text.split(/[\s,，。;；、?？!！:："'“”()（）\[\]【】]+/)) {
    if (part.length >= 2) terms.add(part);
  }
  return [...terms];
}

export function extractKeywords(text, limit = 12) {
  const stop = new Set([
    'the','and','for','with','that','this','from','are','was','were','have','has','not','you','your','一个','这个','我们','可以','以及','进行','通过','如果','不是','需要','系统','用户','内容','the','of','to','in','on','is','it','be','as','by','or','an','at','We','1',
  ]);
  const freq = new Map();
  const latin = String(text).match(/[A-Za-z][A-Za-z0-9_-]{2,}/g) || [];
  for (const w of latin) {
    const k = w.toLowerCase();
    if (stop.has(k)) continue;
    freq.set(k, (freq.get(k) || 0) + 1);
  }
  const cjkChunks = String(text).match(/[\u4e00-\u9fff]{2,8}/g) || [];
  for (const c of cjkChunks) {
    if (stop.has(c)) continue;
    freq.set(c, (freq.get(c) || 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w]) => w);
}

export function splitSentences(text) {
  return String(stripMarkdown(text))
    .split(/(?<=[。！？!?.;；])\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);
}

export function chunkText(text, maxLen = 500) {
  const raw = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) return [];
  const blocks = raw.split(/\n{2,}|(?=^#{1,6}\s)/m);
  const chunks = [];
  let buf = '';
  for (const block of blocks) {
    const b = block.trim();
    if (!b) continue;
    if (buf && buf.length + b.length + 2 > maxLen) {
      chunks.push(buf);
      buf = b;
    } else {
      buf = buf ? `${buf}\n\n${b}` : b;
    }
    if (buf.length > maxLen * 1.6) {
      chunks.push(buf);
      buf = '';
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}
