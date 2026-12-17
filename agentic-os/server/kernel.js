import { EventBus } from './events.js';
import { openDb, getMeta } from './db.js';
import { LlmClient } from './llm.js';
import { ContentRuntime } from './content-runtime.js';
import { SurfaceRuntime } from './surface-runtime.js';
import { AgentRuntime } from './agent-runtime.js';
import { IntentRuntime } from './intent-runtime.js';
import { getTemplate } from './templates.js';
import { truncate } from './text-utils.js';
import { redactPII } from './security.js';

const HELP_TEXT = [
  'AutOS · 使用方式（优先使用自然语言，无需记忆内部命令）：',
  '• 直接表达任务：如「帮我把这份周报整理成汇报」「分析当前工作区的 CSV 异常」',
  '• 在当前界面上直接修改：点击区块后说「把操作区改成预算」/「把注意事项简化」，系统自动定位并局部更新',
  '• 切换模板：直接说「换一个模板 / 模板 7」',
  '• 继续追问/新开界面：直接说出新意图即可；高级用户可使用 /newapp、/search、/open、/reindex 等直达命令',
  '• 快捷键：Ctrl+K / Alt+Space 唤起意图入口，Esc 返回画布；选中正文可对选区直接提问',
].join('\n');

export class Kernel {
  constructor(options = {}) {
    this.options = options;
    this.actor = options.actor || 'local-owner';
    this.demo = Boolean(options.demo || options.demoMode);
    this.db = openDb(options.dbPath || ':memory:');
    this.bus = new EventBus(this.db);
    this.llm = options.llm || new LlmClient(options.llmOptions);
    this.content = new ContentRuntime({
      db: this.db,
      bus: this.bus,
      workspaceDir: options.workspaceDir,
      llm: this.llm,
      logger: options.logger || (() => {}),
    });
    this.surface = new SurfaceRuntime({ db: this.db, bus: this.bus, llm: this.llm, logger: options.logger });
    this.agent = new AgentRuntime({
      db: this.db,
      bus: this.bus,
      content: this.content,
      llm: this.llm,
      workspaceDir: options.workspaceDir,
      logger: options.logger,
      adapter: options.adapter || null,
    });
    this.intent = new IntentRuntime({ db: this.db, bus: this.bus, llm: this.llm, agent: this.agent });
  }

  init({ syncIndex = true } = {}) {
    this.surface.ensureTemplates();
    this.content.init({ sync: syncIndex });
    this.bus.emit('RUNTIME.KERNEL.STARTED', null, {
      model: this.llm.modelId,
      llmConfigured: this.llm.configured,
      workspace: this.content.workspaceDir,
    });
    return this;
  }

  stop() {
    this.content.stop();
  }

  getState(allowSensitive = false) {
    return {
      product: 'AutOS · 智行 OS',
      subtitle: 'Intent-driven · Content-centric · Generative OS',
      demo: getMeta(this.db, 'demo_mode', '0') === '1',
      model: {
        ...(this.llm.status ? this.llm.status() : {}),
        configured: this.llm.configured,
        modelId: this.llm.modelId,
        tiers: this.llm.modelTiers,
        agentLoop: { enabled: this.llm.configured && process.env.AGENTICOS_AGENT_LOOP === '1', experimental: true, envFlag: 'AGENTICOS_AGENT_LOOP=1' },
      },
      stats: this.content.stats(),
      workspace: allowSensitive ? this.content.tree('', 3) : this.filterWorkspaceTree(this.content.tree('', 3)),
      surfaces: this.surface.listSurfaces(20, allowSensitive),
      templates: this.surface.listTemplates(),
      events: this.bus.recent(60, null, allowSensitive),
      style: this.content.styleProfile(),
      capabilities: this.agent.capabilities(),
      modelTiers: this.llm.modelTiers || { small: this.llm.modelId, medium: this.llm.modelId, large: this.llm.modelId },
      cache: {
        lifecycle: this.content.cacheLifecycle(),
        prefix: this.content.responseCacheStats(),
        viewer: this.surface.viewerCacheStats(),
        routes: this.surface.routeCacheStats(),
      },
      lastSurfaceId: this.lastSurfaceId(allowSensitive),
      audit: this.db
        .prepare(`SELECT * FROM audit ${allowSensitive ? '' : "WHERE sensitivity != 'private'"} ORDER BY id DESC LIMIT 30`)
        .all(),
      tasks: this.db
        .prepare("SELECT key, value, updated_at FROM memory WHERE kind='task' ORDER BY updated_at DESC LIMIT 30")
        .all()
        .map((r) => ({ sessionId: r.key, ...JSON.parse(r.value || '{}'), updatedAt: r.updated_at }))
        .filter((t) => {
          if (allowSensitive) return true;
          if (t.sensitivity === 'private') return false;
          if (!t.surfaceId) return true;
          const s = this.surface.getSurface(t.surfaceId);
          return !s || s.sensitivity !== 'private';
        })
        .slice(0, 15),
    };
  }

  capabilities() {
    return this.agent.capabilities();
  }

  async handleAction(actionText, input = {}) {
    const allowSensitive = Boolean(input.allowSensitive);
    const surfaceId = input.surfaceId || this.lastSurfaceId(allowSensitive);
    const surface = surfaceId ? this.surface.getSurface(surfaceId) : null;
    if (surface && surface.sensitivity === 'private' && !allowSensitive) {
      this.agent.audit(null, input.actor || this.actor, 'surface_access', surfaceId, false, { reason: 'private-surface', route: 'action' });
      return { kind: 'error', message: '禁止访问私有 Surface：需要显式 allowSensitive 授权', code: 'ESENSITIVE' };
    }
    const action = String(actionText || '').trim();
    if (!action) return { kind: 'message', message: '空操作' };
    const actor = input.actor || this.actor;
    const sessionSensitivity = allowSensitive || surface?.sensitivity === 'private' ? 'private' : 'public';
    const sessionId = this.agent.startSession(action, 'surface-action', actor, sessionSensitivity);
    const route = { level: 'L1', reason: 'Surface 交互事件 → Agent 持续执行', modelTier: 'rules' };
    this.bus.emit('RUNTIME.INTENT.ROUTED', sessionId, route);
    this.bus.emit('RUNTIME.SURFACE.INTERACTION', sessionId, { surfaceId, action });

    const finishWith = (surfaceObj, message, status = 'completed') => {
      this.agent.emitAgentMessage(sessionId, message);
      this.agent.finishSession(sessionId, status);
      this.rememberTask(sessionId, action, surfaceObj?.id || surfaceId);
      return { kind: surfaceObj ? 'surface' : 'message', sessionId, route, surface: surfaceObj, message, latencyMs: 0, degraded: surfaceObj?.degraded || status !== 'completed' };
    };

    if (/保存为新版本|保存|另存/.test(action)) {
      const sections = surface?.sections || [];
      const cont = sections.find((s) => s.data?.newVersion) || sections.find((s) => s.id.includes('CONTINUATION')) || sections.find((s) => s.type === 'markdown');
      const content = cont?.data?.content || '';
      const baseName = (surface?.title || 'kada').replace(/^咔哒\s*·\s*/, '').replace(/[\\/:*?"<>|]/g, '').replace(/\.[^.]+$/, '');
      const target = `mydocs/kada/${baseName || 'document'}-补全.md`;
      const pending = await this.agent.callTool(
        'mcp__matrix_safe_workspace_workspace_write_text',
        { path: target, content },
        { sessionId, actor }
      );
      if (pending.pending) {
        this.agent.emitAgentMessage(sessionId, `保存新版本「${target}」需要用户确认，原件保持不变。`);
        this.agent.finishSession(sessionId, 'waiting-confirm');
        return { kind: 'confirm', sessionId, confirmId: pending.confirmId, message: `保存新版本「${target}」需要确认（原件保留不动）。`, target };
      }
      return finishWith(null, pending.ok ? `已保存新版本：${target}` : `保存失败：${pending.error}`);
    }

    if (/预订|提交|确认提交/.test(action)) {
      const values = input.values || {};
      const newSurface = this.surface.createSurface({
        title: `预订表单 · ${action}`,
        subtitle: '已生成表单（尚未提交；需填写并按确认流程执行，不会自动下单）',
        format: 'FORM',
        templateNo: 17,
        surfaceKind: 'form',
        intent: action,
        routeLevel: 'L1',
        degraded: true,
        generationMode: 'offline-form-only',
        sections: [
          {
            id: 'SECTION-BOOKING-FORM',
            title: '预订信息',
            span: 6,
            type: 'form',
            data: {
              action: '提交预订',
              fields: [
                { name: 'name', label: '姓名', type: 'text', placeholder: '请输入姓名', value: values.name || '' },
                { name: 'phone', label: '手机号', type: 'text', placeholder: '用于接收出票通知', value: values.phone || '' },
                { name: 'train', label: '车次/日期', type: 'text', placeholder: '如 G7301 / 2026-09-21', value: values.train || action },
              ],
              values,
            },
          },
          {
            id: 'SECTION-BOOKING-NOTE',
            title: '下一步',
            span: 6,
            type: 'markdown',
            data: { content: '填写并提交后，系统将生成确认摘要；不可逆操作仍需显式用户确认，并写入操作审计。' },
          },
        ],
      });
      return finishWith(newSurface, `已生成「${action}」表单 Surface（尚未提交，填写后仍需确认；未执行任何预订）。`);
    }

    if (/继续修改/.test(action)) {
      return finishWith(null, '请点击要修改的区块后用自然语言说明修改，例如「把操作区改成预算」或「简化这个区块」。');
    }
    if (/^(请)?(帮我)?打开.{0,6}(计算器|记事本|设置|浏览器|终端|文件管理器|邮件|应用)/.test(action)) {
      return this.handleIntent({ text: action, source: 'surface-action', actor });
    }

    // Unregistered action: NEVER report completion. Surface stays actionable but explicitly unsupported.
    const newSurface = this.surface.createSurface({
      title: `未执行 · ${action}`,
      subtitle: '当前没有注册可执行该动作的能力适配器（不伪造完成）',
      format: 'SYS',
      templateNo: 17,
      surfaceKind: 'dialog',
      intent: action,
      routeLevel: 'L1',
      degraded: true,
      generationMode: 'unsupported-action',
      sections: [
        {
          id: 'SECTION-ACTION-DIALOG',
          title: `${action} · 未执行`,
          span: 12,
          type: 'dialog',
          data: {
            messages: [
              { role: 'user', text: action },
              { role: 'assistant', text: `未执行「${action}」：当前未接入对应服务/能力适配器（executed=false），系统不会伪造完成结果。可配置相应 adapter 后重试。` },
            ],
            actions: ['打开计算器', '分析当前工作区的 csv 表格异常', '列出当前工作区有哪些文件'],
          },
        },
      ],
    });
    return finishWith(newSurface, `未执行：当前未接入「${action}」所需的能力适配器（executed=false，不伪造完成）。`, 'unsupported');
  }

  async submitForm({ surfaceId, sectionId, action, values = {}, actor = null, allowSensitive = false }) {
    const surface = surfaceId ? this.surface.getSurface(surfaceId) : null;
    if (!surface) return { ok: false, error: 'surface not found' };
    if (surface.sensitivity === 'private' && !allowSensitive) {
      return { ok: false, error: 'forbidden: private surface requires allowSensitive', code: 'ESENSITIVE' };
    }
    const who = actor || this.actor;
    const formSensitivity = surface.sensitivity === 'private' ? 'private' : 'public';
    this.bus.emit('RUNTIME.SURFACE.FORM_SUBMITTED', null, { surfaceId, sectionId, action, fields: Object.keys(values) }, { sensitivity: formSensitivity });
    // PII is redacted inside audit(); sensitivity is explicit so private-surface form actions are tagged private
    this.agent.audit(null, who, `form_submit:${action}`, `${surfaceId}/${sectionId}`, true, { fields: Object.keys(values), values }, { sensitivity: formSensitivity });
    return this.handleAction(action || '提交', { surfaceId, values, actor: who, allowSensitive });
  }

  async handleIntent(input) {
    const parsed = this.intent.parseInput(input);
    parsed.actor = input?.actor || this.actor;
    const reqSensitivity = input?.allowSensitive ? 'private' : 'public';
    // Central ACL guard: a private surface cannot be addressed without explicit allowSensitive.
    if (parsed.surfaceId && !input?.allowSensitive) {
      const surf = this.surface.getSurface(parsed.surfaceId);
      if (surf && surf.sensitivity === 'private') {
        this.agent.audit(parsed.surfaceId ? null : null, parsed.actor, 'surface_access', parsed.surfaceId, false, { reason: 'private-surface', route: 'intent' });
        return { kind: 'error', message: '禁止访问私有 Surface：需要显式 allowSensitive 授权', code: 'ESENSITIVE' };
      }
    }
    const startedAt = Date.now();

    // Natural-language local section editing with active surface context
    if (parsed.action === 'intent' && parsed.surfaceId && !/^基于当前界面/.test(parsed.text)) {
      const active = this.surface.getSurface(parsed.surfaceId);
      const m = parsed.text.match(/^(?:把|将|让)?\s*(.+?)\s*(?:改成|修改成|变成|换成)\s*(.+)$/);
      if (active && m) {
        const targetText = m[1].trim();
        const instruction = m[2].trim();
        const target = active.sections.find(
          (s) =>
            (s.title || '').includes(targetText) ||
            s.id.toLowerCase().includes(targetText.toLowerCase()) ||
            s.type === targetText.toLowerCase()
        );
        if (target) {
          const sessionId = this.agent.startSession(parsed.text, parsed.source, parsed.actor, reqSensitivity);
          const route = { level: 'L1', reason: `自然语言定位区块 ${target.id} → 局部增量改写`, modelTier: 'rules', model: 'rules' };
          this.bus.emit('RUNTIME.INTENT.ROUTED', sessionId, route);
          const res = await this.surface.editSection(active.id, `/${target.id} 修改成${instruction}`, { sessionId });
          if (!res.error) {
            const msg = res.degraded
              ? `离线模式未改写区块 ${target.id}「${target.title}」内容（仅记录指令「${instruction}」）。`
              : `已将区块 ${target.id}「${target.title}」按指令增量更新为「${instruction}」，其余 ${res.surface.sections.length - 1} 个区块保持原样。`;
            this.agent.emitAgentMessage(sessionId, msg, { changed: res.changed, degraded: res.degraded });
            this.agent.finishSession(sessionId, 'completed');
            this.setLastSurface(active.id);
            return { kind: 'surface', sessionId, route, surface: res.surface, changed: res.changed, degraded: res.degraded, message: msg, latencyMs: Date.now() - startedAt };
          }
          this.agent.finishSession(sessionId, 'error');
        }
      }
    }

    // Surface interaction events (buttons / actions) drive continued Agent execution
    if (parsed.action === 'intent' && /^基于当前界面[，,]\s*/.test(parsed.text)) {
      const actionText = parsed.text.replace(/^基于当前界面[，,]\s*/, '');
      if (parsed.surfaceId) this.db.prepare("INSERT INTO memory(kind,key,value,updated_at) VALUES('preference','last_surface',?,?) ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at").run(parsed.surfaceId, Date.now());
      return this.handleAction(actionText, { surfaceId: parsed.surfaceId, values: input.values, actor: parsed.actor });
    }

    if (parsed.action === 'help') {
      return { kind: 'message', message: HELP_TEXT, route: { level: 'L1', reason: '系统帮助指令' } };
    }
    if (parsed.action === 'reset') {
      return { kind: 'reset', message: '已回到画布。' };
    }
    if (parsed.action === 'reindex') {
      const stats = this.content.scan();
      return { kind: 'message', message: `已重新索引工作区：新增 ${stats.added}，更新 ${stats.updated}，移除 ${stats.removed}。`, stats };
    }
    if (parsed.action === 'section-edit') {
      const targetSurface = parsed.surfaceId || this.lastSurfaceId();
      if (!targetSurface) return { kind: 'error', message: '当前没有可编辑的 Surface。' };
      const sessionId = this.agent.startSession(parsed.text, parsed.source, parsed.actor, reqSensitivity);
      this.bus.emit('RUNTIME.INTENT.ROUTED', sessionId, { level: 'L1', reason: '显式 /section 局部编辑命令', modelTier: 'rules' });
      const res = await this.surface.editSection(targetSurface, parsed.text, { sessionId });
      if (res.error) {
        this.agent.emitAgentMessage(sessionId, res.error);
        this.agent.finishSession(sessionId, 'error');
        return { kind: 'error', message: res.error };
      }
      const msg = res.degraded
        ? `离线模式未改写区块 ${res.sectionId} 内容（仅记录指令；配置 LLM 后可语义改写），其余区块保持原样。`
        : `已定位区块 ${res.sectionId} 并按指令增量更新，其余 ${res.surface.sections.length - 1} 个区块保持原样。`;
      this.agent.emitAgentMessage(sessionId, msg, { changed: res.changed, degraded: res.degraded });
      this.agent.finishSession(sessionId, 'completed');
      return {
        kind: 'surface',
        sessionId,
        route: { level: 'L1', reason: '显式 /section 局部编辑命令', modelTier: 'rules' },
        surface: res.surface,
        changed: res.changed,
        degraded: res.degraded,
        rewritten: res.rewritten,
        message: msg,
      };
    }
    if (parsed.action === 'template') {
      const targetSurface = parsed.surfaceId || this.lastSurfaceId();
      if (!targetSurface) return { kind: 'error', message: '当前没有 Surface，可先表达一个意图。' };
      const tpl = getTemplate(parsed.templateNo);
      if (!tpl) return { kind: 'error', message: `模板 ${parsed.templateNo} 不存在（1–22）。` };
      const updated = this.surface.applyTemplate(targetSurface, tpl.no);
      return {
        kind: 'surface',
        route: { level: 'L1', reason: '显式模板指令 → Viewer 缓存复用', modelTier: 'rules' },
        surface: updated,
        message: `已套用模板 ${tpl.no}/22 · ${tpl.name}（Viewer 缓存复用）。`,
      };
    }

    // Intent / newapp / search / open
    const sessionId = this.agent.startSession(parsed.text, parsed.source, parsed.actor, reqSensitivity);
    const route = await this.intent.route(parsed);
    route.model = route.modelTier === 'rules' ? 'rules' : this.llm.modelFor ? this.llm.modelFor(route.modelTier) : this.llm.modelId;
    this.bus.emit('RUNTIME.INTENT.ROUTED', sessionId, {
      level: route.level,
      reason: route.reason,
      cached: Boolean(route.cachedSurfaceId),
      modelTier: route.modelTier || 'rules',
      model: route.model,
    });

    if (route.cachedSurfaceId) {
      const surface = this.surface.getSurface(route.cachedSurfaceId);
      if (surface) {
        this.surface.touchViewerCache(surface.templateNo, 'cached');
        this.bus.emit('RUNTIME.CACHE.HIT', sessionId, { surfaceId: surface.id, key: route.cacheKey });
        const message = `命中高频意图缓存，直接复用 Surface「${surface.title}」（模板 ${surface.templateNo}/22）。`;
        this.agent.emitAgentMessage(sessionId, message);
        this.agent.finishSession(sessionId, 'completed', { cached: true });
        this.rememberTask(sessionId, parsed.text, surface.id);
        return { kind: 'surface', sessionId, route, surface, message, cached: true, latencyMs: Date.now() - startedAt };
      }
    }

    let categoryHint = route.categoryHint || null;
    if (parsed.action === 'open') {
      const allowSensitive = Boolean(input.allowSensitive);
      // Explicit-path denied check FIRST so sensitive /open denials are audited (open_file allowed=0).
      const rawRel = String(parsed.text || '').trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^workspace\//, '');
      const directMeta = this.content.getFileByPath(rawRel);
      if (directMeta && (directMeta.sensitivity === 'private' || this.content.isSensitive(rawRel)) && !allowSensitive) {
        this.agent.audit(sessionId, parsed.actor, 'open_file', rawRel, false, { reason: 'sensitive-source' });
        this.agent.emitAgentMessage(sessionId, `无权访问敏感文件：${rawRel}`);
        this.agent.finishSession(sessionId, 'denied');
        return { kind: 'error', message: `无权访问敏感文件：${rawRel}（需显式 allowSensitive 授权）`, code: 'ESENSITIVE' };
      }
      const rel = await this.resolveOpenPath(parsed.text, allowSensitive);
      if (!rel) {
        this.agent.emitAgentMessage(sessionId, `未找到文件（或无权访问）：${parsed.text}`);
        this.agent.finishSession(sessionId, 'error');
        return { kind: 'error', message: `未找到文件（或无权访问）：${parsed.text}` };
      }
      const file = this.content.getFileByPath(rel);
      if (file && (file.sensitivity === 'private' || this.content.isSensitive(rel)) && !allowSensitive) {
        this.agent.audit(sessionId, parsed.actor, 'open_file', rel, false, { reason: 'sensitive-source' });
        this.agent.emitAgentMessage(sessionId, `无权访问敏感文件：${rel}`);
        this.agent.finishSession(sessionId, 'denied');
        return { kind: 'error', message: `无权访问敏感文件：${rel}（需显式 allowSensitive 授权）` };
      }
      const name = file?.name || rel;
      const heuristic = /\.(csv|tsv)$/i.test(name) ? 'budget' : file?.kind === 'image' ? 'image' : file?.kind === 'video' ? 'video' : /\.log$/i.test(name) ? 'terminal' : /travel|旅行|行程|trip/i.test(rel) ? 'travel' : 'doc';
      const plan = await this.planForFile(rel, heuristic, sessionId, allowSensitive, parsed.actor);
      const enforced = this.enforceInvariant(plan, heuristic, { sessionId });
      enforced.sensitivity = this.computeSensitivity(enforced);
      const surface = this.surface.createSurface({
        ...enforced,
        templateNo: enforced.templateNo || 1,
        intent: parsed.text,
        routeLevel: route.level,
        routeModel: route.model,
        sessionId,
      });
      const message = enforced.message || `已通过受控工具读取「${rel}」并生成 Surface（模板 ${surface.templateNo}/22）。`;
      this.agent.emitAgentMessage(sessionId, message);
      this.agent.finishSession(sessionId, enforced.degraded ? 'degraded' : 'completed');
      this.rememberTask(sessionId, parsed.text, surface.id);
      this.setLastSurface(surface.id);
      return { kind: 'surface', sessionId, route, surface, message, degraded: enforced.degraded, latencyMs: Date.now() - startedAt };
    }

    const planned = await this.agent.plan(parsed.text, {
      sessionId,
      categoryHint,
      turn: 0,
      selection: parsed.selection || input.selection || '',
      surfaceId: parsed.surfaceId,
      allowSensitive: Boolean(input.allowSensitive),
      actor: parsed.actor,
      demoMode: this.demo,
    });
    const plan = this.enforceInvariant(planned, planned.category, { sessionId });
    plan.sensitivity = this.computeSensitivity(plan);
    const surface = this.surface.createSurface({
      ...plan,
      intent: parsed.text,
      routeLevel: route.level,
      routeModel: route.model,
      sessionId,
    });
    if (!parsed.surfaceId && !parsed.force && !parsed.selection && !input.selection) {
      this.intent.writeCache(parsed.text, parsed.surfaceId, route.level, parsed.text, surface.id);
    }
    this.agent.emitAgentMessage(sessionId, plan.message, { surfaceId: surface.id, category: plan.category, degraded: plan.degraded });
    this.agent.finishSession(sessionId, plan.degraded ? 'degraded' : 'completed', { surfaceId: surface.id });
    this.rememberTask(sessionId, parsed.text, surface.id);
    this.setLastSurface(surface.id);
    return {
      kind: 'surface',
      sessionId,
      route,
      category: plan.category,
      categorySource: plan.categorySource,
      model: route.model,
      planSteps: plan.planSteps || [],
      surface,
      message: plan.message,
      latencyMs: Date.now() - startedAt,
    };
  }

  setLastSurface(surfaceId) {
    this.db
      .prepare(
        `INSERT INTO memory(kind,key,value,updated_at) VALUES('preference','last_surface',?,?)
         ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`
      )
      .run(surfaceId, Date.now());
  }

  filterWorkspaceTree(items) {
    return (items || [])
      .filter((it) => !this.content.isSensitive(it.path))
      .map((it) => (it.children ? { ...it, children: this.filterWorkspaceTree(it.children) } : it));
  }

  computeSensitivity(plan) {
    const sources = plan?.sources || [];
    const priv = sources.some((s) => {
      const f = this.content.getFileByPath(s.path);
      return f?.sensitivity === 'private' || this.content.isSensitive(s.path);
    });
    return priv ? 'private' : 'public';
  }

  enforceInvariant(plan, category, ctx = {}) {
    const violations = [];
    let out = plan;
    // Structural provenance requirement: file-derived content needs a cited, real source in this result.
    const needsSource = !['selection', 'legacy', 'terminal', 'browser', 'files'].includes(category);
    const sources = Array.isArray(plan.sources) ? plan.sources : [];
    const claimsGeneration = /已生成|已融合|已解析|已从本地|成功生成/.test(plan.message || '');
    if (needsSource && sources.length === 0) {
      const honest = /未检索到|未找到|未分析|未执行|未生成/.test(plan.message || '');
      if (!plan.degraded || claimsGeneration || !honest) {
        violations.push({ rule: 'no-source-claim', detail: 'sources=[] but plan claimed generation or was not degraded' });
        out = {
          ...out,
          degraded: true,
          generationMode: 'no-source-degraded',
          message: honest && !claimsGeneration
            ? plan.message
            : `未检索到可引用来源，未生成内容（no-source-degraded）。${plan.message || ''}`.trim(),
        };
      }
    }
    // Explicit execution evidence (boolean field, not string matching): claims require executed===true.
    if (category === 'legacy' && /已打开|已启动|已完成/.test(out.message || '') && out.executed !== true) {
      violations.push({ rule: 'unverified-execution-claim', detail: 'claim without executed===true' });
      out = { ...out, degraded: true, message: `未执行：${out.message}` };
    }
    if ((out.generationMode || '').startsWith('llm-tool-loop') && out.execClaimUnverified === true) {
      violations.push({ rule: 'llm-unverified-execution-claim', detail: 'read-only tool loop produced unverified execution claim (sanitized)' });
      out = { ...out, degraded: true, generationMode: 'llm-tool-loop-degraded' };
    }
    if (violations.length) {
      this.bus.emit('RUNTIME.INVARIANT.VIOLATION', ctx.sessionId || null, { category, violations, surfaceKind: out.surfaceKind });
    }
    return out;
  }

  async planForFile(rel, category, sessionId, allowSensitive = false, actor = null) {
    // Real file identity only: never substitute the requested file with a hardcoded demo intent.
    const file = this.content.getFileByPath(rel);
    const baseName = file?.name || rel.split('/').pop();
    const intentText = `打开文件 ${baseName}`;
    const built = await this.agent.plan(intentText, {
      sessionId,
      categoryHint: category,
      allowSensitive,
      actor: actor || this.actor,
      demoMode: this.demo,
      focusFile: rel,
    });
    return built;
  }

  async resolveOpenPath(text, allowSensitive = false) {
    const rel = String(text).trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^workspace\//, '');
    const checkAllowed = (p) => {
      if (!p) return false;
      const f = this.content.getFileByPath(p);
      return Boolean(f) && (allowSensitive || (!this.content.isSensitive(p) && f.sensitivity !== 'private'));
    };
    if (checkAllowed(rel)) return rel;
    // Explicit /open with a path/extension must not drift to a fuzzy match.
    if (/[./\\]/.test(rel)) return null;
    const hits = await this.content.searchWithEmbedding(rel, { limit: 5, allowSensitive });
    const hit = hits.find((h) => allowSensitive || !this.content.isSensitive(h.path));
    return hit?.path || null;
  }

  lastSurfaceId(allowSensitive = false) {
    const row = this.db
      .prepare("SELECT value FROM memory WHERE kind='preference' AND key='last_surface'")
      .get();
    if (row?.value) {
      const s = this.surface.getSurface(row.value);
      if (s && (allowSensitive || s.sensitivity !== 'private')) return row.value;
      return null;
    }
    return this.surface.listSurfaces(1, allowSensitive)[0]?.id || null;
  }

  rememberTask(sessionId, intent, surfaceId, status = null) {
    const now = Date.now();
    // Task status mirrors the actual session outcome (completed/degraded/unsupported/denied/error), never hardcoded.
    const session = this.agent.sessions.get(sessionId);
    const finalStatus = status || session?.status || 'completed';
    const taskSensitivity = session?.sensitivity === 'private' ? 'private' : 'public';
    const value = JSON.stringify({ intent: redactPII(truncate(intent, 120)), surfaceId, status: finalStatus, sensitivity: taskSensitivity });
    this.db
      .prepare(
        `INSERT INTO memory(kind,key,value,updated_at) VALUES('task',?,?,?)
         ON CONFLICT(kind,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at`
      )
      .run(sessionId, value, now);
    // memory write happened; carries the real task status for auditability
    this.bus.emit('RUNTIME.AGENT.STEP', sessionId, { index: 99, step: 'task-memory-write', status: 'completed', taskStatus: finalStatus, key: sessionId }, this.agent.sessionOpts(sessionId));
  }

  async confirm(confirmId, approved, sessionId = null, actor = null) {
    return this.agent.confirm(confirmId, approved, sessionId, actor || this.actor);
  }
}
