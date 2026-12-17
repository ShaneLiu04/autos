import path from 'node:path';
import { truncate, extractKeywords, stripMarkdown } from './text-utils.js';

export function classifyHeuristic(text) {
  const t = String(text || '');
  if (/^(请)?(帮我)?打开.{0,6}(计算器|记事本|设置|浏览器|终端|文件管理器|邮件|应用)/.test(t)) return 'legacy';
  if (/咔哒|继续创作|没写完|未完待续|帮我续写|未完成.*(文档|速写|写作)/i.test(t)) return 'kada';
  if (/PPT|ppt|幻灯|汇报材料|演示文稿/.test(t)) return 'ppt';
  if (/日志|log\b|运维|终端输出|报错|异常排查|问题初筛|devops/i.test(t)) return 'terminal';
  if (/网页|网页结果|打开链接|浏览器|联网核实|抓取|url/i.test(t)) return 'browser';
  if (/旅行|行程|旅游|trip|travel|两日游|三日游|几日游|攻略/i.test(t)) return 'travel';
  if (/视频|片段|漫步|说了什么|时间轴|播放/i.test(t)) return 'video';
  if (/照片|图片|图像|拍的|\.jpg|\.jpeg|\.png/i.test(t)) return 'image';
  if (/搜索|搜一下|查一下|检索|资料检索|联网/i.test(t)) return 'search';
  if (/预算|excel|csv|表格|异常|数据分析|费用明细/i.test(t)) return 'budget';
  if (/文档|文章|写作|风格|改写|优化|润色|配图|引用检查|总结|周报/i.test(t)) return 'doc';
  if (/文件|目录|列表|workspace|列出|有哪些|看一下.*资料/i.test(t)) return 'files';
  return 'general';
}

async function provRead(content, file, ctx) {
  if (!file) return '';
  // Sole data entry: all planner reads must go through the controlled tool (path+hash recorded); no direct fs/content fallback.
  if (!ctx?.readVia) throw new Error('provenance-bound reader required: planner cannot read files directly');
  return await ctx.readVia(file.path);
}

function lines(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim());
}

// Extract audience/topic-specific tokens from an intent (excluding generic task words), used as a retrieval relevance gate.
function specificTokens(text) {
  const s = String(text || '');
  const generic = /^(旅行|行程|旅游|计划|规划|制定|帮我|请帮|打开|文件|文档|内容|生成|输出|攻略|安排|两日|三日|五日|几日|梳理|总结|整理|分析|一下|主题|关于|这个|哪个|哪里|什么|怎么|可以|需要|本地|当前|工作区|项目|汇报|材料|资料|风险|进展|情况|情况|主要|说了|查看|看看|编辑|优化|改写|润色|检查)$/;
  const out = new Set();
  for (const m of s.match(/[A-Za-z0-9][A-Za-z0-9_.%-]*/g) || []) {
    const w = m.toLowerCase();
    if (w.length >= 3 && !/^\d+%?$/.test(w)) out.add(w);
  }
  for (let i = 0; i + 2 <= s.length; i += 1) {
    const bg = s.slice(i, i + 2);
    if (!/^[\u4e00-\u9fff]{2}$/.test(bg)) continue;
    if (generic.test(bg)) continue;
    out.add(bg);
  }
  return [...out];
}

function parseHarness(text) {
  const headings = [];
  for (const l of lines(text)) {
    const m = l.match(/^#{2,3}\s+(.+)$/);
    if (m) headings.push(m[1].trim());
  }
  const sentences = String(text).replace(/```[\s\S]*?```/g, '').replace(/#+\s*/g, '').split(/(?<=[。！？!?])/).map((s) => s.trim()).filter((s) => s.length > 12);
  return { headings, sentences, keywords: extractKeywords(text, 6) };
}

function parseSearchModules(text) {
  const modules = [];
  for (const l of lines(text)) {
    const m = l.match(/^\d+\.\s*([^\s·]+)\s*·\s*(\d+)\s*赞同\s*·\s*(\d+)\s*评论[：:]\s*(.+)$/);
    if (m) modules.push({ source: m[1], votes: Number(m[2]), comments: Number(m[3]), text: m[4].trim() });
  }
  const relatedMatch = text.match(/相关问题推荐[:：]\s*(.+)/);
  const related = relatedMatch ? relatedMatch[1].split(/[、,，]/).map((s) => s.trim()).filter(Boolean) : [];
  return { modules, related };
}

function parseForest(text) {
  const segments = [];
  for (const l of lines(text)) {
    const m = l.match(/^片段\s*(\d+)\s*[（(](\d+)s[)）][:：]\s*(.+)$/);
    if (m) segments.push({ index: Number(m[1]), time: Number(m[2]), label: m[3].trim() });
  }
  const tagMatch = text.match(/标签[:：]\s*(.+)/);
  const tags = tagMatch ? tagMatch[1].split(/[\/、,，]/).map((s) => s.trim()).filter(Boolean) : [];
  return { segments, tags };
}

async function genericDocSurface({ intent, content, sources, addSource, file, ctx }) {
  const specific = specificTokens(intent);
  const rawHits = (await content.searchWithEmbedding(intent, { limit: 8, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo })).filter((h) => h.kind === 'document' && h.score >= 0.4);
  const hits = rawHits.filter((h) => {
    if (!specific.length) return true;
    const hay = `${h.path} ${h.name} ${h.snippet || ''} ${h.summary || ''}`.toLowerCase();
    return specific.some((t) => hay.includes(t));
  });
  let target = file || (hits[0] ? content.getFileById(hits[0].fileId) : null);
  if (!target) {
    return {
      title: truncate(intent, 40) || '动态内容空间',
      subtitle: '未检索到匹配来源：离线规则未生成虚构内容',
      format: 'MD',
      templateNo: 11,
      surfaceKind: 'doc',
      degraded: true,
      generationMode: 'offline-retrieval-miss',
      sections: [
        { id: 'SECTION-DOC-SUMMARY', title: '检索结论', span: 12, type: 'summary', data: { text: '当前工作区未检索到与该意图相关的文件。请先导入资料或换一种描述。' } },
        { id: 'SECTION-DOC-ACTIONS', title: '可执行下一步', span: 12, type: 'actions', data: { items: ['列出工作区文件', '重新索引工作区', '搜索知识模块'] } },
      ],
      sources: [],
      message: '未检索到相关来源（未伪造文件内容）。',
    };
  }
  addSource(target, '本地知识源（检索命中）');
  const src = await provRead(content, target, ctx);
  const p = parseHarness(src);
  const profile = content.styleProfile();
  const title = (src.match(/^#\s+(.+)$/m) || [])[1] || target.name;
  const paragraphs = src.split(/\n{2,}/).map((b) => b.trim()).filter((b) => b && !b.startsWith('#') && !b.startsWith('```'));
  const firstPara = paragraphs[0] || p.sentences[0] || '';
  const bullets = [];
  for (const l of lines(src)) {
    const m = l.match(/^[-*]\s+(.+)$/);
    if (m) bullets.push(truncate(m[1], 80));
  }
  const sections = [
    { id: 'SECTION-DOC-SUMMARY', title: '一、一句话总结', span: 3, type: 'summary', data: { text: truncate(firstPara, 130), style: profile.learned ? profile.currentStyle : null } },
    { id: 'SECTION-DOC-KEYPOINTS', title: '二、关键要点', span: 3, type: 'keypoints', data: { items: (bullets.length ? bullets.slice(0, 4) : p.sentences.slice(0, 4).map((x) => truncate(x, 90))) } },
    { id: 'SECTION-DOC-CONCLUSION', title: '三、核心结论', span: 3, type: 'conclusion', data: { text: (p.sentences.find((s) => /结论|建议|综上|核心/.test(s)) || p.sentences.at(-1) || firstPara), info: { 字数: src.length, 章节: p.headings.length, 文件: target.path } } },
    { id: 'SECTION-DOC-MARKDOWN', title: '文档正文', span: 6, type: 'markdown', data: { content: src, editable: true, file: target.path } },
    { id: 'SECTION-DOC-TOC', title: '全文结构', span: 3, type: 'toc', data: { items: p.headings } },
    { id: 'SECTION-DOC-STYLE', title: '写作风格', span: 3, type: 'style', data: profile },
    { id: 'SECTION-DOC-SOURCES', title: '来源与检查', span: 12, type: 'sources', data: { items: sources, checks: [
      `引用检查：${sources.length ? `已标注 ${sources.length} 个来源并保留原文可追溯` : '无外部引用'}`,
      `联网核实：未联网（离线检索本地 ${content.stats().files} 个文件）`,
      `智能配图：${content.db.prepare("SELECT COUNT(*) c FROM files WHERE kind='image'").get().c} 张本地图片可用`,
      profile.learned ? `风格对齐：${profile.currentStyle}（样本 日记${profile.samples.日记}/工作${profile.samples.工作}/博客${profile.samples.博客}）` : '风格对齐：尚未学习写作样本',
    ] } },
  ];
  return {
    title,
    subtitle: file ? 'AI 智能视图 · 基于本地文档与写作风格画像生成' : '由检索命中自动融合的文档 Surface',
    format: 'MD',
    templateNo: 2,
    surfaceKind: 'doc',
    degraded: true,
    generationMode: 'offline-template',
    sections,
    sources,
    message: `已解析本地文档「${target.name}」，生成文档工作台（模板 2/22）。${profile.learned ? `已学习写作样本 日记${profile.samples.日记}/工作${profile.samples.工作}/博客${profile.samples.博客}。` : ''}${content.llm?.configured ? '' : '离线规则模式（未调用 LLM 改写）。'}`,
  };
}

async function genericTravelSurface({ intent, content, file, sources, addSource, ctx }) {
  const src = await provRead(content, file, ctx);
  addSource(file, '本地行程文件（检索命中）');
  const allLines = lines(src);
  const knownLabel = /^(概览|日程表|日程安排|行程重点区域|旅行建议|操作区|交通策略|每日安排|预算进度|预算构成分析|行程关键洞察|预算|行程安排|DAY\s*\d+\s*行程安排|第[一二三四五六日\d]+天.*安排)$/i;
  const blocks = [];
  let cur = null;
  let preamble = [];
  let title = '';
  let subtitle = '';
  for (const raw of allLines) {
    const l = raw.trim();
    if (!l) continue;
    const h = l.match(/^#{1,3}\s+(.+)$/);
    if (h) {
      const label = h[1].trim();
      if (!title) { title = label; continue; }
      cur = { label, lines: [] };
      blocks.push(cur);
      continue;
    }
    if (!title) { title = l; continue; }
    if (knownLabel.test(l.replace(/[:：]$/, ''))) {
      cur = { label: l.replace(/[:：]$/, ''), lines: [] };
      blocks.push(cur);
      continue;
    }
    if (/^副题[:：]/.test(l) && !subtitle) { subtitle = l.replace(/^副题[:：]\s*/, ''); continue; }
    if (cur) cur.lines.push(l);
    else preamble.push(l);
  }
  if (preamble.length && preamble.some((l) => /[:：]/.test(l))) blocks.unshift({ label: '概览', lines: preamble });
  else if (preamble.length) blocks.unshift({ label: '概览', lines: preamble });

  const sections = [];
  let chartCount = 0;
  let tableCount = 0;
  let progressCount = 0;
  const addSection = (sec) => {
    if (sections.some((s) => s.id === sec.id)) sec.id = `${sec.id}-${sections.length + 1}`;
    sections.push(sec);
  };
  const parseNumbered = (list) => {
    const items = [];
    for (const l of list) {
      const m = l.match(/^[-*]?\s*([^:：]+?)[:：]\s*(\d+(?:\.\d+)?)\s*(元)?\s*$/) || l.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s*(元)?\s*$/);
      if (m) items.push({ label: m[1].trim(), value: Number(m[2]), ...(m[3] ? { unit: '元' } : {}) });
    }
    return items;
  };
  const parseDayRows = (list) => {
    const rows = [];
    for (const l of list) {
      const t = l.match(/^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/);
      if (t && !/^[-:\s|]+$/.test(t[1]) && !/^---/.test(t[1]) && !/^(时间|日期|安排|项目)$/.test(t[1].trim())) rows.push([t[1], t[2]]);
      else {
        const d = l.match(/^-?\s*(Day\s*\d+|第[一二三四五六日\d]+天)[:：\s]*(.+)$/i);
        if (d) rows.push([d[1], d[2]]);
      }
    }
    return rows;
  };

  const onlyOverviewBlocks = blocks.length === 0 || blocks.every((b) => b.label === '概览');
  if (onlyOverviewBlocks) {
    // fallback generic structure extraction for unstructured travel notes
    const rows = parseDayRows(allLines);
    const tips = allLines.map((l) => l.match(/^[-*]\s+(.+)$/)).filter(Boolean).map((m) => m[1]);
    addSection({ id: 'SECTION-TRAVEL-SUMMARY', title: '行程概览', span: 12, type: 'summary', data: { text: truncate(stripMarkdown(src), 180) } });
    if (rows.length) addSection({ id: 'SECTION-TRAVEL-ITINERARY', title: '行程安排', span: rows.length && tips.length ? 7 : 12, type: 'table', data: { headers: ['时间/天', '安排'], rows } });
    if (tips.length) addSection({ id: 'SECTION-TRAVEL-INSIGHTS', title: '注意事项与建议', span: rows.length ? 5 : 12, type: 'insights', data: { items: tips.slice(0, 6) } });
    addSection({ id: 'SECTION-TRAVEL-SOURCE', title: '原始行程内容', span: 12, type: 'markdown', data: { content: src, editable: true, file: file.path } });
    return {
      title: title || file.name.replace(/\.[^.]+$/, ''),
      subtitle: subtitle || '由本地行程文件自动生成（离线结构抽取）',
      format: 'MD',
      templateNo: rows.length && tips.length ? 3 : 6,
      surfaceKind: 'travel',
      degraded: true,
    generationMode: 'offline-structure-extraction',
      sections,
      sources,
      message: `已从本地文件「${file.name}」抽取 ${rows.length} 条行程与 ${tips.length} 条建议，生成旅行计划 Surface（离线结构抽取）。`,
    };
  }

  for (const block of blocks) {
    const label = block.label;
    const body = block.lines;
    if (/预算/.test(label)) {
      const items = parseNumbered(body).filter((it) => Number.isFinite(it.value));
      if (!items.length) continue;
      if (/进度/.test(label) && !/构成/.test(label)) {
        progressCount += 1;
        addSection({ id: 'SECTION-PROGRESS', title: label, span: 4, type: 'progress', data: { items } });
      } else {
        chartCount += 1;
        const total = items.reduce((a, b) => a + b.value, 0);
        const unit = items.some((i) => i.unit) ? '元' : '';
        addSection({ id: 'SECTION-BUDGET-CHART', title: label, span: 6, type: 'chart', data: { chart: 'pie', unit, total: unit ? total : undefined, items } });
      }
      continue;
    }
    if (/洞察|建议|注意|风险/.test(label)) {
      const actionLine = body.find((l) => /^操作建议[:：]/.test(l));
      const items = body
        .filter((l) => !/^操作建议[:：]/.test(l) && /^[-*]?\s*\S/.test(l))
        .map((l) => l.replace(/^[-*]\s+/, '').replace(/[；;]$/, ''))
        .filter((l) => l.length > 1);
      const actions = actionLine ? actionLine.replace(/^操作建议[:：]\s*/, '').split(/[、,，]/).map((s) => s.trim()).filter(Boolean) : [];
      if (!items.length) continue;
      const span = /关键洞察/.test(label) ? 12 : (/旅行建议/.test(label) ? 6 : 12);
      const id = /关键洞察/.test(label) ? 'SECTION-SIDEBAR-INSIGHTS' : 'SECTION-TRAVEL-INSIGHTS';
      addSection({ id, title: label, span, type: 'insights', data: { items, ...(actions.length ? { actions } : {}) } });
      continue;
    }
    if (/^DAY\s*\d+/i.test(label) || /日程|安排/.test(label) && !/每日/.test(label)) {
      const rows = parseDayRows(body);
      if (rows.length) {
        tableCount += 1;
        addSection({ id: 'SECTION-ITINERARY-TABLE', title: label, span: 6, type: 'table', data: { headers: ['时间/日期', '安排'], rows } });
      } else if (body.length) {
        addSection({ id: `SECTION-TRAVEL-${sections.length + 1}`, title: label, span: 6, type: 'markdown', data: { content: body.map((l) => l.replace(/^[-*]\s+/, '')).join('\n'), editable: true } });
      }
      continue;
    }
    if (/操作/.test(label)) {
      const items = body.map((l) => l.replace(/^片段\s*\d+\s*/, '').trim()).filter(Boolean);
      addSection({ id: 'SECTION-ACTIONS', title: label, span: 2, type: 'actions', data: { items } });
      continue;
    }
    if (/概览/.test(label)) {
      const rows = body.map((l) => l.match(/^([^:：]+?)[:：]\s*(.+)$/)).filter(Boolean).map((m) => [m[1].trim(), m[2].trim()]);
      if (rows.length) {
        tableCount += 1;
        addSection({ id: 'SECTION-OVERVIEW-TABLE', title: label, span: 6, type: 'table', data: { headers: ['项目', '内容'], rows } });
      } else if (body.length) {
        addSection({ id: 'SECTION-TRAVEL-SUMMARY', title: label, span: 12, type: 'summary', data: { text: truncate(body.join(' '), 180) } });
      }
      continue;
    }
    if (/交通策略|每日安排|计划|方案/.test(label)) {
      addSection({ id: `SECTION-TRAVEL-TEXT-${sections.length + 1}`, title: label, span: 4, type: 'markdown', data: { content: body.join('\n'), editable: true } });
      continue;
    }
    if (body.length) {
      addSection({ id: `SECTION-TRAVEL-BLOCK-${sections.length + 1}`, title: label, span: 6, type: 'markdown', data: { content: `## ${label}\n\n${body.join('\n')}`, editable: true } });
    }
  }
  if (!sections.length) {
    return await genericDocSurface({ intent, content, sources, addSource, file , ctx });
  }
  const hasChart = sections.some((s) => s.type === 'chart');
  const hasTable = sections.some((s) => s.type === 'table');
  const hasInsights = sections.some((s) => s.type === 'insights');
  const templateNo = progressCount > 0 || sections.length >= 6 ? 7 : hasChart && hasTable && hasInsights ? 3 : 6;
  return {
    title: title || file.name.replace(/\.[^.]+$/, ''),
    subtitle: subtitle || '由本地行程文件自动生成（离线结构抽取）',
    format: /\.txt$/i.test(file.name) ? 'TXT' : 'MD',
    templateNo,
    surfaceKind: 'travel',
    degraded: true,
    generationMode: 'offline-structure-extraction',
    sections,
    sources,
    message: `已从本地文件「${file.name}」抽取 ${sections.length} 个结构化区块，生成旅行计划 Surface（离线结构抽取，未硬编码目的地）。`,
  };
}

function splitCsvLine(line, delim = ',') {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { cur += '"'; i += 1; }
      else quoted = !quoted;
    } else if (ch === delim && !quoted) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsv(text) {
  const rawLines = lines(text).filter(Boolean);
  if (!rawLines.length) return { header: [], rows: [], anomalies: [], category: {} };
  const delim = (rawLines[0].match(/\t/g) || []).length > (rawLines[0].match(/,/g) || []).length ? '\t' : ',';
  const rows = rawLines.map((l) => splitCsvLine(l, delim));
  const header = rows[0];
  const body = rows.slice(1);
  const toNum = (v) => {
    const s = String(v ?? '').replace(/[¥$￥,\s]/g, '');
    if (s === '') return NaN;
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  };
  let amountIdx = header.findIndex((h) => /金额|amount|预算|费用|cost|price|value|总额/i.test(h));
  if (amountIdx < 0) {
    let best = -1;
    let bestCount = 0;
    for (let c = 0; c < header.length; c += 1) {
      const count = body.filter((r) => Number.isFinite(toNum(r[c]))).length;
      if (count > bestCount) { bestCount = count; best = c; }
    }
    amountIdx = best;
  }
  if (amountIdx < 0) return { header, rows: body, anomalies: [], category: {} };
  let catIdx = header.findIndex((h) => /类别|分类|category|类型|type|部门|dept/i.test(h));
  if (catIdx < 0) catIdx = header.length - 1;
  const labelIdx = header.findIndex((_, i) => i !== amountIdx && i !== catIdx);
  const anomalies = [];
  const category = {};
  body.forEach((r, i) => {
    const amount = toNum(r[amountIdx]);
    if (!Number.isFinite(amount)) return;
    if (amount < 0 || amount >= 200000) {
      const label = r[labelIdx >= 0 ? labelIdx : 0] || r[1] || r[0] || '未知项';
      anomalies.push(`第 ${i + 2} 行「${label}」金额 ${amount} 异常（${amount < 0 ? '负值' : '超出阈值 200000'}）`);
    }
    const key = r[catIdx] || '未分类';
    category[key] = (category[key] || 0) + amount;
  });
  return { header, rows: body, anomalies, category, amountIdx, catIdx };
}

export async function buildOfflineSurface({ intent, content, ctx = {} }) {
  const text = String(intent || '').trim();
  const category = ctx.category || classifyHeuristic(text);
  const turn = ctx.turn ?? 0;
  const sources = [];
  const addSource = (file, note) => {
    if (!file) return;
    if (!sources.find((s) => s.path === file.path)) sources.push({ path: file.path, name: file.name, note: note || '' });
  };
  // Explicit /open focus file: keep file identity stable instead of re-retrieving by filename (avoids drift among duplicates).
  const focusRaw = ctx.focusFile ? content.getFileByPath(ctx.focusFile) : null;
  const focus = focusRaw && (ctx.allowSensitive || (focusRaw.sensitivity !== 'private' && !content.isSensitive(focusRaw.path))) ? focusRaw : null;

  if (category === 'selection') {
    const sel = String(ctx.selection || '').trim() || text;
    return {
      title: '选区智能操作',
      subtitle: '选中即表达意图 · 对选区内容进行理解、改写与创作',
      format: 'TXT',
      templateNo: 11,
      surfaceKind: 'selection',
      sections: [
        { id: 'SECTION-SELECTION-SUMMARY', title: '选区摘要', span: 12, type: 'summary', data: { text: truncate(sel, 180), tags: ['选区', '上下文感知'] } },
        { id: 'SECTION-SELECTION-CONTENT', title: '选区原文', span: 6, type: 'markdown', data: { content: sel, editable: true } },
        { id: 'SECTION-SELECTION-ACTIONS', title: '下一步操作', span: 6, type: 'form', data: { actions: ['总结', '改写', '翻译成英文', '解释含义', '生成文档'], fields: [] } },
        { id: 'SECTION-SELECTION-INSIGHTS', title: '可继续追问', span: 12, type: 'insights', data: { items: ['该 Surface 已关联当前选区上下文，可继续表达「把这段改成表格」或「基于选区生成文档」。', '选区内容来自前台系统上下文，无需用户复制粘贴。'], actions: ['基于选区生成文档'] } },
      ],
      sources: [],
      message: '已捕获前台选区并生成可继续操作的动态 Surface。',
    };
  }

  if (category === 'legacy') {
    const app = (text.match(/(计算器|记事本|设置|浏览器|终端|文件管理器|邮件)/) || [])[1] || '浏览器';
    const exec = ctx.legacyResult || { supported: false, executed: false, reason: 'OS adapter disabled' };
    const executed = exec.executed === true;
    const statusText = executed
      ? `已通过 OS adapter（白名单）启动「${app}」（command=${exec.command || app}）。`
      : `命中 L1 直达规则（目标：${app}），但未执行真实启动：${exec.reason || 'OS adapter 未启用'}。系统不会伪造成功。`;
    return {
      title: '旧入口直达',
      subtitle: executed ? 'OS adapter 已执行白名单启动' : 'L1 规则命中，但 OS adapter 未启用（未启动任何进程）',
      format: 'SYS',
      templateNo: 17,
      surfaceKind: 'legacy',
      degraded: !executed,
      generationMode: executed ? 'os-adapter' : 'offline-noop',
      executed,
      sections: [
        {
          id: 'SECTION-LEGACY-DIALOG',
          title: `${app} · ${executed ? '已启动' : '未启动'}`,
          span: 12,
          type: 'dialog',
          data: {
            messages: [
              { role: 'assistant', text: statusText },
              { role: 'user', text },
            ],
            actions: ['打开计算器', '打开记事本', '打开设置', '打开浏览器', '打开终端'],
          },
        },
        {
          id: 'SECTION-LEGACY-NOTE',
          title: '入口策略与启用方式',
          span: 12,
          type: 'markdown',
          data: { content: '- 高频简单意图：L1 规则 / 快捷键 / 显式命令直达，最低时延\n- 真实启动需设置 AGENTICOS_OS_ADAPTER=1（白名单应用）；未启用时明确返回 unsupported 并记入审计\n- 复杂创作意图：进入 L2/L3，由 Agent 编排并生成 Dynamic Surface\n- 旧入口与 IntentBar 并存，避免「全屏 IntentBar 吞掉打开 App」的入口悖论' },
        },
      ],
      sources: [],
      message: statusText,
    };
  }

  if (category === 'kada') {
    const cands = content.kadaCandidates({ limit: 6 });
    if (cands.length) {
      const pick = cands.find((c) => text.includes(c.name.replace(/\.[^.]+$/, ''))) || cands[0];
      const file = content.getFileById(pick.fileId);
      addSource(file, '未完成旧材料（原件保留）');
      const original = await provRead(content, file, ctx);
      const profile = content.styleProfile();
      const lastLine = pick.lastLine;
      const draft = [
        `# ${pick.name.replace(/\.[^.]+$/, '')} · 续写版本`,
        '',
        '> 保留原件不动，以下为新版本草稿（咔哒 · 续写补全）。',
        '',
        original.trim(),
        '',
        '## 续写与完善',
        '',
        lastLine ? `接着「${lastLine}」继续展开：` : '在原有速写基础上继续展开：',
        '',
        `- 背景与约束：围绕「${truncate(pick.preview, 40)}」补充上下文与边界条件。`,
        `- 方案：沿用原文结构，按「${(profile.rules || []).slice(0, 3).join(' / ')}」逐段补全。`,
        '- 取舍：优先保留作者原意，新增内容以可回退的段落形式追加，不覆盖原始文件。',
        '- 验收：读者仅阅读续写版本即可获得完整论证，且原件仍可对照。',
      ].join('\n');
      const sections = [
        { id: 'SECTION-KADA-ORIGINAL', title: `原版 · ${pick.name}`, span: 6, type: 'markdown', data: { content: original, editable: true, origin: pick.path } },
        { id: 'SECTION-KADA-CONTINUATION', title: `续写草稿（离线模板） · ${pick.name.replace(/\.[^.]+$/, '')}`, span: 6, type: 'markdown', data: { content: draft, editable: true, newVersion: true, note: '离线模式：固定四段续写模板，未调用 LLM，不代表真实语义续写；请人工编辑后再保存。' } },
        { id: 'SECTION-KADA-INSIGHTS', title: '咔哒洞察', span: 12, type: 'insights', data: { items: [`发现未完成信号：${pick.reasons.join('、')}`, `写作风格对齐：${profile.currentStyle}（样本 日记${profile.samples.日记}/工作${profile.samples.工作}/博客${profile.samples.博客}）`, '原件保持不动；续写草稿为离线模板生成（degraded），保存前请人工确认或配置 LLM 重写'], actions: ['保存为新版本（保留原件）', '继续修改当前版本'] } },
      ];
      return {
        title: `咔哒 · ${pick.name}`,
        subtitle: '重新发现旧材料：保留原件，生成离线模板续写草稿（未调用 LLM）',
        format: 'MD',
        templateNo: 19,
        surfaceKind: 'kada',
        degraded: true,
        generationMode: 'offline-continuation-template',
        sections,
        sources,
        message: `咔哒：已保留原件「${pick.name}」，续写草稿由离线模板生成（degraded，未调用 LLM，非真实语义续写）。`,
      };
    }
  }

  if (category === 'ppt') {
    // Retrieval-first: no hardcoded fixture fallback. No source → honest miss.
    const query = text.replace(/PPT|ppt|幻灯片|汇报材料|演示文稿|做一份|生成/g, ' ').trim();
    const hits = (await content.searchWithEmbedding(query || text, { limit: 6, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo })).filter((h) => h.kind === 'document' && h.score >= 0.4);
    const file = focus?.kind === 'document' ? focus : (hits[0] ? content.getFileById(hits[0].fileId) : null);
    if (!file) return await genericDocSurface({ intent: text, content, sources, addSource, file: null , ctx });
    const src = await provRead(content, file, ctx);
    addSource(file, '本地知识源（检索命中）');
    const p = parseHarness(src);
    const title = (src.match(/^#\s+(.+)$/m) || [])[1] || file.name;
    const slides = [
      { layout: 'title', title, subtitle: '基于检索命中的本地文档抽取生成' },
      ...p.headings.slice(0, 6).map((h, i) => ({
        layout: 'content',
        title: h,
        bullets: p.sentences.slice(i * 2, i * 2 + 3).map((s) => truncate(s, 62)),
      })),
      { layout: 'end', title: '谢谢', subtitle: '由 AutOS · Surface Runtime 生成' },
    ];
    const sections = [
      { id: 'SECTION-PPT-DECK', title: '演示文稿', span: 12, type: 'ppt', data: { slides, theme: 'dark-blue' } },
      { id: 'SECTION-PPT-OUTLINE', title: '大纲', span: 4, type: 'toc', data: { items: p.headings } },
      { id: 'SECTION-PPT-INSIGHTS', title: '生成说明', span: 8, type: 'insights', data: { items: [`共生成 ${slides.length} 页幻灯片`, `来源：${file.path}`, '可继续用自然语言要求简化演示文稿或调整页序'], actions: ['导出 PPTX', '重新生成大纲'] } },
    ];
    return {
      title: `汇报 PPT · ${title}`,
      subtitle: '内容决定界面：同一份知识被组织为演示文稿 Surface',
      format: 'PPT',
      templateNo: 19,
      surfaceKind: 'ppt',
      degraded: true,
    generationMode: 'offline-outline-extraction',
      sections,
      sources,
      message: `已从本地文件「${file.name}」离线抽取章节生成 ${slides.length} 页 PPT Surface（未调用 LLM）。`,
    };
  }

  if (category === 'terminal') {
    const events = content.db
      .prepare('SELECT ts, type, session_id, payload FROM events ORDER BY id DESC LIMIT 80')
      .all()
      .reverse();
    const fmtTime = (ts) => new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
    const linesOut = events.map((e) => `${fmtTime(e.ts)}  ${e.type}  ${e.session_id || '-'}  ${truncate(e.payload || '{}', 120)}`);
    const byType = new Map();
    for (const e of events) byType.set(e.type, (byType.get(e.type) || 0) + 1);
    const errors = events.filter((e) => /ERROR|error/.test(e.type + (e.payload || '')));
    // generic log discovery: any public .log/.txt files mentioning log/error, parsed line by line
    const logRows = content.db
      .prepare("SELECT id,path,name FROM files WHERE kind='document' AND sensitivity='public' AND (path LIKE '%.log' OR lower(name) LIKE '%log%') ORDER BY mtime DESC LIMIT 5")
      .all();
    const logLines = [];
    const logErrorLines = [];
    for (const lf of logRows) {
      const textLog = await provRead(content, lf, ctx);
      addSource(content.getFileById(lf.id), '本地日志文件');
      for (const l of lines(textLog)) {
        if (!l) continue;
        logLines.push(`[${lf.path}] ${l}`);
        if (/\b(ERROR|FATAL|WARN|Exception)\b/i.test(l)) logErrorLines.push(`${lf.name}: ${truncate(l, 120)}`);
      }
    }
    const terminalContent = [linesOut.join('\n'), logLines.join('\n')].filter(Boolean).join('\n');
    const sections = [
      { id: 'SECTION-TERMINAL-EVENTS', title: 'RUNTIME 事件流 / 日志回放', span: 8, type: 'terminal', data: { content: terminalContent || '(暂无事件)', source: 'events.db + local logs' } },
      { id: 'SECTION-TERMINAL-SUMMARY', title: '问题初筛结论', span: 4, type: 'insights', data: { items: [
        `共分析 ${events.length} 条运行时事件，覆盖 ${byType.size} 类事件`,
        `错误/异常事件 ${errors.length} 条${errors.length ? '：' + errors.slice(0, 2).map((e) => e.type).join('、') : ''}`,
        `本地日志文件 ${logRows.length} 个，解析 ERROR/WARN 行 ${logErrorLines.length} 条${logErrorLines.length ? '：' + logErrorLines.slice(0, 2).join(' | ') : ''}`,
        '建议动作：优先排查错误事件对应 session 与本地日志 ERROR 行',
      ], actions: ['重新索引工作区', '分析数据表格', '导出诊断报告'] } },
      { id: 'SECTION-TERMINAL-TABLE', title: '事件类型统计', span: 6, type: 'table', data: { headers: ['事件类型', '次数'], rows: [...byType.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v]) } },
      { id: 'SECTION-TERMINAL-PROGRESS', title: '内容理解进度', span: 6, type: 'progress', data: { items: [
        { label: '已索引文件', value: content.stats().files },
        { label: '已完成理解', value: content.stats().understood },
        { label: '语义索引分块', value: content.stats().chunks },
        { label: '知识事实', value: content.stats().knowledge },
      ] } },
    ];
    return { title: '运行时日志分析与问题初筛', subtitle: 'RUNTIME 事件流 + 本地日志 + 认知缓存状态', format: 'LOG', templateNo: 18, surfaceKind: 'terminal', sections, sources, message: `已分析 ${events.length} 条运行时事件，初筛出 ${errors.length} 条异常信号。` };
  }

  if (category === 'browser') {
    const webItems = ctx.webResults?.items || [];
    const hits = webItems.length ? webItems : await content.searchWithEmbedding(text, { limit: 6, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo });
    const items = [];
    for (const h of hits.slice(0, 6)) {
      let text = h.snippet || h.summary || truncate(h.text || '', 220);
      const file = h.fileId ? content.getFileById(h.fileId) : null;
      if (file) {
        const rtext = await provRead(content, file, ctx);
        if (!text) text = truncate(rtext, 220);
        if (items.length < 3) addSource(file, '本地知识来源');
      }
      items.push({
        title: h.name || h.title || h.path || '结果',
        url: h.url || (h.path ? `local://workspace/${h.path}` : 'local-corpus'),
        source: ctx.webResults?.source || 'local-corpus',
        text,
      });
    }
    const isWeb = ctx.webResults?.source === 'web' && ctx.webResults?.supported !== false;
    const note = isWeb ? '外部搜索端点结果（联网）' : '本地认知缓存（未联网：未配置 AGENTICOS_WEB_SEARCH_URL）';
    const sections = [
      { id: 'SECTION-BROWSER-RESULTS', title: isWeb ? '网页结果 Surface' : '本地来源结果 Surface（未联网）', span: 8, type: 'browser', data: { items, query: text } },
      { id: 'SECTION-BROWSER-SUMMARY', title: '融合摘要与核实结论', span: 4, type: 'summary', data: { text: items.length ? `共融合 ${items.length} 条来源（${note}）。${truncate(items[0].text, 120)}` : '未检索到相关来源，可尝试更具体的关键词。', tags: [isWeb ? '联网' : '本地语料', '来源标注'] } },
      { id: 'SECTION-BROWSER-INSIGHTS', title: '下一步', span: 12, type: 'insights', data: { items: [isWeb ? '已对联网结果执行引用检查与来源标注' : `未联网：仅对本地 ${content.stats().files} 个语料文件执行引用检查`, '浏览器 Surface 展示来源卡片而非蓝色链接列表，可继续创作'], actions: ['基于来源生成文档', '搜索相关知识模块', '导出参考资料'] } },
    ];
    return {
      title: truncate(text.replace(/^(联网核实|打开网页|浏览器)\s*/, ''), 40) || '网页结果 Surface',
      subtitle: isWeb ? '互联网/企业来源 + 本地知识融合浏览' : '本地来源（未联网）· 可配置 AGENTICOS_WEB_SEARCH_URL 启用联网',
      format: 'WEB',
      templateNo: 11,
      surfaceKind: 'browser',
      degraded: !isWeb,
      generationMode: isWeb ? 'web-search' : 'local-corpus-offline',
      sections,
      sources,
      message: `已融合 ${items.length} 条${isWeb ? '联网' : '本地'}来源生成浏览器 Surface。`,
    };
  }

  if (category === 'travel') {
    if (focus && focus.kind === 'document') {
      return await genericTravelSurface({ intent: text, content, file: focus, sources, addSource, ctx });
    }
    // Retrieval-first: no destination names or fixture paths are hardcoded.
    // If no travel-like document is retrieved, return an honest miss (never fabricate a plan).
    const hits = (await content.searchWithEmbedding(text, { limit: 8, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo })).filter((h) => h.kind === 'document' && h.score >= 0.4);
    // Relevance gate: at least one specific (non-generic) query token must appear in the retrieved travel doc.
    // Prevents "伦敦五日计划" from latching onto an unrelated 成都行程 document merely because both contain 旅行/行程/计划.
    const specific = specificTokens(text);
    const relevant = hits.filter((h) => {
      if (!specific.length) return true;
      const hay = `${h.path} ${h.name} ${h.snippet || ''} ${h.summary || ''}`.toLowerCase();
      return specific.some((t) => hay.includes(t));
    });
    const hit =
      relevant.find((h) => /travel|旅行|行程|旅游|trip/i.test(`${h.path} ${h.name} ${h.snippet}`)) ||
      relevant.find((h) => /Day\s*\d+|行程|预算|旅行/i.test(h.snippet || ''));
    const hitFile = hit ? content.getFileById(hit.fileId) : null;
    if (!hitFile) return await genericDocSurface({ intent: text, content, sources, addSource, file: null , ctx });
    return await genericTravelSurface({ intent: text, content, file: hitFile, sources, addSource , ctx });
  }

  if (category === 'video') {
    const hits = (await content.searchWithEmbedding(text, { limit: 8, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo })).filter((h) => h.kind === 'document' && h.score >= 0.4);
    let file = null;
    let src = '';
    let p = { segments: [], tags: [] };
    const candidates = [
      ...(focus?.kind === 'document' ? [focus] : []),
      ...hits.map((h) => content.getFileById(h.fileId)).filter(Boolean),
      ...content.db.prepare(`SELECT * FROM files WHERE kind='document' ${ctx.allowSensitive ? '' : "AND sensitivity='public'"} ORDER BY mtime DESC LIMIT 60`).all(),
    ];
    const seen = new Set();
    for (const cand of candidates) {
      if (!cand || seen.has(cand.id)) continue;
      seen.add(cand.id);
      const txt = await provRead(content, cand, ctx);
      const parsed = parseForest(txt);
      if (parsed.segments.length) { file = cand; src = txt; p = parsed; break; }
    }
    const hasAnalyzer = Boolean(process.env.AGENTICOS_VIDEO_ANALYZER === '1');
    if (file) addSource(file, '本地伴随文本/片段标注');
    if (!p.segments.length) {
      return {
        title: '视频语义感知（未分析）',
        subtitle: '缺少伴随文本且未配置多模态分析器：不生成虚构片段',
        format: 'MP4',
        templateNo: 9,
        surfaceKind: 'video',
        degraded: true,
        generationMode: 'no-multimodal-analyzer',
        sections: [
          { id: 'SECTION-VIDEO-NOTICE', title: '视频内容不可用', span: 12, type: 'summary', data: { text: '当前未配置本地视觉/语音分析模型（如 Qwen3-VL），且该视频没有伴随文本标注，因此无法给出片段语义。请配置分析器或提供字幕/说明文件。', tags: ['degraded', '未分析'] } },
          { id: 'SECTION-VIDEO-ACTIONS', title: '下一步', span: 12, type: 'actions', data: { items: ['列出视频相关文件', '配置多模态分析器（AGENTICOS_VIDEO_ANALYZER=1）'] } },
        ],
        sources: [],
        message: '视频未分析：缺少伴随文本标注且未启用多模态分析器（未伪造理解结果）。',
      };
    }
    const poster = content.db.prepare(`SELECT path FROM files WHERE kind IN ('image','video') ${ctx.allowSensitive ? '' : "AND sensitivity='public'"} ORDER BY path LIMIT 1`).get()?.path;
    const title = (src.match(/^#\s+(.+)$/m) || [])[1] || file.name.replace(/\.[^.]+$/, '');
    const sections = [
      { id: 'SECTION-VIDEO-PLAYER', title: `视频素材播放中 · ${title}`, span: 7, type: 'video', data: { title, poster: poster ? `/api/raw?path=${encodeURIComponent(poster)}` : '', segments: p.segments, analysisMode: hasAnalyzer ? 'model' : 'companion-metadata' } },
      { id: 'SECTION-VIDEO-TIMELINE', title: '片段标记与关键信息', span: 5, type: 'timeline', data: { items: p.segments.map((s) => ({ time: `${s.time}s`, label: s.label, index: s.index })) } },
      { id: 'SECTION-VIDEO-TAGS', title: '主题标签与摘要', span: 12, type: 'tags', data: { items: p.tags, summary: truncate(src.replace(/^#.*$/m, ''), 160), note: hasAnalyzer ? '由多模态模型分析' : '来源：伴随文本/元数据（未运行视觉模型，不等同于真实画面理解）' } },
    ];
    return {
      title: `${title} · 视频片段索引`,
      subtitle: hasAnalyzer ? '多模态模型分析 Surface' : '基于伴随文本/元数据生成（未运行视觉/语音模型）',
      format: 'MP4',
      templateNo: 9,
      surfaceKind: 'video',
      degraded: !hasAnalyzer,
      generationMode: hasAnalyzer ? 'multimodal-model' : 'companion-metadata-offline',
      sections,
      sources,
      message: `已基于本地伴随文本/元数据生成 ${p.segments.length} 个视频片段索引（未运行真实多模态模型，不代表画面理解）。`,
    };
  }

  if (category === 'image') {
    const hits = await content.searchWithEmbedding(text, { limit: 10, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo });
    const img = (focus && focus.kind === 'image' ? focus : null)
      || hits.map((h) => content.getFileById(h.fileId)).find((f) => f && f.kind === 'image' && (ctx.allowSensitive || f.sensitivity !== 'private'))
      || content.db.prepare(`SELECT * FROM files WHERE kind='image' ${ctx.allowSensitive ? '' : "AND sensitivity='public'"} ORDER BY path LIMIT 1`).get()
      || null;
    if (!img) {
      return {
        title: '图片语义理解（未找到图片）',
        subtitle: '工作区中没有可用的图片文件',
        format: 'IMG',
        templateNo: 10,
        surfaceKind: 'image',
        degraded: true,
        generationMode: 'retrieval-miss',
        sections: [{ id: 'SECTION-IMAGE-NOTICE', title: '未找到图片', span: 12, type: 'summary', data: { text: '当前工作区没有可访问的图片文件，未生成任何图片内容。', tags: ['degraded'] } }],
        sources: [],
        message: '未找到可分析的图片文件（未伪造识别结果）。',
      };
    }
    const wanted = img.name;
    await provRead(content, img, ctx);
    addSource(img, '原始图片');
    const imgPrivate = img.sensitivity === 'private' || content.isSensitive(img.path);
    let line = '';
    let companion = null;
    const docs = content.db.prepare(`SELECT * FROM files WHERE kind='document' ${ctx.allowSensitive ? '' : "AND sensitivity='public'"} ORDER BY mtime DESC LIMIT 100`).all();
    for (const d of docs) {
      const ptr = lines(await provRead(content, d, ctx));
      const found = ptr.find((l) => l.includes(wanted)) || '';
      if (found) { line = found; companion = d; break; }
    }
    if (!line) {
      const sameDir = docs.filter((d) => d.path.includes('/') && img.path.startsWith(d.path.slice(0, d.path.lastIndexOf('/') + 1)));
      if (sameDir.length === 1) {
        companion = sameDir[0];
        line = truncate(stripMarkdown(await provRead(content, companion, ctx)), 160);
      }
    }
    if (companion) addSource(companion, '本地伴随标注');
    if (!line) {
      return {
        title: '图片语义理解（未识别）',
        subtitle: '未配置视觉模型且缺少伴随标注：不声称理解图片内容',
        format: 'IMG',
        templateNo: 10,
        surfaceKind: 'image',
        degraded: true,
        generationMode: 'no-vision-analyzer',
        sections: [{ id: 'SECTION-IMAGE-NOTICE', title: '图片内容未分析', span: 12, type: 'summary', data: { text: '当前未配置视觉分析模型，且没有与图片同名的伴随说明文件，因此无法描述图片内容。', tags: ['degraded', '未分析'] } }],
        sources,
        message: '图片未分析：未配置视觉模型且缺少伴随标注（未伪造识别结果）。',
      };
    }
    const sections = [
      { id: 'SECTION-IMAGE-PREVIEW', title: wanted, span: 7, type: 'image', data: { src: imgPrivate ? '' : `/api/raw?path=${encodeURIComponent(img.path)}`, name: wanted, caption: line, ...(imgPrivate ? { previewDisabled: true, note: '私密图片预览已禁用（/api/raw 永不提供 private 媒体）' } : {}) } },
      { id: 'SECTION-IMAGE-SUMMARY', title: '语义理解', span: 5, type: 'summary', data: { text: line, tags: ['图片', '伴随标注'] } },
      { id: 'SECTION-IMAGE-SOURCE', title: '来源与下一步', span: 12, type: 'insights', data: { items: [line, companion ? `伴随标注来源：${companion.path}` : '伴随标注来源：同目录说明文件', imgPrivate ? '该 Surface 包含私密来源内容（sensitivity=private）' : '所有图片读取均通过受控 workspace 工具完成'], actions: ['基于图片生成文档', '列出相关文件'] } },
    ];
    return {
      title: '图片语义理解',
      subtitle: '基于本地伴随标注提取（未运行视觉模型）',
      format: 'IMG',
      templateNo: 10,
      surfaceKind: 'image',
      degraded: true,
      generationMode: 'companion-metadata-offline',
      sections,
      sources,
      message: `${line}（来源：本地伴随标注，未运行视觉模型）`,
    };
  }

  if (category === 'search') {
    const hits = await content.searchWithEmbedding(text.replace(/^搜索[:：]?/, ''), { limit: 8, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo });
    let file = focus?.kind === 'document' ? focus : null;
    let src = '';
    let p = { modules: [], related: [] };
    if (file) {
      src = await provRead(content, file, ctx);
      p = parseSearchModules(src);
    }
    for (const h of hits.filter((x) => x.kind === 'document')) {
      const cand = content.getFileById(h.fileId);
      if (!cand || (file && cand.id === file.id)) continue;
      const txt = await provRead(content, cand, ctx);
      const parsed = parseSearchModules(txt);
      if (parsed.modules.length) { file = cand; src = txt; p = parsed; break; }
    }
    if (!file && hits[0]) file = content.getFileById(hits[0].fileId);
    if (file) addSource(file, '本地知识来源');
    let modules = p.modules;
    if (!modules.length && hits.length) {
      modules = hits.map((h) => ({ source: h.sources?.includes('fts') ? '本地全文' : h.sources?.includes('vector') ? '本地向量' : '本地知识', votes: null, comments: null, text: truncate(h.snippet, 200), path: h.path }));
    }
    if (!modules.length) {
      return await genericDocSurface({ intent: text, content, sources, addSource, file: null, ctx });
    }
    const totalComments = modules.reduce((a, b) => a + (b.comments || 0), 0);
    const isLocalCorpus = !ctx.webResults?.supported || ctx.webResults?.source !== 'web';
    const sections = [
      { id: 'SECTION-SEARCH-TAGS', title: '检索概况', span: 12, type: 'tags', data: { items: ['全部 ' + modules.length, isLocalCorpus ? '本地认知缓存（未联网）' : '联网结果', `${modules.length} 个知识模块`, totalComments ? `${totalComments} 条评论` : '本地来源'], query: text } },
      { id: 'SECTION-SEARCH-MODULES', title: '知识模块', span: 12, type: 'search-modules', data: { items: modules } },
      { id: 'SECTION-SEARCH-RELATED', title: '相关问题推荐', span: 12, type: 'related', data: { items: p.related.length ? p.related : modules.slice(0, 3).map((m) => truncate(m.text, 40)) } },
    ];
    return {
      title: truncate(text.replace(/^搜索[:：]?/, ''), 42),
      subtitle: isLocalCorpus ? '本地认知缓存检索结果（未联网）' : '搜索结果已模块化为可独立采信的知识卡片',
      format: 'WEB',
      templateNo: 8,
      surfaceKind: 'search',
      degraded: isLocalCorpus,
      generationMode: isLocalCorpus ? 'local-corpus-offline' : 'local-corpus-modules',
      sections,
      sources,
      message: `已检索并模块化 ${modules.length} 条知识模块${isLocalCorpus ? '（本地语料，未联网）' : '（含来源与赞同/评论可信度信号）'}。`,
    };
  }

  if (category === 'files') {
    const rel = (text.match(/(?:mydocs|workspace)[\w/-]*/) || [''])[0].replace(/^workspace\/?/, '');
    const items = content.listFiles(rel);
    const sections = [
      { id: 'SECTION-FILE-LIST', title: `文件编排 · ${rel || 'workspace'}`, span: 6, type: 'file-list', data: { dir: rel, items } },
      { id: 'SECTION-FILE-ACTIONS', title: '可继续的操作', span: 6, type: 'actions', data: { items: ['打开文件生成 Surface', '按语义搜索工作区', '/newapp 生成旅行计划'] } },
    ];
    return { title: '工作区文件编排', subtitle: '由 AI 编排后的相关文件结果', format: 'WS', templateNo: 13, surfaceKind: 'files', sections, sources: [], message: `已列出 ${items.length} 项文件/目录。` };
  }

  if (category === 'budget') {
    const hits = await content.searchWithEmbedding(text, { limit: 8, allowSensitive: Boolean(ctx.allowSensitive), memo: ctx.memo });
    const file = (focus && focus.kind === 'document' && /(csv|tsv)/i.test(`${focus.path} ${focus.name}`) ? focus : null)
      || hits.map((h) => content.getFileById(h.fileId)).find((f) => f && f.kind === 'document' && /csv|tsv|表格|数据/i.test(`${f.path} ${f.name}`))
      || null;
    if (!file) return await genericDocSurface({ intent: text, content, sources, addSource, file: null , ctx });
    const src = await provRead(content, file, ctx);
    addSource(file, '本地表格数据');
    const p = parseCsv(src);
    if (!p.header.length) return genericDocSurface({ intent: text, content, sources, addSource, file , ctx });
    const sections = [
      { id: 'SECTION-BUDGET-TABLE', title: `数据明细 · ${file.name}`, span: 12, type: 'table', data: { headers: p.header, rows: p.rows, highlightAnomalies: true } },
      { id: 'SECTION-BUDGET-PROGRESS', title: '分类汇总', span: 4, type: 'progress', data: { items: Object.entries(p.category).map(([label, value]) => ({ label, value })) } },
      { id: 'SECTION-BUDGET-INSIGHTS', title: '异常项与分析结论', span: 8, type: 'insights', data: { items: p.anomalies.length ? p.anomalies : ['未发现异常项'], actions: ['导出分析报告', '重新扫描表格'] } },
      { id: 'SECTION-BUDGET-CHART', title: '分类占比', span: 6, type: 'chart', data: { chart: 'pie', items: Object.entries(p.category).map(([label, value]) => ({ label, value })) } },
    ];
    return {
      title: `表格数据分析 · ${file.name}`,
      subtitle: `本地 CSV「${file.name}」内容穿透分析与异常项识别`,
      format: 'XLS',
      templateNo: 12,
      surfaceKind: 'budget',
      degraded: false,
      generationMode: 'offline-table-analysis',
      sections,
      sources,
      message: `已分析 ${p.rows.length} 行数据，识别 ${p.anomalies.length} 个异常项。`,
    };
  }

  if (category === 'doc') {
    return await genericDocSurface({ intent: text, content, sources, addSource, file: focus || null, ctx });
  }

  // general: retrieval-first fusion; no fixture fallback
  return await genericDocSurface({ intent: text, content, sources, addSource, file: focus || null, ctx });
}
