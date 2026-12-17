import {splitDelimitedLine} from './normalize.js';

const calendar = /^(\d{4})[-年/.](\d{1,2})(?:[-月/.](\d{1,2}))?[月日]?/;
const pad = n => String(n).padStart(2,'0');
function dateOf(text) {
  const m = calendar.exec(text);
  if (!m || +m[2]<1 || +m[2]>12) return '';
  if (m[3] && (+m[3]<1 || +m[3]>new Date(Date.UTC(+m[1],+m[2],0)).getUTCDate())) return '';
  return `${m[1]}-${pad(m[2])}${m[3]?'-'+pad(m[3]):''}`;
}

// A project key is a relation, not a filename convention. Tables can carry several projects.
const projectName = /(?:^|[\s#【])([\p{L}\d_.-]{1,32})项目/u;
function subject(text) {
  return text.match(/(?:项目名称|项目|project)\s*[:：]\s*([^\s，,;；]+)/i)?.[1] ||
    text.match(projectName)?.[1] || '';
}

export function interpret(text, name) {
  const lines = text.split(/\r?\n/);
  const project = subject(lines.slice(0,5).join('\n')) || subject(name);
  let columns, delimiter;
  const facts = [];
  for (let i=0;i<lines.length && facts.length<4000;i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    const line = i+1;
    if (/\t|,/.test(raw)) {
      const sep = raw.includes('\t')?'\t':',';
      const row = splitDelimitedLine(raw,sep).map(v=>v.trim());
      const date = row.findIndex(v=>/^(日期|时间|月份?|date|month)$/i.test(v));
      if (date>=0) {
        columns = {date,project:row.findIndex(v=>/^(项目|项目名称|project)$/i.test(v)),names:row};
        delimiter = sep;
        continue;
      }
      if (columns && sep===delimiter) {
        const time = dateOf(row[columns.date] || '');
        if (!time) continue;
        for (let j=0;j<row.length;j++) {
          if (j===columns.date || j===columns.project || !columns.names[j]) continue;
          const field = columns.names[j].match(/^(.+?)(?:[(（]([^()（）]+)[)）])?$/);
          const numeric = /^(-?\d+(?:\.\d+)?)(%|ms|秒|元|次)?$/.exec(row[j]);
          const base = {line,date:time,project:row[columns.project] || project};
          if (numeric && Number.isFinite(+numeric[1])) {
            const unit = numeric[2] || field[2] || '';
            facts.push({...base,kind:'trend',metric:field[1],unit,value:+numeric[1],
              label:`${field[1]} ${numeric[1]}${unit}`});
          } else if (row[j] && /进展|里程碑|事件/.test(field[1])) {
            facts.push({...base,kind:'timeline',label:row[j].slice(0,150)});
          }
        }
        continue;
      }
    }
    let label = raw.replace(/^(?:[-*#]+\s*)/,'').trim();
    if (raw.startsWith('#') || /^(项目|项目名称|project)[:：]/i.test(label)) continue;
    if (name.endsWith('.jsonl')) {
      try {
        const entry = JSON.parse(raw);
        if (typeof entry.content!=='string') continue;
        facts.push({line,kind:'evidence',date:dateOf(String(entry.date || '')),
          label:entry.content.slice(0,180),project:String(entry.project || project)});
      } catch { /* Non-document rows do not constitute evidence. */ }
      continue;
    }
    const date = dateOf(label);
    if (date) label = label.replace(calendar,'').replace(/^[\s·:：|—-]+/,'');
    if (label) facts.push({line,project,date,kind:date?'timeline':'evidence',label:label.slice(0,180)});
  }
  return facts;
}

const aliases = [
  ['租约','租赁','租房','退租','解约'],['房东','出租人','业主'],['告知','通知','知会'],
  ['响应时间','耗时','时延','延迟'],['里程碑','阶段','节点'],['论文','文献','研究'],
  ['成果','交付','产出'],['会议','纪要','决议'],['性能','测试','指标','基准']
];
export function terms(query) {
  const tokens = query.toLowerCase().match(/[a-z0-9_.-]+|[\u4e00-\u9fff]{2,}/g) || [];
  const words = new Set(tokens);
  for (const word of tokens) if (/[\u4e00-\u9fff]/.test(word))
    for (let i=0;i<word.length-1;i++) words.add(word.slice(i,i+2));
  for (const group of aliases) if (group.some(w=>query.includes(w))) group.forEach(w=>words.add(w));
  return [...words].slice(0,80);
}

export function planFor(intent, previous) {
  const brief = /汇报稿|汇报材料|简报|演示文稿|PPT/i.test(intent);
  const follow = brief || /^(?:再|只看|改成|显示这些|恢复全景|查看原始证据|切换到)|(?:这个|该|当前|本)项目/.test(intent);
  const cleaned = intent.replace(/^(?:请|帮我|分析|整理|展示|查找|搜索|看一下|看看|查看|检索|关于|显示|一下|只看|昨天|今天|生成|最近\d+个月|过去半年|\s)+/g,'');
  const explicit = /^(?:这个|本|该|当前)项目/.test(cleaned)?'':subject(cleaned);
  const project = explicit || (follow ? previous?.project : '') || '';
  const months = /半年/.test(intent)?6:Number(intent.match(/(?:最近|过去)(\d{1,2})个?月/)?.[1] ||
    (follow ? previous?.months : 0) || 0);
  const mode = brief?'brief':/只看.*(趋势|指标)|^指标趋势/.test(intent)?'trend':
    /只看.*(时间|里程碑|进展)/.test(intent)?'timeline':
    /只看.*(证据|来源|原文)|^查看原始证据/.test(intent)?'evidence':
    project || /进展|全景|趋势|里程碑/.test(intent)?'overview':'search';
  const inherit = follow && intent!=='恢复全景' && (!explicit || explicit===previous?.project);
  const month = inherit ? previous?.month || '' : '';
  const day = intent.includes('昨天')?'昨天':intent.includes('今天')?'今天':inherit?previous?.day || '':'';
  const metric = intent.match(/只看(.+?)趋势/)?.[1]?.replace(/^(这个项目的|指标)$/,'') || '';
  return {intent,project,months,month,day,metric,mode,query:project || (follow && previous?.query) ||
    cleaned.replace(/过去半年|(?:这个|本|该|当前)?项目|的?进展|指标趋势|里程碑|恢复全景|汇报稿|汇报材料|简报|演示文稿|PPT/gi,'').trim()};
}

function recent(date,months,now) {
  if (!date || !months) return true;
  const start = new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-months+1,1));
  return date.slice(0,7)>=start.toISOString().slice(0,7) && date<=now.toISOString().slice(0,10);
}

// Only an allowlisted sequence of renderers is accepted from a model. It cannot supply values.
export async function layout(llm, plan, available) {
  if (!llm?.configured || plan.mode!=='overview' || available.length<2) return available;
  const answer = await llm.chat([
    {role:'system',content:'按任务排定画布组件的优先级。仅返回 JSON {"sections":[...]}，列出全部给定组件各一次，不编造数据。'},
    {role:'user',content:JSON.stringify({intent:plan.intent,available})}
  ],{tier:'small',json:true,maxTokens:90});
  try {
    const order = JSON.parse(answer).sections;
    if (Array.isArray(order) && order.length===available.length && available.every(t=>order.includes(t))) return order;
  } catch { /* Invalid layout: keep the local order. */ }
  return available;
}

export function assemble(plan, docs, now) {
  const words = terms(plan.query);
  const day = plan.day ? new Date(now.getTime()-(plan.day==='昨天'?86400000:0)).toISOString().slice(0,10) : '';
  const facts = [];
  for (const doc of docs) {
    const {id,name:source,hash} = doc;
    const lines = doc.text.split(/\r?\n/);
    let matched = false;
    for (const f of doc.facts) {
      if (!recent(f.date,plan.months,now)) continue;
      if (plan.month && !f.date.startsWith(plan.month)) continue;
      if (day && f.date!==day) continue;
      if (plan.metric && f.kind==='trend' && !terms(plan.metric).some(w=>f.metric.toLowerCase().includes(w))) continue;
      const original = lines[f.line-1] || '';
      const content = `${source} ${f.project} ${f.label} ${original}`.toLowerCase();
      if (plan.project) {
        if (f.project ? f.project.toLowerCase()!==plan.project.toLowerCase() :
          !content.includes(plan.project.toLowerCase())) continue;
      } else if (plan.query && !words.some(w=>content.includes(w))) continue;
      let label=f.label;
      if (plan.mode==='search' && !words.some(w=>label.toLowerCase().includes(w))) {
        const hit=words.find(w=>original.toLowerCase().includes(w));
        if (hit) {
          const start=Math.max(0,original.toLowerCase().indexOf(hit)-45);
          label=(start?'…':'')+original.slice(start,start+145);
        }
      }
      matched=true;
      facts.push({...f,label,source,id,hash});
    }
    if (!matched && doc.semanticMatch && !day && !plan.month && !plan.months && doc.facts.length)
      facts.push({...doc.facts[0],source,id,hash,label:`语义候选 · ${doc.facts[0].label}`});
  }
  const chronological = (a,b)=>a.date.localeCompare(b.date);
  const graphs = new Map();
  for (const fact of facts.filter(x=>x.kind==='trend')) {
    const key = JSON.stringify([fact.project,fact.metric,fact.unit]);
    if (!graphs.has(key)) graphs.set(key,[]);
    graphs.get(key).push(fact);
  }
  const sections = [];
  const conflicts = [];
  for (const group of graphs.values()) {
    const first = group[0];
    const points = new Map();
    for (const p of group.sort(chronological)) {
      if (points.has(p.date) && points.get(p.date).value!==p.value) conflicts.push(points.get(p.date),p);
      points.set(p.date,p);
    }
    const ambiguous = new Set(conflicts.filter(p=>group.includes(p)).map(p=>p.date));
    const items = [...points.values()].filter(p=>!ambiguous.has(p.date)).slice(-36)
      .map(p=>({...p,label:p.date.slice(5).replace(/^0/,'')+(p.date.length===7?'月':'')}));
    if (items.length) sections.push({type:'trend',title:`${plan.project?'':first.project} ${first.metric}趋势`.trim(),unit:first.unit,items});
  }
  const timeline = facts.filter(f=>f.kind==='timeline').sort(chronological).slice(-40);
  if (timeline.length) sections.push({type:'timeline',title:'项目里程碑',items:timeline});
  // Source diversity before depth, so one long report cannot bury other kinds of evidence.
  const candidates = [...facts.filter(f=>f.kind==='evidence'),...timeline.slice().reverse(),
    ...facts.filter(f=>f.kind==='trend').sort((a,b)=>chronological(b,a))];
  const seen = new Set();
  const primary = [], other = [];
  for (const f of candidates) {
    (seen.has(f.id)?other:primary).push(f);
    seen.add(f.id);
  }
  if (candidates.length) sections.push({type:'evidence',title:conflicts.length?'数值冲突 · 已从趋势排除，请核对原文':'成果与原始证据',
    items:[...conflicts,...primary,...other].slice(0,40)});
  const titles = {overview:'项目进展分析',trend:'指标趋势',timeline:'项目时间线',evidence:'原始证据',search:'检索结果',brief:'项目汇报稿'};
  const mode = plan.mode==='search'?'evidence':plan.mode;
  const visible = sections.filter(s=>mode==='overview' || mode==='brief' || s.type===mode || (conflicts.length && s.type==='evidence'));
  const order = plan.order || [];
  const rank = type=>order.includes(type)?order.indexOf(type):order.length;
  return {...plan,title:[plan.project,plan.month,titles[plan.mode]].filter(Boolean).join(' · '),
    sections:visible.sort((a,b)=>rank(a.type)-rank(b.type)).slice(0,12)};
}
