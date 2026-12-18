import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {tx} from './db.js';
import {WorkspaceError} from './workspace.js';
import {evidenceKey} from './history.js';

const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const check=(ok,message='持续意图参数无效')=>{if (!ok) throw new WorkspaceError(message);};
const DAY=86400000;
const operators={gt:'超过',lt:'低于'};

// Install with the canvas: withdrawal must also apply while only the standalone
// canvas is running against this database. A re-grant never revives an old rule.
export function installGoals(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS autos_goals(
      root TEXT, id TEXT PRIMARY KEY, source TEXT, series TEXT, data TEXT NOT NULL, UNIQUE(root,series));
    CREATE TABLE IF NOT EXISTS autos_preferences(
      root TEXT, source TEXT, series TEXT, data TEXT NOT NULL, PRIMARY KEY(root,series));
    CREATE TRIGGER IF NOT EXISTS goals_withdraw AFTER INSERT ON canvas_denied BEGIN
      DELETE FROM autos_goals WHERE source=NEW.id;
      DELETE FROM autos_preferences WHERE source=NEW.id;
    END;`);
}
export function pruneGoals(db,root,found) {
  const deps=db.prepare(`SELECT source FROM autos_goals WHERE root=?
    UNION SELECT source FROM autos_preferences WHERE root=?`).all(root,root);
  for (const {source} of deps) if (!found.get(source)?.allowed) {
    db.prepare('DELETE FROM autos_goals WHERE source=? AND root=?').run(source,root);
    db.prepare('DELETE FROM autos_preferences WHERE source=? AND root=?').run(source,root);
  }
}

// One subscription identifies one source, project, metric, unit and date resolution.
// Only a unique latest observation can trigger work. No mixed-unit conversion.
const cached=new WeakMap();
function seriesFor(doc) {
  if (cached.has(doc)) return cached.get(doc);
  const groups=new Map();
  for (const [i,f] of doc.facts.entries()) {
    if (f.kind!=='trend' || !f.date || !Number.isFinite(f.value)) continue;
    const key=hash([doc.id,f.project,f.metric,f.unit,f.date.length]);
    const existing=groups.get(key);
    if (existing && existing.date>f.date) continue;
    if (existing?.date===f.date) {existing.conflict=true;continue;}
    groups.set(key,{key,source:doc.id,hash:doc.hash,file:doc.name,project:f.project||'',
      metric:f.metric,unit:f.unit,date:f.date,value:f.value,line:f.line,evidence:evidenceKey(doc,f,i)});
  }
  const lines=doc.text.split(/\r?\n/);
  for (const item of groups.values()) {
    if (!item.conflict) item.raw=lines[item.line-1]?.slice(0,512);
  }
  cached.set(doc,groups);
  return groups;
}

function rule(command) {
  const {op,limit,days,budget}=command;
  check(Object.hasOwn(operators,op) && typeof op==='string' && Number.isFinite(limit) &&
    Math.abs(limit)<=1e12 && [1,7,30].includes(days) && Number.isInteger(budget) && budget>=1 && budget<=30);
  return {op,limit,days,budget};
}
function record(g,now,event) {
  g.events=[{time:now,event},...g.events].slice(0,12);
}
function draft(g,s,memory,now) {
  const unit=s.unit?` ${s.unit}`:'';
  const delta=Number(Math.abs(s.value-g.limit).toPrecision(8));
  const headline=`${s.project||s.file} · ${s.metric}复核`;
  const previous=g.trail.at(-2);
  const comparison=previous?`${previous.value} → `:'';
  const result=`${s.date} 实测 ${comparison}${s.value}${unit}，${operators[g.op]}阈值 ${g.limit}${unit}，差额 ${delta}${s.unit==='%'?' 个百分点':unit}。`;
  const source=`依据：${s.file} 第 ${s.line} 行 · ${s.hash.slice(0,10)}`;
  const action=`建议：${memory?.instruction || '核对原始数据与测量条件，再决定是否调整计划。'}`;
  const lines=memory?.style==='evidence'?[source,result,action]:[result,action,source];
  return {id:randomUUID(),time:now,point:s,text:[headline,...lines].join('\n'),
    memory:memory?.revision||null};
}

export class GoalRuntime {
  constructor(board,history,clock=Date.now) {
    this.board=board;
    this.history=history;
    this.space=board.space;
    this.clock=clock;
  }
  series(source) {
    const {space}=this;
    const doc=space.docs.get(source);
    if (!doc || doc.media || !space.catalog.get(source)?.allowed) return;
    try {
      const current=space.inspect(doc.name);
      if (current.id===source && current.stamp===doc.stamp) return seriesFor(doc);
    } catch { /* Missing permission or scan in progress. */ }
  }
  rows(table) {
    return this.space.db.prepare(`SELECT data FROM ${table} WHERE root=? ORDER BY rowid DESC`)
      .all(this.space.root).map(row=>JSON.parse(row.data));
  }
  evaluate(g,s,memory,now) {
    if (now>=g.until) {
      if (g.state!=='expired') record(g,now,'期限已到');
      g.state='expired';
      g.draft=null;
      return;
    }
    if (g.state==='paused') return;
    if (!s || s.conflict) {
      if (g.state!=='blocked') record(g,now,'来源不可用、单位变化或最新值不唯一');
      g.draft=null;
      g.state='blocked';
      return;
    }
    const event=hash([s.date,s.value,g.op,g.limit]);
    g.trail??=[];
    const last=g.trail.at(-1);
    if (!last || last.date!==s.date || last.value!==s.value) {
      g.trail.push({date:s.date,value:s.value,time:now,hash:s.hash});
      g.trail=g.trail.slice(-8);
    }
    const hit=g.op==='gt'?s.value>g.limit:s.value<g.limit;
    if (!hit || g.event!==event) {
      if (g.draft) record(g,now,'观测已变化，撤回旧草稿');
      g.draft=null;
      g.event=event;
      g.handled=false;
      g.charged=false;
    }
    if (!hit || g.handled) {
      g.state=g.used>=g.budget?'exhausted':'active';
      return;
    }
    if (g.draft && g.draft.point.evidence===s.evidence && g.draft.point.file===s.file &&
      g.draft.memory===(memory?.revision||null)) return;
    if (!g.charged && g.used>=g.budget) {g.state='exhausted';return;}
    if (!g.charged) g.used++;
    g.charged=true;
    g.draft=draft(g,s,memory,now);
    g.state='waiting';
    record(g,now,'越界 · 已生成复核草稿');
  }
  persist(g) {
    this.space.db.prepare('UPDATE autos_goals SET data=? WHERE root=? AND id=?')
      .run(JSON.stringify(g),this.space.root,g.id);
  }
  // Called by the content scan, never by the display timer.
  tick() {
    const goals=this.rows('autos_goals');
    if (!goals.length) return;
    const prefs=new Map(this.rows('autos_preferences').filter(m=>m.enabled!==false).map(m=>[m.key,m]));
    const now=this.clock();
    for (const g of goals) {
      const previous=JSON.stringify(g);
      this.evaluate(g,this.series(g.source)?.get(g.key),prefs.get(g.key),now);
      if (JSON.stringify(g)!==previous) this.persist(g);
    }
  }
  snapshot(summary=false) {
    const now=this.clock();
    const memories=this.rows('autos_preferences').filter(m=>this.series(m.source)?.has(m.key));
    const goals=this.rows('autos_goals').map(g=>{
      const s=this.series(g.source)?.get(g.key);
      const m=memories.find(m=>m.key===g.key && m.enabled!==false);
      if (!s || s.conflict || g.until<=now || (g.draft && (g.draft.point.evidence!==s.evidence ||
          g.draft.point.file!==s.file || g.draft.memory!==(m?.revision||null)))) {
        return {id:g.id,state:g.until<=now?'expired':'blocked',used:g.used,budget:g.budget,until:g.until};
      }
      return {...g,point:s};
    });
    const pending=goals.filter(g=>g.draft).length;
    if (summary) {
      const notify=goals.filter(g=>g.notify&&g.draft).map(g=>g.draft.id);
      return {pending,total:goals.length,signal:notify.length?hash(notify):null};
    }
    const series=[];
    for (const source of this.space.docs.keys()) {
      const group=this.series(source);
      if (group) for (const s of group.values()) if (!s.conflict) {
        const {raw,...metadata}=s;
        series.push(metadata);
      }
    }
    return {goals,memories,series,pending};
  }
  request(command) {
    return this.space.serial(()=>{
      if (command!==undefined) tx(this.space.db,()=>this.apply(command));
      return this.snapshot();
    });
  }
  apply(command) {
    const {db,root}=this.space;
    const {action,id,confirm}=command;
    const now=this.clock();
    const goals=this.rows('autos_goals');
    if (action==='create') {
      const s=this.snapshot().series.find(item=>item.key===command.key);
      check(confirm===true && s && s.hash===command.sourceHash,'请重新确认授权来源和当前数值');
      check(goals.length<24 && !goals.some(g=>g.key===s.key),'该指标已有目标或工作区目标已满');
      const spec=rule(command);
      const g={id:randomUUID(),revision:1,source:s.source,key:s.key,state:'active',notify:command.notify===true,...spec,
        created:now,until:now+spec.days*DAY,used:0,events:[]};
      record(g,now,'用户确认目标');
      db.prepare('INSERT INTO autos_goals VALUES(?,?,?,?,?)').run(root,g.id,g.source,g.key,JSON.stringify(g));
    } else if (action==='toggle') {
      const m=this.rows('autos_preferences').find(m=>m.key===command.key);
      check(m && confirm===true && typeof command.enabled==='boolean');
      m.enabled=command.enabled;
      m.revision=randomUUID();
      db.prepare('UPDATE autos_preferences SET data=? WHERE root=? AND series=?').run(JSON.stringify(m),root,m.key);
    } else if (action==='forget') {
      check(confirm===true && typeof command.key==='string');
      db.prepare('DELETE FROM autos_preferences WHERE root=? AND series=?').run(root,command.key);
    } else {
      const g=goals.find(item=>item.id===id);
      check(g,'目标不存在或已撤权');
      const s=this.series(g.source)?.get(g.key);
      if (action==='stop') {
        check(confirm===true);
        db.prepare('DELETE FROM autos_goals WHERE root=? AND id=?').run(root,id);
      } else if (action==='revise') {
        check(confirm===true && s && !s.conflict && s.hash===command.sourceHash &&
          command.revision===g.revision && now<g.until && g.used<g.budget,'目标或来源已变化，或本次预算已用完');
        const spec=rule({op:command.op,limit:command.limit,days:g.days,budget:g.budget});
        check(spec.op!==g.op||spec.limit!==g.limit,'条件没有变化');
        record(g,now,`调整条件：${operators[g.op]} ${g.limit} → ${operators[spec.op]} ${spec.limit} ${s.unit}`);
        Object.assign(g,spec,{draft:null,revision:g.revision+1});
        this.persist(g);
      } else if (action==='remember') {
        const {instruction,style}=command;
        check(confirm===true && s && !s.conflict && ['summary','evidence'].includes(style) &&
          typeof instruction==='string' && instruction.length<=120 && instruction.isWellFormed() &&
          !/[\x00-\x1f]/.test(instruction),'请确认报告偏好，处理建议限 120 字');
        const memory={key:g.key,source:g.source,style,instruction:instruction.trim(),revision:randomUUID(),time:now,enabled:true};
        db.prepare('INSERT OR REPLACE INTO autos_preferences VALUES(?,?,?,?)')
          .run(root,g.source,g.key,JSON.stringify(memory));
      } else if (action==='pause' || action==='resume') {
        check(now<g.until && (action==='pause'?['active','waiting','blocked'].includes(g.state):g.state==='paused'));
        g.draft=null;
        g.state=action==='pause'?'paused':'active';
        record(g,now,action==='pause'?'暂停 · 待审草稿作废':'恢复 · 重新核对最新值');
        this.persist(g);
      } else if (action==='approve'||action==='reject') {
        const memory=this.rows('autos_preferences').find(m=>m.key===g.key && m.enabled!==false);
        check(g.state==='waiting' && g.draft && command.draft===g.draft.id && now<g.until &&
          s && !s.conflict && g.draft.point.evidence===s.evidence && g.draft.point.file===s.file &&
          g.draft.memory===(memory?.revision||null),'草稿、来源或偏好已变化，请重新核对');
        if (action==='approve') {
          check(confirm===true,'请确认写入独立笔记');
          const bytes=fs.readFileSync(this.space.content.resolveSafe(s.file));
          check(createHash('sha256').update(bytes).digest('hex')===s.hash,'原始资料已变化');
          const version=db.prepare('SELECT version FROM autos_boards WHERE root=?').get(root).version;
          this.board.read({action:'note',confirm:true,text:g.draft.text,version});
          if (command.decision!==undefined) this.history.recordReview(s.evidence,command.decision);
        }
        g.handled=true;
        g.draft=null;
        record(g,now,action==='approve'?'已批准 · 写入画布笔记':'已拒绝 · 未写入');
        this.persist(g);
      } else check(false);
    }
    this.tick();
  }
}
