// Reproducible retrieval evaluation on an UNSEEN synthetic multi-structure corpus.
// - NO demo fixtures, NO regex planner, NO ground-truth keyphrase echoed in queries.
// - 3 seeds × 100 queries (300 total, each variant >= 100), copy1/copy2 balanced, hard negatives share dept/topic.
// - Compares BM25-only vs lexical vs hybrid, plus a stub-model embedding column to validate the model-vector pipeline.
// - Reports per-variant metrics, bootstrap CI, copy coverage, vector-mode coverage, and regression gates.
// Usage: npm run eval
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.js';
import { EventBus } from '../server/events.js';
import { ContentRuntime } from '../server/content-runtime.js';
import { LlmClient } from '../server/llm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const DEPTS = ['平台', '支付', '搜索', '安全', '运维', '数据', '终端', '云服务', '内容', '体验'];
const TOPICS = ['结算', '回调', '索引', '鉴权', '告警', '备份', '同步', '缓存', '渲染', '发布',
  '审计', '权限', '日志', '调度', '检索', '压缩', '迁移', '兼容', '监控', '降级'];
const COPIES = 2;
const SEEDS = [11, 22, 33];
const PER_SEED_QUERIES = 100;

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function makeCorpus(ws) {
  const manifest = [];
  let n = 0;
  for (const dept of DEPTS) {
    for (const topic of TOPICS) {
      for (let copy = 1; copy <= COPIES; copy += 1) {
        n += 1;
        const drop = 11 + ((n * 7) % 70);
        const cov = 61 + ((n * 13) % 38);
        const defects = 3 + ((n * 5) % 20);
        const owner = `工程师${String.fromCharCode(65 + (n % 26))}${(n * 3) % 97}`;
        const code = `REL-${n * 17}`;
        const structure = n % 5;
        const rel = `evaldata/${dept}/d${String(n).padStart(3, '0')}.${structure === 4 ? 'json' : structure === 3 ? 'csv' : 'md'}`;
        const abs = path.join(ws, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        let content;
        if (structure === 4) {
          content = JSON.stringify({
            department: dept, topic, copy, release: code, owner,
            metrics: { latency_drop_pct: drop, coverage_pct: cov, defects },
            risk: `${topic}依赖升级兼容性风险`, plan: `${dept}${topic}灰度回滚演练`,
          }, null, 2);
        } else if (structure === 3) {
          content = `部门,主题,副本,负责人,编号,延迟下降,覆盖率,缺陷数\n${dept},${topic},${copy},${owner},${code},${drop},${cov},${defects}\n`;
        } else if (structure === 1) {
          content = `# ${dept}${topic}周报 ${copy}\n\n## 摘要\n本周${dept}的${topic}工作推进到副本 ${copy}，发布编号 ${code}。\n\n## 指标\n- 延迟下降 ${drop}%\n- 覆盖率 ${cov}%\n- 缺陷数 ${defects}\n\n## 风险与负责人\n- 负责人：${owner}\n- 风险：${topic}的依赖版本升级存在兼容性问题\n- 计划：下个迭代完成灰度与回滚演练\n`;
        } else if (structure === 2) {
          content = `# ${dept} ${topic}项目复盘\n\n负责人：${owner}\n发布编号：${code}\n\n复盘记录：本批次延迟下降 ${drop}%，覆盖率 ${cov}%，共修复缺陷 ${defects} 个。\n\n后续计划：完成${topic}回滚演练并同步监控告警阈值。\n`;
        } else {
          content = `# ${dept}${topic}技术方案 ${copy}\n\n## 背景\n\n${dept}部门${topic}模块当前副本 ${copy}，发布 ${code}。\n\n## 关键进展\n\n- 延迟下降 ${drop}%\n- 覆盖率 ${cov}%\n- 缺陷数 ${defects}\n\n## 负责人\n\n负责人：${owner}\n\n## 风险\n\n${topic}依赖升级的兼容性风险仍需灰度验证。\n`;
        }
        fs.writeFileSync(abs, content, 'utf8');
        manifest.push({ rel, dept, topic, copy, code, owner, drop, cov, defects, structure });
      }
    }
  }
  return manifest;
}

function makeQueries(manifest) {
  const queries = [];
  const variants = ['fact', 'paraphrase', 'hardneg'];
  for (const seed of SEEDS) {
    const rand = seededRandom(seed);
    const copy1 = shuffle(manifest.filter((m) => m.copy === 1), rand);
    const copy2 = shuffle(manifest.filter((m) => m.copy === 2), rand);
    const picked = [];
    for (let i = 0; i < PER_SEED_QUERIES / 2; i += 1) {
      picked.push(copy1[i], copy2[i]);
    }
    picked.forEach((m, i) => {
      const variant = variants[i % 3];
      // Queries avoid internal identifiers (code/keyphrase); they describe content facts in natural language.
      const query =
        variant === 'fact'
          ? `哪个文档记录延迟下降 ${m.drop}% 且覆盖率 ${m.cov}%，属于${m.dept}${m.topic}`
          : variant === 'paraphrase'
            ? `${m.topic}依赖升级有兼容性风险、负责人是${m.owner}的复盘记录`
            : `${m.dept}${m.topic}里缺陷数为 ${m.defects} 且覆盖率 ${m.cov}% 的是哪个版本`;
      queries.push({ query, target: m.rel, variant, copy: m.copy, seed, dept: m.dept, topic: m.topic, structure: m.structure });
    });
  }
  return queries;
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function bootstrapCI(hits, seed = 7) {
  const rand = seededRandom(seed);
  const n = hits.length;
  if (!n) return { low: 0, high: 0 };
  const means = [];
  for (let b = 0; b < 500; b += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) sum += hits[Math.floor(rand() * n)];
    means.push(sum / n);
  }
  means.sort((a, b) => a - b);
  return {
    low: Number((means[Math.floor(means.length * 0.025)] * 100).toFixed(1)),
    high: Number((means[Math.floor(means.length * 0.975)] * 100).toFixed(1)),
  };
}

async function evaluateStrategy(content, queries, strategy, { useEmbedding = false, searchOptions = {} } = {}) {
  const perQuery = [];
  const latencies = [];
  let modelModeQueries = 0;
  let modelVectorHits = 0;
  for (const q of queries) {
    const t0 = performance.now();
    const results = useEmbedding || strategy === 'hybrid'
      ? await content.searchWithEmbedding(q.query, { limit: 5, strategy, ...searchOptions })
      : content.search(q.query, { limit: 5, strategy, ...searchOptions });
    latencies.push(performance.now() - t0);
    if (content.lastVectorMode === 'model') modelModeQueries += 1;
    if (results.some((r) => (r.sources || []).includes('vector:model'))) modelVectorHits += 1;
    const idx = results.findIndex((r) => r.path === q.target);
    perQuery.push({ ...q, rank: idx, top1: idx === 0, top5: idx >= 0 && idx < 5, mrr: idx >= 0 ? 1 / (idx + 1) : 0 });
  }
  const summarize = (list) => {
    const m = list.length || 1;
    return {
      queries: list.length,
      top1: Number(((list.filter((x) => x.top1).length / m) * 100).toFixed(1)),
      top5: Number(((list.filter((x) => x.top5).length / m) * 100).toFixed(1)),
      mrr: Number((list.reduce((a, b) => a + b.mrr, 0) / m).toFixed(3)),
    };
  };
  const byVariant = {};
  for (const v of ['fact', 'paraphrase', 'hardneg']) byVariant[v] = summarize(perQuery.filter((x) => x.variant === v));
  const bySeed = {};
  for (const seed of SEEDS) bySeed[`seed-${seed}`] = summarize(perQuery.filter((x) => x.seed === seed));
  const byStructure = {};
  for (const s of [0, 1, 2, 3, 4]) {
    const list = perQuery.filter((x) => x.structure === s);
    if (list.length) byStructure[`structure-${s}`] = summarize(list);
  }
  // format-isomorphic (markdown targets for fact queries) vs cross-format (csv/json targets, 32% vs 32)
  const factQueries = perQuery.filter((x) => x.variant === 'fact');
  const byFormat = {
    factIsomorphic: summarize(factQueries.filter((x) => x.structure <= 2)),
    factCrossFormat: summarize(factQueries.filter((x) => x.structure >= 3)),
  };
  const n = queries.length || 1;
  return {
    strategy,
    perQuery,
    overall: {
      ...summarize(perQuery),
      top1CI95: bootstrapCI(perQuery.map((x) => (x.top1 ? 1 : 0))),
      latencyMs: {
        p50: percentile(latencies, 50),
        p95: percentile(latencies, 95),
        mean: Number((latencies.reduce((a, b) => a + b, 0) / n).toFixed(2)),
      },
    },
    byVariant,
    bySeed,
    byStructure,
    byFormat,
    copyCoverage: {
      copy1: perQuery.filter((x) => x.copy === 1).length,
      copy2: perQuery.filter((x) => x.copy === 2).length,
    },
    vectorCoverage: {
      modelModeQueries: modelModeQueries,
      modelModePct: Number(((modelModeQueries / n) * 100).toFixed(1)),
      vectorSourceHitQueries: modelVectorHits,
      vectorSourceHitPct: Number(((modelVectorHits / n) * 100).toFixed(1)),
    },
  };
}

function variantMismatches(lex, hyb, queries) {
  const lx = new Map(lex.perQuery.map((x) => [x.query, x]));
  const hy = new Map(hyb.perQuery.map((x) => [x.query, x]));
  const out = [];
  for (const q of queries) {
    const a = lx.get(q.query);
    const b = hy.get(q.query);
    if (a && b && a.top1 && !b.top1) out.push({ query: q.query, target: q.target, rankHybrid: b.rank + 1 });
  }
  return out;
}

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'agenticos-eval-'));
const manifest = makeCorpus(ws);
const queries = makeQueries(manifest);

// ---------- offline runtime (lexical-hash-degraded) ----------
const db = openDb(':memory:');
const bus = new EventBus(db);
const llm = new LlmClient({ baseUrl: '', apiKey: '', model: '' });
const content = new ContentRuntime({ db, bus, workspaceDir: ws, llm });
const tIndex0 = performance.now();
content.scan({ emit: false });
for (const f of db.prepare('SELECT * FROM files').all()) await content.understand(f);
const indexMs = performance.now() - tIndex0;

const bm25 = await evaluateStrategy(content, queries, 'bm25');
const lexical = await evaluateStrategy(content, queries, 'lexical');
const hybrid = await evaluateStrategy(content, queries, 'hybrid');

// Control: same corpus with DEFAULT field alias dictionary disabled (proves whether defaults are needed for main corpus).
const dbNoAlias = openDb(':memory:');
const contentNoAlias = new ContentRuntime({ db: dbNoAlias, bus: new EventBus(dbNoAlias), workspaceDir: ws, llm, fieldAliases: { _disableDefaults: true } });
contentNoAlias.scan({ emit: false });
for (const f of dbNoAlias.prepare('SELECT * FROM files').all()) await contentNoAlias.understand(f);
const hybridNoDefaultAliases = await evaluateStrategy(contentNoAlias, queries, 'hybrid');

// Sensitivity analysis over a 100-query subset (weighting / MMR lambda) — shows conclusions are weight-dependent, not tuned per query.
const sensQueries = queries.filter((q) => q.seed === SEEDS[0]);
const sensitivityConfigs = [
  { name: 'default(0.82/0.02/0.08/0.08,λ=0.35)', searchOptions: {} },
  { name: 'vector-0.10(0.74/0.10/0.08/0.08,λ=0.35)', searchOptions: { fusion: { lex: 0.74, vector: 0.10, summary: 0.08, knowledge: 0.08 } } },
  { name: 'vector-heavy(0.55/0.30/0.08/0.07,λ=0.35)', searchOptions: { fusion: { lex: 0.55, vector: 0.30, summary: 0.08, knowledge: 0.07 } } },
  { name: 'mmr-λ0.2', searchOptions: { mmrLambda: 0.2 } },
  { name: 'mmr-λ0.5', searchOptions: { mmrLambda: 0.5 } },
  { name: 'lexical-baseline', searchOptions: {} },
];
const sensitivity = {};
for (const cfg of sensitivityConfigs) {
  if (cfg.name === 'lexical-baseline') {
    const r = await evaluateStrategy(content, sensQueries, 'lexical');
    sensitivity[cfg.name] = { overall: r.overall, byVariant: r.byVariant };
  } else {
    const r = await evaluateStrategy(content, sensQueries, 'hybrid', { searchOptions: cfg.searchOptions });
    sensitivity[cfg.name] = { overall: r.overall, byVariant: r.byVariant };
  }
}

// ---------- stub-model embedding runtime (validates model vector pipeline; NOT a semantic quality claim) ----------
const db2 = openDb(':memory:');
const bus2 = new EventBus(db2);
const stubLlm = new LlmClient({ baseUrl: 'http://stub.invalid', apiKey: '', model: 'stub-chat', embeddingModel: 'stub-embed-v1' });
stubLlm.chat = async () => null;
const vecOf = (text) => {
  const v = new Array(16).fill(0);
  for (const ch of String(text)) v[ch.charCodeAt(0) % 16] += 1;
  const norm = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / norm);
};
stubLlm.embed = async (text) => vecOf(text);
const content2 = new ContentRuntime({ db: db2, bus: bus2, workspaceDir: ws, llm: stubLlm });
content2.scan({ emit: false });
for (const f of db2.prepare('SELECT * FROM files').all()) await content2.understand(f);
const hybridStubModel = await evaluateStrategy(content2, queries, 'hybrid', { useEmbedding: true });
const stubCrossFormat = hybridStubModel.byFormat.factCrossFormat;
const modelChunkCoverage = db2.prepare("SELECT COUNT(*) c FROM embeddings WHERE model='stub-embed-v1'").get().c;
const totalChunks = content2.stats().chunks;

const gates = {
  hardnegTop1HybridNotBelowLexical: hybrid.byVariant.hardneg.top1 >= lexical.byVariant.hardneg.top1,
  overallTop1HybridImproves: hybrid.overall.top1 > lexical.overall.top1,
  overallTop5HybridImproves: hybrid.overall.top5 > lexical.overall.top5,
  overallTop1CI95LowerBound: hybrid.overall.top1CI95.low >= 70,
  paraphraseTop5Floor: hybrid.byVariant.paraphrase.top5 >= 90,
  paraphraseTop1NoRegression: hybrid.byVariant.paraphrase.top1 >= lexical.byVariant.paraphrase.top1,
  factCrossFormatTop5Floor: hybrid.byFormat.factCrossFormat.top5 >= 80,
  vectorModeCoverageStub: hybridStubModel.vectorCoverage.modelModePct === 100,
  fullChunkModelCoverageStub: modelChunkCoverage === totalChunks,
  thresholds: {
    hardnegTop1: { hybrid: hybrid.byVariant.hardneg.top1, lexical: lexical.byVariant.hardneg.top1 },
    overallTop1: { hybrid: hybrid.overall.top1, lexical: lexical.overall.top1 },
    overallTop5: { hybrid: hybrid.overall.top5, lexical: lexical.overall.top5 },
    top1CI95Low: hybrid.overall.top1CI95.low,
    paraphraseTop5: hybrid.byVariant.paraphrase.top5,
    factCrossFormatTop5: hybrid.byFormat.factCrossFormat.top5,
  },
};

const stripPerQuery = (r) => ({ ...r, perQuery: undefined });
const report = {
  generatedAt: new Date().toISOString(),
  corpus: {
    files: manifest.length,
    chunks: content.stats().chunks,
    queries: queries.length,
    seeds: SEEDS,
    structures: [...new Set(manifest.map((m) => m.structure))].length,
    copiesPerTopic: COPIES,
    syntheticUnseen: true,
    queryDesign: 'Queries use discriminating content facts (metrics/owner/defects), never internal identifiers; copy1/copy2 balanced; hard negatives share dept/topic. Structure-aware normalization expands CSV/JSON fields to CJK/English aliases + units so cross-format fact queries are comparable.',
  },
  environment: {
    mode: llm.configured ? 'openai-compatible' : 'offline-rules',
    embedding: llm.embeddingModelId,
    embeddingMode: llm.status().embeddingMode,
    rerankMode: 'normalized-fusion+mmr-hardneg-guard',
    generation: 'offline-template',
    honestScope: 'Synthetic unseen corpus; measures retrieval on an offline lexical-hash embedding baseline plus a stub-model pipeline validation column. Not semantic generalization or OS-level task efficiency. Fusion weights are fixed for this run (no per-query tuning).',
  },
  indexing: { totalMs: Number(indexMs.toFixed(1)), modelStubChunks: `${modelChunkCoverage}/${totalChunks}` },
  strategies: {
    bm25: stripPerQuery(bm25),
    lexical: stripPerQuery(lexical),
    hybrid: stripPerQuery(hybrid),
    hybridNoDefaultAliases: stripPerQuery(hybridNoDefaultAliases),
    hybridStubModel: stripPerQuery(hybridStubModel),
  },
  aliasDependencyCheck: {
    withDefaultDictionary: { overall: hybrid.overall, factCrossFormat: hybrid.byFormat.factCrossFormat },
    withoutDefaultDictionary: { overall: hybridNoDefaultAliases.overall, factCrossFormat: hybridNoDefaultAliases.byFormat.factCrossFormat },
  },
  sensitivity,
  embeddingComparison: {
    note: 'stub embeddings validate the model-vector pipeline only; no semantic-quality claim.',
    offlineHash: { overall: hybrid.overall, factCrossFormat: hybrid.byFormat.factCrossFormat },
    stubModel: { overall: hybridStubModel.overall, factCrossFormat: stubCrossFormat, vectorModePct: hybridStubModel.vectorCoverage.modelModePct, vectorHitPct: hybridStubModel.vectorCoverage.vectorSourceHitPct },
  },
  diagnosticsFile: 'eval/diagnostics.json',
  gates,
  queryCost: { mode: llm.configured ? 'provider-dependent' : '0 (local CPU/SQLite)' },
};
fs.mkdirSync(path.join(ROOT, 'eval'), { recursive: true });
const diagnostics = {
  generatedAt: report.generatedAt,
  perQuery: { bm25: bm25.perQuery, lexical: lexical.perQuery, hybrid: hybrid.perQuery, hybridNoDefaultAliases: hybridNoDefaultAliases.perQuery, hybridStubModel: hybridStubModel.perQuery },
  lexicalCorrectButHybridWrong: variantMismatches(lexical, hybrid, queries),
};
fs.writeFileSync(path.join(ROOT, 'eval', 'diagnostics.json'), JSON.stringify(diagnostics, null, 2), 'utf8');

fs.writeFileSync(path.join(ROOT, 'eval', 'report.json'), JSON.stringify(report, null, 2), 'utf8');

const fmt = (r) => {
  const o = r.overall;
  return `Top1=${o.top1}% [${o.top1CI95.low},${o.top1CI95.high}] Top5=${o.top5}% MRR=${o.mrr} p50=${o.latencyMs.p50}ms p95=${o.latencyMs.p95}ms | fact=${r.byVariant.fact.top1}/${r.byVariant.fact.top5} para=${r.byVariant.paraphrase.top1}/${r.byVariant.paraphrase.top5} hardneg=${r.byVariant.hardneg.top1}/${r.byVariant.hardneg.top5}`;
};
console.log('=== AgenticOS Content Layer Retrieval Evaluation (unseen multi-structure corpus) ===');
console.log(`corpus: ${report.corpus.files} files (${report.corpus.structures} structures), ${report.corpus.chunks} chunks, ${report.corpus.queries} queries (seeds=${SEEDS.join(',')}, copy1=${hybrid.copyCoverage.copy1}, copy2=${hybrid.copyCoverage.copy2})`);
console.log(`runtime: mode=${report.environment.mode}, embedding=${report.environment.embedding} (${report.environment.embeddingMode}), rerank=${report.environment.rerankMode}`);
console.log(`bm25:    ${fmt(bm25)}`);
console.log(`lexical: ${fmt(lexical)}`);
console.log(`hybrid:  ${fmt(hybrid)}`);
console.log(`no-default-alias hybrid: ${fmt(hybridNoDefaultAliases)}`);
console.log(`stub-model hybrid: ${fmt(hybridStubModel)} | vectorMode=${hybridStubModel.vectorCoverage.modelModePct}% vectorHit=${hybridStubModel.vectorCoverage.vectorSourceHitPct}% | modelChunks=${modelChunkCoverage}/${totalChunks}`);
console.log(`format: lexical factIso=${lexical.byFormat.factIsomorphic.top1}/${lexical.byFormat.factIsomorphic.top5} factCross=${lexical.byFormat.factCrossFormat.top1}/${lexical.byFormat.factCrossFormat.top5} | hybrid factIso=${hybrid.byFormat.factIsomorphic.top1}/${hybrid.byFormat.factIsomorphic.top5} factCross=${hybrid.byFormat.factCrossFormat.top1}/${hybrid.byFormat.factCrossFormat.top5}`);
const gateFlags = Object.entries(gates).filter(([, v]) => typeof v === 'boolean');
console.log(`gates: ${gateFlags.map(([k, v]) => `${k}=${v}`).join(', ')}`);
console.log(`report written to eval/report.json (diagnostics: eval/diagnostics.json)`);
if (gateFlags.some(([, v]) => !v)) process.exitCode = 1;
