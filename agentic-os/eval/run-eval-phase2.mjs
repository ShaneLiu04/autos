// Phase-2 evaluation on NEW fields NOT present in the default alias dictionary.
// Corpus A: Chinese business fields (转化率/客单价/毛利率/时延预算) with an EXTERNAL alias JSON loaded at runtime.
// Corpus B: unknown English snake_case fields queried in English — tests generic key splitting/unit inference without any alias entry.
// >=100 queries per corpus, 3 seeds, bootstrap 95% CI.
// Usage: npm run eval:phase2
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { EventBus } from '../server/events.js';
import { ContentRuntime } from '../server/content-runtime.js';
import { LlmClient } from '../server/llm.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOPICS = ['支付', '搜索', '内容', '终端', '云'];
const VARIANTS = 20; // 5 × 20 = 100 docs per corpus
const SEEDS = [11, 22, 33];
const PER_SEED_QUERIES = 35; // 105 queries per corpus

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
function shuffle(a, rand) {
  const arr = [...a];
  for (let i = arr.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
function bootstrapCI(hits, seed = 7) {
  const rand = seededRandom(seed);
  const n = hits.length || 1;
  const means = [];
  for (let b = 0; b < 500; b += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += hits[Math.floor(rand() * n)];
    means.push(sum / n);
  }
  means.sort((a, b) => a - b);
  return { low: Number((means[Math.floor(means.length * 0.025)] * 100).toFixed(1)), high: Number((means[Math.floor(means.length * 0.975)] * 100).toFixed(1)) };
}

function buildPhase2Corpus(ws, kind) {
  const manifest = [];
  let n = 0;
  for (const topic of TOPICS) {
    for (let v = 1; v <= VARIANTS; v += 1) {
      n += 1;
      const structure = n % 3; // 0 md, 1 csv, 2 json
      const f = { conversion: 20 + ((n * 7) % 70), arpu: 30 + ((n * 11) % 80), margin: 10 + ((n * 5) % 50), latency: 80 + ((n * 13) % 200) };
      const code = `P2-${n}`;
      const rel = `phase2/${kind}/${topic}-${String(v).padStart(2, '0')}.${structure === 0 ? 'md' : structure === 1 ? 'csv' : 'json'}`;
      const abs = path.join(ws, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      let content;
      if (kind === 'cn') {
        if (structure === 0) content = `# ${topic}业务指标文档 ${v}\n\n## 指标\n- 转化率 ${f.conversion}%\n- 客单价 ${f.arpu} 元\n- 毛利率 ${f.margin}%\n- 时延预算 ${f.latency} ms\n\n编号：${code}\n`;
        else if (structure === 1) content = `编号,主题,转化率,客单价,毛利率,时延预算\n${code},${topic},${f.conversion},${f.arpu},${f.margin},${f.latency}\n`;
        else content = JSON.stringify({ code, topic, conversion_rate: f.conversion, arpu: f.arpu, gross_margin: f.margin, latency_budget_ms: f.latency }, null, 2);
      } else {
        if (structure === 0) content = `# ${topic} metrics doc ${v}\n\n- conversion_rate ${f.conversion}%\n- arpu ${f.arpu}\n- gross_margin ${f.margin}%\n- latency_budget_ms ${f.latency}\n\ncode ${code}\n`;
        else if (structure === 1) content = `code,topic,conversion_rate,arpu,gross_margin,latency_budget_ms\n${code},${topic},${f.conversion},${f.arpu},${f.margin},${f.latency}\n`;
        else content = JSON.stringify({ code, topic, conversion_rate: f.conversion, arpu: f.arpu, gross_margin: f.margin, latency_budget_ms: f.latency }, null, 2);
      }
      fs.writeFileSync(abs, content, 'utf8');
      manifest.push({ rel, topic, v, structure, ...f });
    }
  }
  return manifest;
}

function makeQueries(manifest, kind) {
  const queries = [];
  for (const seed of SEEDS) {
    const rand = seededRandom(seed);
    const picked = shuffle(manifest, rand).slice(0, PER_SEED_QUERIES);
    picked.forEach((m, i) => {
      const q = kind === 'cn'
        ? i % 2 === 0
          ? `${m.topic}业务里转化率 ${m.conversion}% 且客单价 ${m.arpu} 元的文档`
          : `${m.topic}业务毛利 ${m.margin}% 时延预算 ${m.latency} ms 的记录`
        : i % 2 === 0
          ? `${m.topic} metrics with conversion_rate ${m.conversion} and arpu ${m.arpu}`
          : `${m.topic} doc with gross_margin ${m.margin} and latency_budget_ms ${m.latency}`;
      queries.push({ query: q, target: m.rel, topic: m.topic, structure: m.structure, seed });
    });
  }
  return queries;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * arr.length) - 1))].toFixed(3));
}

async function evalSet(content, queries, strategy) {
  const hits = [];
  const lat = [];
  const byStructure = {};
  const bySeed = {};
  for (const q of queries) {
    const t0 = performance.now();
    const res = await content.searchWithEmbedding(q.query, { limit: 5, strategy });
    lat.push(performance.now() - t0);
    const idx = res.findIndex((r) => r.path === q.target);
    hits.push({ top1: idx === 0 ? 1 : 0, top5: idx >= 0 && idx < 5 ? 1 : 0 });
    const key = `s${q.structure}`;
    byStructure[key] = byStructure[key] || { n: 0, top1: 0, top5: 0 };
    byStructure[key].n += 1;
    if (idx === 0) byStructure[key].top1 += 1;
    if (idx >= 0 && idx < 5) byStructure[key].top5 += 1;
    const skey = `seed-${q.seed}`;
    bySeed[skey] = bySeed[skey] || { n: 0, top1: 0, top5: 0 };
    bySeed[skey].n += 1;
    if (idx === 0) bySeed[skey].top1 += 1;
    if (idx >= 0 && idx < 5) bySeed[skey].top5 += 1;
  }
  const n = queries.length || 1;
  for (const s of Object.values(byStructure)) {
    s.top1Pct = Number(((s.top1 / s.n) * 100).toFixed(1));
    s.top5Pct = Number(((s.top5 / s.n) * 100).toFixed(1));
    delete s.top1; delete s.top5;
  }
  for (const s of Object.values(bySeed)) {
    s.top1Pct = Number(((s.top1 / s.n) * 100).toFixed(1));
    s.top5Pct = Number(((s.top5 / s.n) * 100).toFixed(1));
    delete s.top1; delete s.top5;
  }
  return {
    strategy,
    queries: n,
    top1: Number(((hits.reduce((a, b) => a + b.top1, 0) / n) * 100).toFixed(1)),
    top5: Number(((hits.reduce((a, b) => a + b.top5, 0) / n) * 100).toFixed(1)),
    top1CI95: bootstrapCI(hits.map((h) => h.top1)),
    top5CI95: bootstrapCI(hits.map((h) => h.top5)),
    p50Ms: percentile(lat, 50),
    p95Ms: percentile(lat, 95),
    byStructure,
    bySeed,
  };
}

const llm = new LlmClient({ baseUrl: '', apiKey: '', model: '' });
const dictFile = path.join(ROOT, 'eval', 'aliases-phase2.json');
const mk = async (ws, fieldAliases) => {
  const db = openDb(':memory:');
  const c = new ContentRuntime({ db, bus: new EventBus(db), workspaceDir: ws, llm, fieldAliases });
  c.scan({ emit: false });
  for (const f of db.prepare('SELECT * FROM files').all()) await c.understand(f);
  return c;
};

const wsA = fs.mkdtempSync(path.join(os.tmpdir(), 'agenticos-p2a-'));
const manifestA = buildPhase2Corpus(wsA, 'cn');
const queriesA = makeQueries(manifestA, 'cn');
const contentNoDict = await mk(wsA, null);
const contentWithDict = await mk(wsA, dictFile);
const aNoDict = await evalSet(contentNoDict, queriesA, 'hybrid');
const aWithDict = await evalSet(contentWithDict, queriesA, 'hybrid');

const wsB = fs.mkdtempSync(path.join(os.tmpdir(), 'agenticos-p2b-'));
const manifestB = buildPhase2Corpus(wsB, 'en');
const queriesB = makeQueries(manifestB, 'en');
const contentB = await mk(wsB, null);
const bHybrid = await evalSet(contentB, queriesB, 'hybrid');
const bLexical = await evalSet(contentB, queriesB, 'lexical');

const gateThresholds = {
  phase2CNWithExternalDictTop5Floor: 85,
  phase2CNExternalDictTop5NoWorse: `withDict ${aWithDict.top5} >= withoutDict ${aNoDict.top5}`,
  phase2UnknownEnglishTop5Floor: 75,
  phase2UnknownEnglishTop1Floor: 40,
  phase2UnknownEnglishHybridBeatsLexicalTop1: `hybrid ${bHybrid.top1} > lexical ${bLexical.top1}`,
};
const gates = {
  phase2CNWithExternalDictTop5: aWithDict.top5 >= gateThresholds.phase2CNWithExternalDictTop5Floor,
  phase2CNExternalDictTop5NoWorse: aWithDict.top5 >= aNoDict.top5,
  phase2UnknownEnglishTop5: bHybrid.top5 >= gateThresholds.phase2UnknownEnglishTop5Floor,
  phase2UnknownEnglishTop1Floor: bHybrid.top1 >= gateThresholds.phase2UnknownEnglishTop1Floor,
  phase2UnknownEnglishHybridBeatsLexicalTop1: bHybrid.top1 > bLexical.top1,
};
const report = {
  generatedAt: new Date().toISOString(),
  kind: 'phase-2 unseen-field evaluation (external dictionary + unknown English fields)',
  honestScope: 'Synthetic phase-2 corpora with fields not present in the default alias dictionary; 100 files / 105 queries (3 seeds × 35) each, bootstrap CI. External dict supplies only the 4 field aliases; Corpus B requires no dict. Still synthetic, not a generalization proof.',
  corpus: {
    A: { files: manifestA.length, queries: queriesA.length, seeds: SEEDS, fields: ['转化率', '客单价', '毛利率', '时延预算'], externalDict: 'eval/aliases-phase2.json' },
    B: { files: manifestB.length, queries: queriesB.length, seeds: SEEDS, fields: ['conversion_rate', 'arpu', 'gross_margin', 'latency_budget_ms'], aliasDict: false },
  },
  results: {
    A_withoutDict: aNoDict,
    A_withExternalDict: aWithDict,
    B_unknownEnglish_hybrid: bHybrid,
    B_unknownEnglish_lexical: bLexical,
  },
  gates,
  gateThresholds,
};
fs.writeFileSync(path.join(ROOT, 'eval', 'report-phase2.json'), JSON.stringify(report, null, 2), 'utf8');
console.log('=== Phase-2 Unseen-Field Evaluation (3 seeds, >=100 queries/corpus) ===');
const f = (r) => `${r.top1}% [${r.top1CI95.low},${r.top1CI95.high}] / ${r.top5}% [${r.top5CI95.low},${r.top5CI95.high}] (${r.queries}q)`;
console.log(`Corpus A (CN new fields): withoutDict ${f(aNoDict)} | withExternalDict ${f(aWithDict)}`);
console.log(`Corpus B (unknown English snake fields): hybrid ${f(bHybrid)} | lexical ${f(bLexical)}`);
console.log(`gates: ${Object.entries(gates).map(([k, v]) => `${k}=${v}`).join(', ')}`);
console.log('report written to eval/report-phase2.json');
if (Object.values(gates).some((v) => !v)) process.exitCode = 1;
