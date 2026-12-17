import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Kernel } from '../server/kernel.js';
import { seedWorkspace } from '../server/seed.js';

function makeKernel() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agenticos-test-'));
  const workspaceDir = path.join(tmp, 'workspace');
  seedWorkspace(workspaceDir, path.resolve('docs'));
  const kernel = new Kernel({
    dbPath: ':memory:',
    workspaceDir,
    llmOptions: { baseUrl: '', apiKey: '', model: '' },
  }).init({ syncIndex: true });
  return { kernel, tmp, workspaceDir };
}

test('content runtime: indexes workspace, understands progressively, style profile 6/8/6', async () => {
  const { kernel } = makeKernel();
  try {
    const stats = kernel.content.stats();
    assert.ok(stats.files >= 28, `expected seeded files, got ${stats.files}`);
    assert.equal(stats.model, 'offline-rules-v1');

    const style = kernel.content.styleProfile();
    assert.equal(style.samples.日记, 6);
    assert.equal(style.samples.工作, 8);
    assert.equal(style.samples.博客, 6);
    assert.equal(style.totalSamples, 20);
    assert.equal(style.currentStyle, '技术博客');

    const hits = kernel.content.search('杭州 旅行计划', { limit: 5 });
    assert.ok(hits.length > 0);
    assert.match(hits[0].path, /杭州/);
    assert.ok(hits[0].sources.includes('fts') || hits[0].sources.includes('like') || hits[0].sources.includes('summary'));

    const wait = new Promise((r) => setTimeout(r, 1700));
    await wait;
    const after = kernel.content.stats();
    assert.ok(after.understood >= 1, 'idle-time understanding queue should process files');
    const events = kernel.bus.recent(200).map((e) => e.type);
    assert.ok(events.includes('RUNTIME.CONTENT.UNDERSTOOD'));
    assert.ok(events.includes('RUNTIME.CONTENT.INDEXED'));
  } finally {
    kernel.stop();
  }
});

test('intent runtime: L3 travel plan, template 3/22, 12-grid sections, cache hit on repeat', async () => {
  const { kernel } = makeKernel();
  try {
    const text = '把本地旅行文件融合成杭州西湖与十里琅珰旅行计划';
    const res = await kernel.handleIntent(text);
    assert.equal(res.kind, 'surface');
    assert.equal(res.route.level, 'L3');
    const s = res.surface;
    assert.equal(s.grid, 12);
    assert.equal(s.format, 'MD');
    assert.equal(s.templateNo, 3);
    const ids = s.sections.map((x) => x.id);
    for (const need of ['SECTION-BUDGET-CHART', 'SECTION-ITINERARY-TABLE', 'SECTION-SIDEBAR-INSIGHTS']) {
      assert.ok(ids.includes(need), `expected semantic section ${need} in ${ids.join(',')}`);
    }
    const chart = s.sections[0];
    assert.equal(chart.type, 'chart');
    assert.equal(chart.data.items.length, 6);
    assert.equal(chart.data.total, 2000);
    const tableSec = s.sections.find((x) => x.type === 'table');
    assert.equal(tableSec.data.rows.length, 5);
    const insSec = s.sections.find((x) => x.type === 'insights');
    assert.equal(insSec.data.items.length, 4);

    const again = await kernel.handleIntent(text);
    assert.equal(again.kind, 'surface');
    assert.equal(again.route.level, 'L1');
    assert.equal(again.cached, true);
    assert.equal(again.surface.id, s.id);
    const hitEvents = kernel.bus.recent(100).map((e) => e.type);
    assert.ok(hitEvents.includes('RUNTIME.CACHE.HIT'));
  } finally {
    kernel.stop();
  }
});

test('surface runtime: /SECTION local edit rewrites only target section and keeps layout', async () => {
  const { kernel } = makeKernel();
  try {
    const base = await kernel.handleIntent('打开伦敦旅行计划并套用模板');
    assert.equal(base.kind, 'surface');
    const s = base.surface;
    assert.equal(s.templateNo, 7);
    const actionsSec = s.sections.find((x) => x.type === 'actions' && x.title === '操作区') || s.sections.find((x) => x.type === 'actions');
    assert.ok(actionsSec, 'extracted actions section from retrieved travel file');
    const actId = actionsSec.id;
    const before = JSON.parse(JSON.stringify(s.sections));

    const edit = await kernel.handleIntent({
      text: `/${actId} 修改成预算`,
      surfaceId: s.id,
    });
    assert.equal(edit.kind, 'surface');
    assert.deepEqual(edit.changed, [actId]);
    const target = edit.surface.sections.find((x) => x.id === actId);
    assert.equal(target.type, 'progress');
    assert.ok(target.data.items.length >= 4);
    for (const old of before) {
      if (old.id === actId) continue;
      const now = edit.surface.sections.find((x) => x.id === old.id);
      assert.deepEqual(now, old, `section ${old.id} must stay byte-identical`);
    }
    assert.equal(edit.surface.sections.find((x) => x.id === actId).span, 2);
    const evs = kernel.bus.recent(50).map((e) => e.type);
    assert.ok(evs.includes('RUNTIME.SURFACE.SECTION_UPDATED'));

    const insSec = s.sections.find((x) => x.type === 'insights');
    assert.ok(insSec);
    const simplified = await kernel.handleIntent({ text: `/${insSec.id} 简化`, surfaceId: s.id });
    assert.deepEqual(simplified.changed, [insSec.id]);
    const ins = simplified.surface.sections.find((x) => x.id === insSec.id);
    assert.equal(ins.data.items.length, 2);
    assert.equal(ins.data.simplified, true);
  } finally {
    kernel.stop();
  }
});

test('surface runtime: template switching reorders sections and records viewer cache', async () => {
  const { kernel } = makeKernel();
  try {
    const res = await kernel.handleIntent('把本地旅行文件融合成杭州西湖与十里琅珰旅行计划');
    const s = res.surface;
    const tpl = await kernel.handleIntent({ text: '模板 4', surfaceId: s.id });
    assert.equal(tpl.kind, 'surface');
    assert.equal(tpl.surface.templateNo, 4);
    assert.equal(tpl.surface.sections[0].type, 'progress');
    const de = kernel.handleIntent({ text: '模板 99', surfaceId: s.id });
    const bad = await de;
    assert.equal(bad.kind, 'error');
    const tpls = kernel.surface.listTemplates();
    assert.equal(tpls.length, 22);
  } finally {
    kernel.stop();
  }
});

test('offline demos: search modules, video timeline, image semantics, doc workbench, csv anomalies', async () => {
  const { kernel } = makeKernel();
  try {
    const search = await kernel.handleIntent('搜索 OpenClaw 和 Hermes Agent 的爆火是炒作还是 AI Coding 能力的真正落地');
    assert.equal(search.category, 'search');
    assert.equal(search.surface.templateNo, 8);
    const mods = search.surface.sections.find((x) => x.type === 'search-modules');
    assert.equal(mods.data.items.length, 8);
    assert.equal(mods.data.items[0].votes, 4080);

    const video = await kernel.handleIntent('本地有个在森林里漫步的视频，主要说了什么');
    assert.equal(video.category, 'video');
    assert.equal(video.surface.templateNo, 9);
    const timeline = video.surface.sections.find((x) => x.type === 'timeline');
    assert.equal(timeline.data.items.length, 4);
    assert.deepEqual(timeline.data.items.map((x) => x.label), ['行走向前', '看到一条小路', '穿过小路', '走到小溪边']);

    const image = await kernel.handleIntent('查看照片并说明图片里是什么');
    assert.equal(image.category, 'image');
    assert.equal(image.surface.templateNo, 10);
    assert.match(image.message, /格伦科/);

    const doc = await kernel.handleIntent('打开本地 Harness.md 帮我做个性化文档优化和写作风格对齐');
    assert.equal(doc.category, 'doc');
    assert.equal(doc.surface.templateNo, 2);
    const styleSec = doc.surface.sections.find((x) => x.type === 'style');
    assert.equal(styleSec.data.samples.博客, 6);
    const toc = doc.surface.sections.find((x) => x.type === 'toc');
    assert.equal(toc.data.items.length, 8);
    assert.ok(doc.surface.sections.some((x) => x.type === 'markdown' && x.data.content.includes('Harness')));

    const budget = await kernel.handleIntent('分析测试数据的 csv 异常项并生成结论');
    assert.equal(budget.category, 'budget');
    assert.equal(budget.surface.templateNo, 12);
    const ins = budget.surface.sections.find((x) => x.type === 'insights');
    assert.equal(ins.data.items.length, 4);
    assert.ok(ins.data.items.some((x) => x.includes('负值')));
    assert.ok(ins.data.items.some((x) => x.includes('超出阈值')));

    const files = await kernel.handleIntent('列出当前工作区有哪些文件');
    assert.equal(files.category, 'files');
    assert.equal(files.surface.templateNo, 13);
    assert.ok(files.surface.sections[0].data.items.length > 0);
  } finally {
    kernel.stop();
  }
});

test('agent runtime: event stream lifecycle, sandbox escape blocked, write requires confirmation', async () => {
  const { kernel } = makeKernel();
  try {
    const res = await kernel.handleIntent('本地有个在森林里漫步的视频，主要说了什么');
    assert.equal(res.kind, 'surface');
    const types = kernel.bus.recent(100).filter((e) => e.sessionId === res.sessionId).map((e) => e.type);
    assert.ok(types.includes('RUNTIME.SESSION.STARTED'));
    assert.ok(types.includes('RUNTIME.INTENT.ROUTED'));
    assert.ok(types.includes('RUNTIME.TOOL.STARTED'));
    assert.ok(types.includes('RUNTIME.TOOL.FINISHED'));
    assert.ok(types.includes('RUNTIME.AGENT.MESSAGE'));
    assert.ok(types.includes('RUNTIME.SESSION.FINISHED'));

    const escape = await kernel.agent.callTool('mcp__matrix_safe_workspace_workspace_read_text', { path: '../outside.txt' });
    assert.equal(escape.ok, false);
    assert.equal(escape.code, 'ESANDBOX');
    const auditRows = kernel.db.prepare('SELECT * FROM audit').all();
    assert.ok(auditRows.some((a) => a.allowed === 0));

    const pending = await kernel.agent.callTool('mcp__matrix_safe_workspace_workspace_write_text', { path: 'notes/new.md', content: 'hello' });
    assert.equal(pending.pending, true);
    assert.ok(pending.confirmId);
    const rejected = await kernel.confirm(pending.confirmId, false);
    assert.equal(rejected.approved, false);
    assert.equal(fs.existsSync(path.join(kernel.content.workspaceDir, 'notes/new.md')), false);

    const pending2 = await kernel.agent.callTool('mcp__matrix_safe_workspace_workspace_write_text', { path: 'notes/new.md', content: 'hello world' });
    const approved = await kernel.confirm(pending2.confirmId, true);
    assert.equal(approved.approved, true);
    assert.equal(fs.readFileSync(path.join(kernel.content.workspaceDir, 'notes/new.md'), 'utf8'), 'hello world');
  } finally {
    kernel.stop();
  }
});

test('content runtime: file change invalidates cognitive cache and rebuilds', async () => {
  const { kernel, workspaceDir } = makeKernel();
  try {
    const file = path.join(workspaceDir, 'notes.md');
    fs.writeFileSync(file, '# 项目笔记\n\n旧内容：alpha 指标 100。');
    let stats = kernel.content.scan();
    assert.equal(stats.added, 1);
    const hit1 = kernel.content.search('alpha');
    assert.equal(hit1[0]?.path, 'notes.md');
    fs.writeFileSync(file, '# 项目笔记\n\n新内容：beta 指标 200。');
    stats = kernel.content.scan();
    assert.equal(stats.updated, 1);
    const oldHit = kernel.content.search('alpha');
    assert.ok(!oldHit.find((h) => h.path === 'notes.md'));
    const newHit = kernel.content.search('beta');
    assert.equal(newHit[0]?.path, 'notes.md');
    fs.unlinkSync(file);
    stats = kernel.content.scan();
    assert.equal(stats.removed, 1);
  } finally {
    kernel.stop();
  }
});
