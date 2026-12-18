import {createHash,randomUUID} from 'node:crypto';
import {WorkspaceError} from './workspace.js';

const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const check=(value,message='无效的证据操作')=>{if (!value) throw new WorkspaceError(message);};
const identity=f=>hash([f.sourceId,f.project,f.kind,f.date,f.metric,f.unit]);
const sourceCache=new WeakMap();
const seriesFor=new WeakMap();
const owner=f=>f.project||`source:${f.sourceId}`;

export function evidenceKey(doc,f,i=doc.facts.indexOf(f)) {
  return hash([doc.id,doc.hash,doc.model,i,f.line,f.kind,f.project,f.date,f.metric,f.unit,f.value]);
}

function factsFor(doc) {
  if (sourceCache.has(doc)) return sourceCache.get(doc);
  const lines=doc.text.split(/\r?\n/);
  const facts=doc.facts.map(({kind,project,date,metric,value,unit,label,line},i)=>{
    const raw=lines[line-1]||'';
    return {key:evidenceKey(doc,doc.facts[i],i),
      sourceId:doc.id,name:doc.name,hash:doc.hash,line,kind,project:project||'',date:date||'',
      metric,unit,value,label:label.slice(0,240),text:raw.slice(0,800),rowHash:hash(raw)};
  });
  // Trends are business-time series, separate from later edits to a single row.
  const groups=Map.groupBy(facts.filter(f=>f.kind==='trend'),f=>
    JSON.stringify([f.project,f.metric,f.unit,f.date.length]));
  for (const group of groups.values()) {
    if (new Set(group.map(f=>f.date)).size!==group.length) continue;
    group.sort((a,b)=>a.date.localeCompare(b.date));
    group.forEach((fact,index)=>seriesFor.set(fact,{group,index}));
  }
  sourceCache.set(doc,facts);
  return facts;
}

function index(space) {
  const facts=new Map(),slots=new Map(),months=new Map(),available=new Set();
  for (const doc of space.docs.values()) {
    if (!space.catalog.get(doc.id)?.allowed) continue;
    try {
      const item=space.inspect(doc.name);
      if (item.id!==doc.id || item.stamp!==doc.stamp) continue;
    } catch { continue; }
    available.add(doc.id);
    if (doc.media) continue;
    for (const f of factsFor(doc)) {
      facts.set(f.key,f);
      const id=identity(f);
      if (!slots.has(id)) slots.set(id,[]);
      slots.get(id).push(f);
      if (!f.project || !f.date) continue;
      const group=JSON.stringify([f.project,f.date.slice(0,7)]);
      if (!months.has(group)) months.set(group,[]);
      months.get(group).push(f);
    }
  }
  return {facts,slots,months,available};
}

function compare(before,live) {
  const group=live.slots.get(identity(before))||[];
  const exact=live.facts.get(before.key);
  if (exact) return {before,now:exact,status:'same'};
  // No fuzzy remapping across projects, units, dates or sources. A changed
  // prose line without a unique match is a review item, never inferred truth.
  const matches=before.kind==='trend'?group:group.filter(f=>f.rowHash===before.rowHash);
  if (matches.length===1) {
    const now=matches[0];
    return {before,now,status:before.kind==='trend' && before.value!==now.value?'changed':'same'};
  }
  if (before.kind!=='trend' && before.date && group.length===1 && !matches.length)
    return {before,now:group[0],status:'changed'};
  return {before,now:null,status:group.length>1?'ambiguous':'missing'};
}

function browse(live,query,history) {
  const term=(query.q||'').trim().toLowerCase();
  const month=query.month||'';
  const project=query.project||'';
  const offset=Number(query.offset||0);
  check(term.length<=128 && Number.isSafeInteger(offset) && offset>=0);
  const all=[...live.facts.values()];
  const matches=all.filter(f=>(!query.focus||query.focus===f.key) &&
    (!project||f.project===project) && (!month||f.date.startsWith(month)) &&
    (!term||[f.project,f.name,f.label,f.text,f.date].join(' ').toLowerCase().includes(term)));
  // A reverse link exists only if a confirmed historical reference resolves
  // uniquely to this fact. Same-month suggestions never count as dependencies.
  const reverse=new Map();
  for (const item of history) for (const {now} of item.evidence) {
    if (!now) continue;
    if (!reverse.has(now.key)) reverse.set(now.key,new Set());
    reverse.get(now.key).add(item.id);
  }
  const describe=f=>{
    const trend=seriesFor.get(f);
    const start=trend?Math.max(0,Math.min(trend.index-3,trend.group.length-7)):0;
    const series=trend?trend.group.slice(start,start+7).map(({date,value,line})=>({date,value,line})):[];
    return {...f,series,decisions:[...reverse.get(f.key)||[]]};
  };
  matches.sort((a,b)=>b.date.localeCompare(a.date)||a.name.localeCompare(b.name)||a.line-b.line);
  const rows=matches.slice(offset,offset+80).map(f=>{
    const group=live.months.get(JSON.stringify([f.project,f.date.slice(0,7)]))||[];
    const related=[];
    for (const other of group) {
      if (other.sourceId!==f.sourceId) related.push(other.key);
      if (related.length>=12) break;
    }
    return {...describe(f),related};
  });
  const suggestions=new Set(rows.flatMap(f=>f.related));
  for (const row of rows) suggestions.delete(row.key);
  const valid=(query.selected||'').split(',').slice(0,12).filter(key=>live.facts.has(key));
  return {facts:rows,related:[...suggestions].map(key=>describe(live.facts.get(key))),valid,total:matches.length,
    projects:[...new Set(all.map(f=>f.project).filter(Boolean))].sort()};
}

export class DecisionHistory {
  constructor(board) {
    this.board=board;
    this.space=board.space;
  }

  save(command,live,history) {
    const {root,db}=this.space;
    const {keys,confirm,decision,parent=null,boardVersion}=command;
    check(confirm===true && typeof decision==='string' && decision.trim() && decision.length<=300 &&
      decision.isWellFormed() && !decision.includes('\0'),'请明确确认要保存的决定，最多 300 字');
    check(Array.isArray(keys) && keys.length>=1 && keys.length<=12 && new Set(keys).size===keys.length,
      '请选择 1–12 条不同的依据');
    const facts=keys.map(key=>live.facts.get(key));
    check(facts.every(Boolean),'证据版本或权限发生变化，请重新核对');
    check(facts.every(f=>owner(f)===owner(facts[0])),'不能跨项目绑定；无项目标记时仅可引用同一来源');
    const sources=new Set(facts.map(f=>f.sourceId));
    let snapshot=null;
    if (boardVersion!==undefined) {
      const state=this.board.read(undefined,sources);
      check(state.version===boardVersion && state.cards.length && !state.cards.some(c=>c.type==='unavailable'),
        '画布已变化或有失效卡片，请重新核对');
      // Metadata only for media and task cards; no playback grants or actions.
      snapshot=JSON.stringify({version:state.version,mode:state.mode,cards:state.cards.map(c=>{
        if (c.type==='extension') return {type:c.type,width:c.width,title:'扩展能力',text:'历史回看不复制或执行扩展。'};
        if (c.type==='task') return {type:c.type,width:c.width,title:c.title,state:c.state};
        if (c.type==='media') return {type:c.type,width:c.width,title:c.title,start:c.start,end:c.end};
        return c;
      })});
      check(Buffer.byteLength(snapshot)<=512*1024,'检查点过大，请减少卡片');
    }
    if (parent!==null) {
      const prior=history.find(item=>item.id===parent);
      check(prior && prior.status!=='superseded' && owner(prior.evidence[0].before)===owner(facts[0]),
        '该决定已复核或来源发生变化');
    }
    const id=randomUUID();
    // A reviewed goal can commit the checkpoint and work-board note together.
    db.exec('SAVEPOINT decision_write');
    try {
      check(db.prepare('SELECT count(*) AS n FROM autos_history WHERE root=?').get(root).n<60,
        '最多保留 60 个检查点，请先删除不需要的记录');
      db.prepare('INSERT INTO autos_history VALUES(?,?,?,?,?,?,?)')
        .run(id,root,Date.now(),parent,JSON.stringify(facts),snapshot,decision.trim());
      const bind=db.prepare('INSERT INTO autos_history_sources VALUES(?,?)');
      for (const source of sources) bind.run(id,source);
      db.exec('RELEASE decision_write');
    } catch(error) {
      db.exec('ROLLBACK TO decision_write; RELEASE decision_write');
      throw error;
    }
    return id;
  }

  recordReview(key,decision) {
    return this.save({keys:[key],decision,confirm:true},index(this.space),[]);
  }

  list(live) {
    const {db,root}=this.space;
    const blocked=new Set(db.prepare(`SELECT s.* FROM autos_history_sources s
      JOIN autos_history h ON h.id=s.checkpoint WHERE h.root=?`).all(root)
      .filter(r=>!live.available.has(r.source)).map(r=>r.checkpoint));
    const records=db.prepare(`SELECT id,created,parent,decision,evidence,board IS NOT NULL AS captured
      FROM autos_history WHERE root=? ORDER BY rowid DESC`).all(root).filter(r=>!blocked.has(r.id));
    const parents=new Set(records.map(r=>r.parent));
    return records.map(({id,created,parent,decision,evidence,captured})=>{
      const links=JSON.parse(evidence).map(f=>compare(f,live));
      const status=parents.has(id)?'superseded':links.some(l=>l.status!=='same')?'review':'current';
      return {id,created,parent,decision,status,captured:!!captured,evidence:links};
    });
  }

  request(command,query={}) {
    return this.space.serial(()=>{
      const {db,root}=this.space;
      const live=index(this.space);
      check(!query.focus || live.facts.has(query.focus),'该证据已经变化，请重置并重新查找');
      let history=this.list(live),saved;
      if (command!==undefined) {
        if (command?.action==='checkpoint') saved=this.save(command,live,history);
        else if (command?.action==='open') {
          const item=history.find(h=>h.id===command.id);
          check(item,'记录不可用或已撤权');
          return {item,board:JSON.parse(db.prepare('SELECT board FROM autos_history WHERE root=? AND id=?')
            .get(root,item.id).board)};
        } else if (command?.action==='delete') {
          check(command.confirm===true && typeof command.id==='string');
          check(db.prepare('DELETE FROM autos_history WHERE root=? AND id=?').run(root,command.id).changes===1,
            '检查点已不存在');
        } else check(false);
        history=this.list(live);
      }
      const version=db.prepare('SELECT version FROM autos_boards WHERE root=?').get(root).version;
      const results=browse(live,query,history);
      if (query.focus) history=history.filter(item=>item.evidence.some(e=>e.now?.key===query.focus));
      return {...results,boardVersion:version,history,saved,
        pending:history.filter(item=>item.status==='review').length};
    });
  }
}
