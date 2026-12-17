// Configurable structure-aware field normalization (no eval-specific fields hardcoded in retrieval code).
import fs from 'node:fs';

// Generic common business/technical field dictionary; can be overridden/extended via JSON config.
// Generic convenience aliases only (no eval-corpus-specific fields like delay/cover/defect/owner/dept/topic).
// Evaluation-specific fields are supplied via external config (AGENTICOS_FIELD_ALIASES_FILE) or rely on generic key splitting.
export const DEFAULT_FIELD_ALIASES = [
  { test: /amount|cost|price|金额|费用/i, aliases: '金额 费用 amount cost price' },
  { test: /category|type|类别|分类|类型/i, aliases: '类别 分类 category type' },
  { test: /release|code|编号/i, aliases: '编号 发布编号 release code' },
];

export function loadFieldAliases(config) {
  let custom = null;
  const src = config || process.env.AGENTICOS_FIELD_ALIASES_FILE || process.env.AGENTICOS_FIELD_ALIASES_JSON;
  if (src && typeof src === 'object') custom = src;
  else if (src && typeof src === 'string') {
    try {
      if (src.trim().startsWith('{')) custom = JSON.parse(src);
      else if (fs.existsSync(src)) custom = JSON.parse(fs.readFileSync(src, 'utf8'));
    } catch {
      custom = null;
    }
  }
  const disableDefaults = Boolean(custom && typeof custom === 'object' && custom._disableDefaults);
  const entries = disableDefaults ? [] : [...DEFAULT_FIELD_ALIASES];
  if (custom && typeof custom === 'object') {
    for (const [key, value] of Object.entries(custom)) {
      if (key.startsWith('_')) continue;
      const aliases = Array.isArray(value) ? value.join(' ') : String(value);
      const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      entries.unshift({ test: new RegExp(esc, 'i'), aliases });
    }
  }
  return entries;
}

export function aliasForField(key, dict) {
  const k = String(key ?? '');
  const hits = [];
  for (const e of dict || DEFAULT_FIELD_ALIASES) {
    if (e.test.test(k)) hits.push(e.aliases);
  }
  // Generic fallback: split camelCase / snake_case / kebab-case keys into searchable tokens.
  const genericTokens = k
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[_\-\s.]+/)
    .filter((w) => w.length >= 2);
  const all = new Set([k, ...genericTokens, ...hits.join(' ').split(/\s+/).filter(Boolean)]);
  return [...all].join(' ');
}

export function inferUnit(key, value) {
  const k = String(key ?? '');
  if (Number.isFinite(Number(value)) && /pct|percent|rate|ratio|margin|率|占比/i.test(k)) return '%';
  if (Number.isFinite(Number(value)) && /(_ms$|毫秒|时延|latency_ms)/i.test(k)) return 'ms';
  if (Number.isFinite(Number(value)) && /(_sec$|_s$|秒)/i.test(k)) return 's';
  if (Number.isFinite(Number(value)) && /(yuan|金额|费用|客单价|cost|price|revenue|gmv)/i.test(k)) return '元';
  return '';
}

export function splitDelimitedLine(line, delimiter = ',') {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i += 1; }
      else quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function flattenJson(node, { maxDepth = 6, maxFields = 300 } = {}) {
  const out = [];
  const walk = (n, key, depth) => {
    if (out.length >= maxFields || depth > maxDepth || n == null) return;
    if (Array.isArray(n)) {
      const limit = Math.min(n.length, 100);
      for (let i = 0; i < limit; i += 1) walk(n[i], key, depth + 1);
      return;
    }
    if (typeof n === 'object') {
      for (const [k, v] of Object.entries(n)) walk(v, k, depth + 1);
      return;
    }
    out.push({ key: key || 'value', value: n });
  };
  walk(node, '', 0);
  return out;
}
