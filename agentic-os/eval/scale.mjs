// Scale benchmark with methodology: exact cosine baseline vs bucketed-LSH approx, recall@5/10, phase timings, memory.
// Usage: node eval/scale.mjs [N]  (default 10000)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { EventBus } from '../server/events.js';
import { ContentRuntime } from '../server/content-runtime.js';
import { LlmClient } from '../server/llm.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.argv[2] || process.env.SCALE_N || 10000);
const Q = 60;
const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'agenticos-scale-'));
const topics = ['支付', '搜索', '内容', '终端', '云', '安全', '数据', '渲染', '调度', '监控'];
let n = 0;
for (let d = 0; d < 100 && n < N; d += 1) {
  const dir = path.join(ws, 'scale', `d${d}`);
  fs.mkdirSync(dir, { recursive: true });
  for (let f = 0; f < 200 && n < N; f += 1) {
    n += 1;
    const t = topics[n % topics.length];
    fs.writeFileSync(path.join(dir, `f${n}.md`), `# ${t}记录 ${n}\n\n部门${n % 17} 的${t}事项，延迟下降 ${10 + (n % 70)}%，覆盖率 ${60 + (n % 40)}%，负责人工程师${n % 97}，编号 R${n * 13}。\n`, 'utf8');
  }
}
const db = openDb(':memory:');
const bus = new EventBus(db);
const llm = new LlmClient({ baseUrl: '', apiKey: '', model: '' });
const content = new ContentRuntime({ db, bus, workspaceDir: ws, llm });
const t0 = performance.now();
content.scan({ emit: false });
const indexMs = performance.now() - t0;
const chunks = content.stats().chunks;
const files = content.stats().files;
const queries = [];
for (let i = 0; i < Q; i += 1) {
  const k = 1 + ((i * 997) % N);
  queries.push({ q: `部门${k % 17} 的${topics[k % topics.length]} 延迟下降 ${10 + (k % 70)}% 覆盖率 ${60 + (k % 40)}% 编号 R${k * 13}`, target: `scale/d${Math.floor((k - 1) / 200)}/f${k}.md` });
}
function pct(arr, p) { const s = [...arr].sort((a, b) => a - b); return Number(s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))].toFixed(2)); }

async function runMode(mode) {
  if (mode === 'lsh') {
    process.env.AGENTICOS_VECTOR_LSH = '1';
    process.env.AGENTICOS_VECTOR_MAX_CANDIDATES = process.env.SCALE_MAX_CAND || '3000';
  } else {
    process.env.AGENTICOS_VECTOR_LSH = '0';
    process.env.AGENTICOS_VECTOR_MAX_CANDIDATES = '999999999';
  }
  const lat = [];
  const phaseTotals = {};
  let scanned = 0;
  const results = [];
  for (const { q } of queries) {
    const a = performance.now();
    const res = await content.searchWithEmbedding(q, { limit: 10, strategy: 'hybrid' });
    lat.push(performance.now() - a);
    scanned += content.lastVectorScanned || 0;
    for (const [k, v] of Object.entries(content.lastSearchTimings || {})) phaseTotals[k] = (phaseTotals[k] || 0) + v;
    results.push(res.map((r) => r.path));
  }
  const phases = {};
  for (const [k, v] of Object.entries(phaseTotals)) phases[k] = Number((v / Q).toFixed(2));
  return {
    mode,
    latencyMs: { p50: pct(lat, 50), p95: pct(lat, 95), max: Number(Math.max(...lat).toFixed(2)) },
    avgVectorScanned: Number((scanned / Q).toFixed(1)),
    phasesAvgMs: phases,
    results,
  };
}
const exact = await runMode('exact');
const lsh = await runMode('lsh');
function recallAt(k) {
  let hit5 = 0; let hit10 = 0;
  for (let i = 0; i < Q; i += 1) {
    const e = exact.results[i]; const l = lsh.results[i];
    const e5 = new Set(e.slice(0, k)); let got = 0;
    for (const x of l.slice(0, k)) if (e5.has(x)) got += 1;
    if (k === 5) hit5 += got / Math.min(k, e.slice(0, k).length || k);
    hit10 += got / Math.min(k, e.slice(0, k).length || k);
  }
  return Number(((hit10 / Q) * 100).toFixed(1));
}
const recall5 = recallAt(5);
const recall10 = recallAt(10);
const targetTop1Exact = exact.results.filter((r, i) => r[0] === queries[i].target).length / Q * 100;
const targetTop1Lsh = lsh.results.filter((r, i) => r[0] === queries[i].target).length / Q * 100;
const report = {
  generatedAt: new Date().toISOString(),
  files, chunks, queries: Q,
  indexingMs: Number(indexMs.toFixed(1)),
  exactBaseline: { latencyMs: exact.latencyMs, avgVectorScanned: exact.avgVectorScanned, phasesAvgMs: exact.phasesAvgMs },
  lshApprox: { latencyMs: lsh.latencyMs, avgVectorScanned: lsh.avgVectorScanned, phasesAvgMs: lsh.phasesAvgMs, maxCandidates: process.env.SCALE_MAX_CAND || '3000' },
  quality: {
    recall5VsExactPct: recall5,
    recall10VsExactPct: recall10,
    targetTop1ExactPct: Number(targetTop1Exact.toFixed(1)),
    targetTop1LshPct: Number(targetTop1Lsh.toFixed(1)),
  },
  rssMB: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1)),
  note: 'Exact = AGENTICOS_VECTOR_LSH=0 (full cosine). LSH = bucketed 12×5-bit candidate lookup capped at maxCandidates. Recall is Top-K set overlap vs exact; phase timings are per-query averages.',
};
fs.writeFileSync(path.join(ROOT, 'eval', 'scale-report.json'), JSON.stringify(report, null, 2), 'utf8');
console.log(`SCALE N=${files} chunks=${chunks} index=${report.indexingMs}ms`);
console.log(`exact: p50=${exact.latencyMs.p50}ms p95=${exact.latencyMs.p95}ms scanned=${exact.avgVectorScanned} phases=${JSON.stringify(exact.phasesAvgMs)}`);
console.log(`lsh:   p50=${lsh.latencyMs.p50}ms p95=${lsh.latencyMs.p95}ms scanned=${lsh.avgVectorScanned} phases=${JSON.stringify(lsh.phasesAvgMs)}`);
console.log(`quality: recall@5=${recall5}% recall@10=${recall10}% targetTop1 exact=${report.quality.targetTop1ExactPct}% lsh=${report.quality.targetTop1LshPct}% rss=${report.rssMB}MB`);
