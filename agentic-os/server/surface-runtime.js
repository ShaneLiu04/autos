import { getTemplate, TEMPLATES } from './templates.js';
import { shortId, truncate, sha1 } from './text-utils.js';
import { redactPII } from './security.js';

export const SECTION_TYPES = new Set([
  'markdown', 'table', 'chart', 'insights', 'timeline', 'progress', 'file-list', 'search-modules',
  'image', 'video', 'toc', 'mindmap', 'form', 'tags', 'related', 'summary', 'keypoints',
  'conclusion', 'style', 'sources', 'preview', 'actions', 'ppt', 'browser', 'dialog', 'terminal',
  'code', 'map',
]);

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

export function normalizeSections(sections = []) {
  const used = new Set();
  return sections.map((raw, i) => {
    const type = SECTION_TYPES.has(raw.type) ? raw.type : 'markdown';
    let id = String(raw.id || `SECTION-${type.toUpperCase()}-${i + 1}`).replace(/^\//, '');
    if (used.has(id)) id = `${id}-${i + 1}`;
    used.add(id);
    const span = Math.min(12, Math.max(1, Number(raw.span) || 12));
    return { id, title: raw.title || '', type, span, data: raw.data ?? {}, ...(raw.meta ? { meta: raw.meta } : {}) };
  });
}

export class SurfaceRuntime {
  constructor({ db, bus, llm, logger = () => {} }) {
    this.db = db;
    this.bus = bus;
    this.llm = llm;
    this.logger = logger;
  }

  ensureTemplates() {
    const ins = this.db.prepare(
      `INSERT INTO templates(no,name,description,layout) VALUES(?,?,?,?)
       ON CONFLICT(no) DO UPDATE SET name=excluded.name,description=excluded.description,layout=excluded.layout`
    );
    for (const t of TEMPLATES) ins.run(t.no, t.name, t.description, JSON.stringify({ order: t.order, spans: t.spans }));
    return TEMPLATES.length;
  }

  listTemplates() {
    return TEMPLATES;
  }

  pickTemplate(sections) {
    const types = new Set(sections.map((s) => s.type));
    let best = null;
    let bestScore = -1;
    for (const t of TEMPLATES) {
      const matched = t.order.filter((x) => types.has(x)).length;
      const extra = [...types].filter((x) => !t.order.includes(x)).length;
      const score = matched * 2 - extra - Math.abs(t.order.length - types.size) * 0.2;
      if (matched > 0 && score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best ? best.no : 1;
  }

  createSurface(input) {
    const now = Date.now();
    // PII guard: never persist raw phone/email/card/token values in Surface schemas.
    const sections = normalizeSections(input.sections || []).map((s) => ({ ...s, data: redactPII(s.data) }));
    const safeSources = (input.sources || []).map((s) => redactPII(s));
    const safeTitle = redactPII(input.title || '未命名内容空间');
    const safeSubtitle = redactPII(input.subtitle || '');
    const templateNo = Number(input.templateNo) || this.pickTemplate(sections);
    const id = input.id || shortId('surface');
    const schema = {
      id,
      schemaVersion: 2,
      title: safeTitle,
      subtitle: safeSubtitle,
      format: input.format || 'MD',
      templateNo,
      templateName: getTemplate(templateNo)?.name || '',
      routeModel: input.routeModel || '',
      generationMode: input.generationMode || 'offline-template',
      degraded: Boolean(input.degraded),
      sensitivity: input.sensitivity === 'private' ? 'private' : 'public',
      grid: 12,
      sections,
      sources: safeSources,
      provenance: Array.isArray(input.provenance) ? input.provenance.map((p) => redactPII(p)) : [],
    };
    this.db
      .prepare(
        `INSERT INTO surfaces(id,title,subtitle,format,template_no,schema_json,source_json,intent,route_level,created_at,updated_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        schema.title,
        schema.subtitle,
        schema.format,
        templateNo,
        JSON.stringify(schema),
        JSON.stringify(safeSources),
        redactPII(input.intent || ''),
        input.routeLevel || 'L1',
        now,
        now
      );
    this.touchViewerCache(templateNo, input.surfaceKind || 'mixed');
    this.persistVersion(id, { title: schema.title, sections }, 'created');
    this.bus?.emit('RUNTIME.SURFACE.CREATED', input.sessionId || null, { surfaceId: id, title: schema.title, templateNo }, { sensitivity: schema.sensitivity });
    return this.getSurface(id);
  }

  persistVersion(surfaceId, schema, reason = 'updated') {
    this.db
      .prepare('INSERT INTO surface_versions(surface_id,schema_json,reason,created_at) VALUES(?,?,?,?)')
      .run(surfaceId, JSON.stringify(schema), reason, Date.now());
  }

  listVersions(surfaceId) {
    return this.db
      .prepare('SELECT id, surface_id, reason, created_at FROM surface_versions WHERE surface_id=? ORDER BY id DESC LIMIT 30')
      .all(surfaceId)
      .map((r) => ({ id: r.id, surfaceId: r.surface_id, reason: r.reason, createdAt: r.created_at }));
  }

  revertVersion(surfaceId, versionId) {
    const surface = this.getSurface(surfaceId);
    if (!surface) return { error: 'surface not found' };
    const row = this.db.prepare('SELECT * FROM surface_versions WHERE id=? AND surface_id=?').get(versionId, surfaceId);
    if (!row) return { error: 'version not found' };
    const schema = JSON.parse(row.schema_json);
    surface.sections = normalizeSections(schema.sections || surface.sections);
    surface.title = schema.title || surface.title;
    const saved = this.persist(surface);
    this.persistVersion(surfaceId, { title: saved.title, sections: saved.sections }, `revert:${versionId}`);
    return saved;
  }

  updateSectionData(surfaceId, sectionId, patch = {}, reason = 'inline-edit') {
    const surface = this.getSurface(surfaceId);
    if (!surface) return { error: 'surface not found' };
    const idx = surface.sections.findIndex((s) => s.id === sectionId);
    if (idx < 0) return { error: `section not found: ${sectionId}` };
    const target = surface.sections[idx];
    const data = typeof patch === 'string' ? { content: patch } : { ...(target.data || {}), ...patch };
    surface.sections[idx] = { ...target, data };
    const saved = this.persist(surface);
    this.persistVersion(surfaceId, { title: saved.title, sections: saved.sections }, reason);
    this.bus?.emit('RUNTIME.SURFACE.SECTION_UPDATED', null, {
      surfaceId,
      sectionId,
      instruction: reason,
      changed: [sectionId],
      source: 'inline-edit',
    }, { sensitivity: saved.sensitivity });
    return { surface: saved, changed: [sectionId], sectionId };
  }

  getSurfaceForApi(id, allowSensitive = false) {
    const surface = this.getSurface(id);
    if (!surface) return null;
    if (surface.sensitivity === 'private' && !allowSensitive) return null;
    return surface;
  }

  getSurface(id) {
    const row = this.db.prepare('SELECT * FROM surfaces WHERE id=?').get(id);
    if (!row) return null;
    const schema = JSON.parse(row.schema_json);
    return {
      ...schema,
      state: row.state_json ? JSON.parse(row.state_json) : {},
      intent: row.intent,
      routeLevel: row.route_level,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listSurfaces(limit = 20, includePrivate = false) {
    return this.db
      .prepare('SELECT * FROM surfaces ORDER BY updated_at DESC LIMIT ?')
      .all(limit)
      .map((r) => {
        const schema = JSON.parse(r.schema_json || '{}');
        const sensitivity = schema.sensitivity === 'private' ? 'private' : 'public';
        return { r, schema, sensitivity };
      })
      .filter((x) => includePrivate || x.sensitivity !== 'private')
      .slice(0, limit)
      .map(({ r, sensitivity }) => ({
        id: r.id,
        title: r.title,
        subtitle: r.subtitle,
        format: r.format,
        templateNo: r.template_no,
        intent: r.intent,
        routeLevel: r.route_level,
        sensitivity,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));
  }

  persist(surface) {
    const now = Date.now();
    surface.sections = (surface.sections || []).map((s) => ({ ...s, data: redactPII(s.data) }));
    surface.title = redactPII(surface.title);
    surface.subtitle = redactPII(surface.subtitle || '');
    surface.sources = (surface.sources || []).map((s) => redactPII(s));
    const schema = {
      id: surface.id,
      title: surface.title,
      subtitle: surface.subtitle,
      format: surface.format,
      templateNo: surface.templateNo,
      templateName: getTemplate(surface.templateNo)?.name || '',
      routeModel: surface.routeModel || '',
      generationMode: surface.generationMode || 'offline-template',
      degraded: Boolean(surface.degraded),
      sensitivity: surface.sensitivity === 'private' ? 'private' : 'public',
      grid: 12,
      sections: surface.sections,
      sources: surface.sources || [],
      provenance: Array.isArray(surface.provenance) ? surface.provenance : [],
    };
    this.db
      .prepare(
        'UPDATE surfaces SET title=?, subtitle=?, format=?, template_no=?, schema_json=?, state_json=?, updated_at=? WHERE id=?'
      )
      .run(
        schema.title,
        schema.subtitle,
        schema.format,
        schema.templateNo,
        JSON.stringify(schema),
        JSON.stringify(surface.state || {}),
        now,
        surface.id
      );
    return this.getSurface(surface.id);
  }

  viewerCacheStats() {
    const rows = this.db
      .prepare('SELECT template_no, SUM(hits) AS hits FROM viewer_cache GROUP BY template_no ORDER BY hits DESC')
      .all();
    return {
      totalReuse: rows.reduce((a, b) => a + Number(b.hits || 0), 0),
      byTemplate: rows.map((r) => ({ templateNo: r.template_no, hits: Number(r.hits || 0) })).slice(0, 22),
    };
  }

  routeCacheStats() {
    const row = this.db.prepare('SELECT COUNT(*) c, COALESCE(SUM(hits),0) h FROM route_cache').get();
    return { entries: row.c, hits: Number(row.h || 0) };
  }

  touchViewerCache(templateNo, surfaceKind) {
    const key = `tpl:${templateNo}:${surfaceKind}`;
    this.db
      .prepare(
        `INSERT INTO viewer_cache(key,template_no,surface_kind,hits,updated_at) VALUES(?,?,?,1,?)
         ON CONFLICT(key) DO UPDATE SET hits=hits+1, updated_at=excluded.updated_at`
      )
      .run(key, templateNo, surfaceKind, Date.now());
  }

  applyTemplate(surfaceId, templateNo, sessionId = null) {
    const surface = this.getSurface(surfaceId);
    if (!surface) return { error: 'surface not found' };
    const tpl = getTemplate(templateNo);
    if (!tpl) return { error: 'template not found' };
    if (tpl.order.includes('progress') && !surface.sections.some((s) => s.type === 'progress')) {
      const chart = surface.sections.find((s) => s.type === 'chart' && Array.isArray(s.data?.items));
      if (chart) {
        surface.sections.push({
          id: surface.sections.some((s) => s.id === 'SECTION-BUDGET-PROGRESS') ? `SECTION-BUDGET-PROGRESS-${Date.now() % 1000}` : 'SECTION-BUDGET-PROGRESS',
          title: '预算进度',
          type: 'progress',
          span: Number(tpl.spans.progress) || 12,
          data: { items: chart.data.items, unit: chart.data.unit || '', derivedFrom: chart.id },
        });
      }
    }
    const byType = new Map();
    for (const s of surface.sections) {
      if (!byType.has(s.type)) byType.set(s.type, []);
      byType.get(s.type).push(s);
    }
    const ordered = [];
    for (const type of tpl.order) {
      const list = byType.get(type);
      if (!list) continue;
      for (const s of list) {
        s.span = Math.min(12, Number(tpl.spans[type]) || s.span || 12);
        ordered.push(s);
      }
      byType.delete(type);
    }
    for (const rest of byType.values()) ordered.push(...rest);
    surface.sections = normalizeSections(ordered);
    surface.templateNo = tpl.no;
    surface.templateName = tpl.name;
    const saved = this.persist(surface);
    this.persistVersion(surfaceId, { title: saved.title, sections: saved.sections }, `template:${tpl.no}`);
    this.touchViewerCache(tpl.no, 'mixed');
    this.bus?.emit('RUNTIME.SURFACE.UPDATED', sessionId, {
      surfaceId,
      templateNo: tpl.no,
      templateName: tpl.name,
    }, { sensitivity: saved.sensitivity });
    return saved;
  }

  saveLayout(surfaceId, sections, state = null) {
    const surface = this.getSurface(surfaceId);
    if (!surface) return { error: 'surface not found' };
    if (Array.isArray(sections)) surface.sections = normalizeSections(sections.map((s) => ({ ...surface.sections.find((x) => x.id === s.id), ...s })));
    if (state) surface.state = state;
    return this.persist(surface);
  }

  parseSectionCommand(text) {
    const m = String(text || '').trim().match(/^\/(?:section|SECTION)[-_]?([^\s]+)(?:\s+([\s\S]*))?$/);
    if (!m) return null;
    return { target: m[1], instruction: (m[2] || '').trim() };
  }

  findSection(surface, target) {
    const t = String(target).replace(/^SECTION-/i, '').toLowerCase();
    return (
      surface.sections.find((s) => s.id.toLowerCase() === String(target).toLowerCase()) ||
      surface.sections.find((s) => s.id.replace(/^SECTION-/i, '').toLowerCase() === t) ||
      surface.sections.find((s) => s.id.toLowerCase().includes(t)) ||
      surface.sections.find((s) => (s.title || '').toLowerCase().includes(t))
    );
  }

  async editSection(surfaceId, command, ctx = {}) {
    const surface = this.getSurface(surfaceId);
    if (!surface) return { error: 'surface not found' };
    const parsed = this.parseSectionCommand(command);
    if (!parsed) return { error: 'invalid section command' };
    const idx = surface.sections.findIndex((s) => s.id === this.findSection(surface, parsed.target)?.id);
    if (idx < 0) return { error: `section not found: ${parsed.target}` };
    const before = clone(surface.sections);
    const section = surface.sections[idx];
    const instruction = parsed.instruction;
    const lower = instruction.toLowerCase();
    let degraded = false;
    let rewritten = true;

    if (/预算|budget/.test(instruction) && section.type !== 'progress') {
      const budget = this.collectBudget(surface, ctx);
      surface.sections[idx] = {
        ...section,
        type: 'progress',
        title: instruction.replace(/^修改成|^改成|^变成/, '') || '预算构成',
        data: {
          total: budget.total,
          items: budget.items.map((it) => ({ label: it.label, value: it.value })),
          editable: true,
          origin: 'edited-by-section-command',
        },
      };
    } else if (/简化|精简|简洁|简短/.test(instruction)) {
      surface.sections[idx] = this.simplifySection(section);
    } else if (/标题|改名|重命名/.test(instruction)) {
      const title = instruction.replace(/^.*?(?:改为|改成|为)\s*/, '').trim();
      surface.sections[idx] = { ...section, title: title || section.title };
    } else if (this.llm?.configured && instruction) {
      const rewritten = await this.llm.editSection(surface, section, instruction);
      if (rewritten) surface.sections[idx] = { ...section, ...rewritten, id: section.id };
    } else {
      // Honest degradation: offline rules cannot semantically rewrite arbitrary content.
      degraded = true;
      rewritten = false;
      const data = clone(section.data || {});
      data.degraded = true;
      data.note = `离线模式（未配置 LLM）：仅记录指令「${truncate(instruction, 80)}」，未改写原始内容。`;
      data.instruction = instruction;
      surface.sections[idx] = { ...section, data };
    }

    surface.sections = normalizeSections(surface.sections);
    const saved = this.persist(surface);
    this.persistVersion(surfaceId, { title: saved.title, sections: saved.sections }, `section-edit:${instruction}`);
    // verify other sections untouched (for assertions/events)
    const changed = saved.sections.filter((s, i) => JSON.stringify(s) !== JSON.stringify(before[i])).map((s) => s.id);
    this.bus?.emit('RUNTIME.SURFACE.SECTION_UPDATED', ctx.sessionId || null, {
      surfaceId,
      sectionId: saved.sections[idx].id,
      instruction,
      changed,
      degraded,
      rewritten,
    }, { sensitivity: saved.sensitivity });
    return { surface: saved, changed, sectionId: saved.sections[idx].id, degraded, rewritten };
  }

  collectBudget(surface, ctx) {
    const items = [];
    const pushParsed = (text) => {
      if (!text) return;
      const re = /^\s*[-*]?\s*(.+?)[:：]\s*(\d+(?:\.\d+)?)\s*元?/gm;
      let m;
      while ((m = re.exec(text))) {
        if (/预算|总/.test(m[1])) continue;
        items.push({ label: m[1].trim(), value: Number(m[2]) });
      }
    };
    for (const s of surface.sections) {
      if (s.type === 'chart' && s.data?.items) {
        for (const it of s.data.items) if (typeof it.value === 'number') items.push({ label: it.label, value: it.value });
      }
      if (s.type === 'markdown' && s.data?.content) pushParsed(s.data.content);
      if (s.type === 'progress' && s.data?.items) {
        for (const it of s.data.items) if (typeof it.value === 'number') items.push({ label: it.label, value: it.value });
      }
    }
    const ctxItems = ctx?.budgetItems || [];
    for (const it of ctxItems) items.push(it);
    const dedup = [];
    const seen = new Set();
    for (const it of items) {
      const k = `${it.label}:${it.value}`;
      if (seen.has(k)) continue;
      seen.add(k);
      dedup.push(it);
    }
    const finalItems = dedup.length ? dedup : [
      { label: '住宿', value: 52000 }, { label: '餐饮', value: 22000 },
      { label: '交通', value: 16000 }, { label: '门票', value: 18000 },
    ];
    const total = finalItems.reduce((a, b) => a + b.value, 0);
    return { items: finalItems, total };
  }

  simplifySection(section) {
    const data = clone(section.data || {});
    if (section.type === 'insights' && Array.isArray(data.items)) {
      data.items = data.items.slice(0, 2).map((x) => (typeof x === 'string' ? x : { ...x }));
      data.simplified = true;
    } else if (section.type === 'markdown' && typeof data.content === 'string') {
      data.content = data.content.split('\n').slice(0, 6).join('\n');
      data.simplified = true;
    } else if (section.type === 'table' && Array.isArray(data.rows)) {
      data.rows = data.rows.slice(0, 3);
      data.simplified = true;
    } else if (Array.isArray(data.items)) {
      data.items = data.items.slice(0, 3);
      data.simplified = true;
    } else if (typeof data.text === 'string') {
      data.text = truncate(data.text, 80);
      data.simplified = true;
    }
    return { ...section, data };
  }

  buildContextKey(surface, text) {
    return sha1(`${surface?.id || ''}:${text}`).slice(0, 16);
  }
}
