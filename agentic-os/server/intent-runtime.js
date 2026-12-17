import { sha1 } from './text-utils.js';
import { classifyHeuristic } from './planner.js';

export class IntentRuntime {
  constructor({ db, bus, llm, agent }) {
    this.db = db;
    this.bus = bus;
    this.llm = llm;
    this.agent = agent;
  }

  parseInput(input) {
    const raw = typeof input === 'string' ? { text: input } : { ...input };
    let text = String(raw.text || '').trim();
    const source = raw.source || 'intent-bar';
    const base = { text, source, selection: raw.selection || '', surfaceId: raw.surfaceId || null, voice: Boolean(raw.voice), force: Boolean(raw.force) };

    const section = text.match(/^\/(?:section|SECTION)[-_]?[^\s]+/);
    if (section) return { ...base, action: 'section-edit' };

    const newapp = text.match(/^\/newapp\s+([\s\S]+)$/i);
    if (newapp) return { ...base, action: 'newapp', text: newapp[1].trim() };

    const tpl = text.match(/^(?:\/template\s+|模板\s*)(\d+)(?:\s*\/\s*22)?\s*$/);
    if (tpl) return { ...base, action: 'template', templateNo: Number(tpl[1]) };

    const search = text.match(/^\/search\s+([\s\S]+)$/i);
    if (search) return { ...base, action: 'search', text: search[1].trim(), forceCategory: 'search' };

    const open = text.match(/^\/open\s+([\s\S]+)$/i);
    if (open) return { ...base, action: 'open', text: open[1].trim() };

    if (/^\/reindex\s*$/i.test(text)) return { ...base, action: 'reindex' };
    if (/^\/help\s*$/i.test(text)) return { ...base, action: 'help' };
    if (/^\/reset\s*$/i.test(text)) return { ...base, action: 'reset' };
    return { ...base, action: 'intent' };
  }

  cacheKey(text, surfaceId) {
    return sha1(`${String(text).toLowerCase().trim()}|${surfaceId || ''}`).slice(0, 20);
  }

  get corpusVersion() {
    const base = this.agent?.content?.corpusVersion?.() || '';
    const llm = this.llm;
    return `${base}|${llm?.modelId || 'none'}|${llm?.embeddingModelId || 'none'}|${llm?.configured ? 1 : 0}`;
  }

  get minHits() {
    return Number(process.env.AGENTICOS_ROUTE_CACHE_MIN_HITS || 2);
  }

  lookupCache(text, surfaceId) {
    const key = this.cacheKey(text, surfaceId);
    const row = this.db.prepare('SELECT * FROM route_cache WHERE key=?').get(key);
    if (!row) return null;
    // bind route cache to corpus version so content edits never reuse stale Surfaces
    if (row.corpus_version !== this.corpusVersion) {
      this.db.prepare('DELETE FROM route_cache WHERE key=?').run(key);
      return null;
    }
    const surface = this.db.prepare('SELECT id FROM surfaces WHERE id=?').get(row.surface_id);
    if (!surface) {
      this.db.prepare('DELETE FROM route_cache WHERE key=?').run(key);
      return null;
    }
    const hits = (row.hits || 1) + 1;
    this.db.prepare('UPDATE route_cache SET hits=?, updated_at=? WHERE key=?').run(hits, Date.now(), key);
    // frequency threshold: only genuinely recurring intents are promoted to L1 cache hits
    if (hits < this.minHits) return null;
    return { key, ...row, hits };
  }

  writeCache(text, contextSurfaceId, level, intent, createdSurfaceId) {
    const key = this.cacheKey(text, contextSurfaceId);
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO route_cache(key,level,intent,surface_id,hits,corpus_version,created_at,updated_at) VALUES(?,?,?,?,1,?,?,?)
         ON CONFLICT(key) DO UPDATE SET hits=hits+1, corpus_version=excluded.corpus_version, updated_at=excluded.updated_at`
      )
      .run(key, level, intent, createdSurfaceId, this.corpusVersion, now, now);
  }

  async route(parsed) {
    const text = parsed.text;
    if (parsed.action === 'section-edit') {
      return { level: 'L1', reason: '显式 /section 局部编辑命令', categoryHint: null, modelTier: 'rules' };
    }
    if (['template', 'newapp', 'search', 'open', 'reindex', 'help', 'reset'].includes(parsed.action)) {
      const map = {
        template: '显式模板指令 → 模板缓存命中',
        newapp: '显式 /newapp 指令 → 创建新 Surface',
        search: '显式 /search 指令 → 搜索知识模块',
        open: '显式 /open 指令 → 内容穿透',
        reindex: '系统维护指令',
        help: '系统帮助指令',
        reset: '系统重置指令',
      };
      return { level: 'L1', reason: map[parsed.action], categoryHint: parsed.forceCategory || null, modelTier: 'rules' };
    }
    // L1 deterministic rules (keep an escape hatch to the old world of direct actions)
    if (/^(请)?(帮我)?打开.{0,6}(计算器|记事本|设置|浏览器|终端|文件管理器|邮件|应用)/.test(text)) {
      return { level: 'L1', reason: '确定性规则：直达传统应用/系统能力（保留旧入口）', categoryHint: 'legacy', modelTier: 'rules' };
    }
    if (/^(打开|查看|列出|显示|看看).*(文件|目录|工作区|列表)|^当前(目录|界面)有|workspace/i.test(text)) {
      return { level: 'L1', reason: '规则命中：文件/目录直达意图', categoryHint: 'files', modelTier: 'rules' };
    }
    // L1 high-frequency cache
    const cached = parsed.force ? null : this.lookupCache(text, parsed.surfaceId);
    if (cached) {
      return { level: 'L1', reason: `命中高频意图缓存（第 ${cached.hits} 次）`, cachedSurfaceId: cached.surface_id, cacheKey: cached.key, modelTier: 'rules' };
    }
    // System context awareness: active selection becomes first-class context input
    if (parsed.selection) {
      return {
        level: 'L2',
        reason: '系统上下文感知：对前台选区进行轻量语义分流',
        categoryHint: 'selection',
        categorySource: 'context',
        modelTier: 'small',
      };
    }
    // L2 lightweight classification (LLM or heuristic)
    let category = classifyHeuristic(text);
    let categorySource = 'heuristic';
    let level = 'L2';
    let reason = '轻量语义分流：小模型/启发式任务分类与 Surface 预判';
    if (this.llm?.configured) {
      const llmCat = await this.llm.classifyIntent(text);
      if (llmCat?.category) {
        category = llmCat.category;
        categorySource = 'llm';
        if (llmCat.level) level = llmCat.level;
      }
    }
    const complex = /(融合|结合|生成|旅行|行程|计划|分析|整理|文档|harness|写作|风格|改写|优化|配图|引用|多源|跨|对比|总结)/i.test(text);
    if (complex && !parsed.forceCategory) {
      level = 'L3';
      reason = '复杂 Agent 编排：多步执行 · 多源融合 · 深度匹配';
    } else if (parsed.forceCategory === 'search') {
      level = 'L2';
    }
    return {
      level,
      reason,
      categoryHint: category,
      categorySource,
      cacheKey: this.cacheKey(text, parsed.surfaceId),
      modelTier: level === 'L3' ? 'large' : 'small',
    };
  }
}
