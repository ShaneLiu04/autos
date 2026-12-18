import {createHash,randomUUID} from 'node:crypto';
import {WorkspaceError} from './workspace.js';
import {appearance,changeLayout} from './board-layout.js';
import {evidenceKey} from './history.js';

function check(ok,message='画布操作无效') {
  if (!ok) throw new WorkspaceError(message);
}
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');

// Compare fingerprints of the visible points, not stored copies of the original rows.
const pointKey=p=>digest([p.date,p.value]);
function binding(ref) {
  const {key,type,slot}=ref;
  const marks=type==='trend'?ref.read().points.map(pointKey):undefined;
  return {key,type,slot,marks};
}
function replacement(card,ref) {
  const {title,key,type}=ref;
  const current=ref.read();
  const result={title,key,type,hash:current.hash};
  if (type==='document') return {...result,preview:current.text.slice(0,600)};
  const old=[...(card.marks||[])];
  result.changes=current.points.filter(point=>{
    const index=old.indexOf(pointKey(point));
    if (index===-1) return true;
    old.splice(index,1);
    return false;
  });
  return {...result,unit:current.unit,source:current.source,removed:old.length};
}

// Persist opaque references, never source text, model output or task approval tokens.
// A note is an explicit independent copy, not a derived source reference.
export class WorkBoard {
  constructor(space,tasks) {
    this.space=space;
    this.tasks=tasks;
    const {db,root}=space;
    db.exec(`CREATE TABLE IF NOT EXISTS autos_boards(
      root TEXT PRIMARY KEY, version INTEGER NOT NULL, cards TEXT NOT NULL)`);
    db.prepare("INSERT OR IGNORE INTO autos_boards VALUES(?,0,'[]')").run(root);
  }

  catalog() {
    const {space}=this;
    const refs=new Map(),files=new Map();
    const groupOf=f=>JSON.stringify([f.project,f.metric,f.unit]);
    const related=new Set();
    for (const section of space.surface?.sections||[]) {
      for (const item of section.items) {
        if (section.type==='media') related.add(digest([item.id,item.hash,item.start,item.end,item.basis]));
        else related.add(digest([item.id,item.hash,item.kind==='trend'?groupOf(item):null]));
      }
    }
    function offer(type,identity,title,read,match,sourceId=identity[0]) {
      const key=digest([type,...identity]);
      // Version-independent identities never match by title or filename alone.
      const slot=['document','trend'].includes(type)?digest([type,identity[0],identity[3]]):undefined;
      refs.set(key,{key,type,title,read,slot,sourceId,clipKey:type==='media'?identity[0]:null,
        extensionBinding:type==='extension'?identity[0]:null,related:related.has(match)});
    }
    for (const doc of space.docs.values()) {
      if (!space.catalog.get(doc.id)?.allowed) continue;
      try {
        const current=space.inspect(doc.name);
        if (current.id!==doc.id || current.stamp!==doc.stamp) continue;
      } catch { continue; }
      files.set(doc.name,doc);
      if (doc.media) continue;
      const identity=[doc.id,doc.hash,doc.model];
      offer('document',identity,doc.name,()=>({
        text:doc.text.slice(0,3000),truncated:doc.text.length>3000,hash:doc.hash,
        events:doc.facts.filter(f=>f.kind==='timeline'&&f.date)
          .sort((a,b)=>a.date.localeCompare(b.date)).slice(-12)
          .map(({date,label,line})=>({date,label,line}))
      }),digest([doc.id,doc.hash,null]));
      const series=new Map();
      for (const fact of doc.facts) {
        if (fact.kind!=='trend') continue;
        const group=groupOf(fact);
        if (!series.has(group)) series.set(group,[]);
        series.get(group).push(fact);
      }
      for (const [group,items] of series) {
        const {project,metric,unit}=items[0];
        offer('trend',[...identity,group],[project,metric].filter(Boolean).join(' · '),()=>{
          const lines=doc.text.split(/\r?\n/);
          const points=items.sort((a,b)=>a.date.localeCompare(b.date)||a.line-b.line).slice(-60)
            .map(f=>({date:f.date,value:f.value,line:f.line,evidenceKey:evidenceKey(doc,f),raw:lines[f.line-1]?.slice(0,512)}));
          return {points,unit,source:doc.name,hash:doc.hash,total:items.length};
        },digest([doc.id,doc.hash,group]));
      }
    }
    for (const clip of space.clips()) {
      const doc=files.get(clip.source);
      if (doc?.id!==clip.id || doc.hash!==clip.hash) continue;
      if (clip.basis==='subtitle' && !clip.speech.some(c=>c.origin==='subtitle' &&
          c.start===clip.start && files.get(space.docs.get(c.id)?.name)?.hash===c.hash)) continue;
      const {id,hash,start,end,kind,key}=clip;
      offer('media',[key],`${clip.source}${kind==='image'?'':` · ${start}s`}`,
        ()=>({idRef:id,hash,start,end,kind,
          speech:clip.speech.filter(s=>s.origin==='speech').map(s=>s.text).join(' ').slice(0,600)}),
        digest([id,hash,start,end,clip.basis]),id);
    }
    if (this.tasks) {
      for (const job of this.tasks.rows('ORDER BY rowid DESC LIMIT 50')) {
        const doc=files.get(job.file);
        if (!doc || doc.hash!==job.digest) continue;
        offer('task',[job.id,job.digest],`${job.file} · 修订 ${job.version}`,
          ()=>({state:job.state,cap:job.cap,job:job.id}),undefined,doc.id);
      }
    }
    space.extensions?.contribute(offer,files);
    return refs;
  }

  request(command) {
    return this.space.serial(()=>this.read(command));
  }

  // Also used while the history service holds the canvas serial queue.
  read(command,dependencies) {
      const {db,root}=this.space;
      const row=db.prepare('SELECT version,cards FROM autos_boards WHERE root=?').get(root);
      const savedState=JSON.parse(row.cards);
      const board=Array.isArray(savedState)?{mode:'review',cards:savedState}:savedState;
      let {cards}=board;
      const refs=this.catalog();
      const slots=new Map([...refs.values()].filter(r=>r.slot).map(r=>[r.slot,r]));
      for (const card of cards) {
        if (!card.key) card.type='note';
        else if (!card.type && refs.has(card.key)) Object.assign(card,binding(refs.get(card.key)));
      }
      const candidate=card=>card?.slot && !refs.has(card.key) && slots.get(card.slot);
      if (command!==undefined) {
        check(command?.version===row.version,'工作画布已在其他窗口更新，请刷新后重试');
        const {action,key,id,text}=command;
        const index=cards.findIndex(c=>c.id===id);
        const count=cards.length;
        if (action==='add') {
          check(refs.has(key),'来源已变化或不可用，请重新选择');
          check(!cards.some(c=>c.key===key),'已在工作画布中');
          cards.push({id:randomUUID(),...binding(refs.get(key))});
        } else if (['collect','preview','compose'].includes(action)) {
          const pending=[...refs.values()].filter(r=>r.related && !cards.some(c=>c.key===r.key));
          check(pending.length && Array.isArray(command.keys) && pending.length===command.keys.length &&
            pending.every(r=>command.keys.includes(r.key)),'当前查询或来源已变化，请刷新并重新确认');
          check(cards.length+pending.length<=24,'超过 24 张卡片，请缩小查询范围或手动添加');
          for (const ref of pending) cards.push({id:randomUUID(),...binding(ref)});
          const surface=this.space.surface;
          const modelOrder=command.mode==='review' && surface?.layoutSource==='model';
          const priority=modelOrder?surface.sections.map(s=>s.type==='media'?'media':s.type==='trend'?'trend':'document'):[];
          if (command.mode!==undefined || action!=='collect')
            changeLayout(board,{action:'arrange',mode:command.mode},priority);
          if (action!=='collect') {
            const items=board.cards.map(c=>{
              const ref=refs.get(c.key);
              const style=appearance(c,board.mode);
              if (ref && style.view==='timeline' && !ref.read().events?.length) style.view='text';
              return {type:ref?.type||(c.key?'unavailable':'note'),title:ref?.title,...style};
            });
            const signature=digest([row.version,board.mode,board.cards.map(c=>c.key||c.id),items]);
            if (action==='preview') return {items,signature,layoutSource:modelOrder?'model':'rules'};
            check(signature===command.signature,'布局预览已失效，请重新生成');
          }
        } else if (action==='rebind') {
          const next=candidate(cards[index]);
          check(command.confirm===true && next && next.key===key && !cards.some(c=>c.key===key),
            '新版本已变化、已在画布或不再可用，请重新核对');
          Object.assign(cards[index],binding(next));
        } else if (action==='note') {
          check(command.confirm===true && typeof text==='string' && text.trim() && text.length<=4000 &&
            text.isWellFormed() && !text.includes('\0'),'请确认保存 1–4000 字的笔记');
          if (id===undefined) cards.push({id:randomUUID(),type:'note',text});
          else {
            check(index>=0 && !cards[index].key);
            cards[index].text=text;
          }
        } else if (action==='remove') {
          check(index>=0);
          cards.splice(index,1);
        } else changeLayout(board,command);
        cards=board.cards;
        if (count!==cards.length) delete board.undo;
        check(cards.length<=24,'最多保存 24 张卡片，请先移除不需要的内容');
        const saved=db.prepare('UPDATE autos_boards SET version=version+1,cards=? WHERE root=? AND version=?')
          .run(JSON.stringify(board),root,row.version);
        check(saved.changes===1,'画布已更新，请重新载入');
        row.version++;
      }
      const used=new Set(cards.map(c=>c.key));
      return {version:row.version,craft:!!this.tasks,mode:board.mode,template:!!board.template,
        canUndo:!!board.undo,
        choices:[...refs.values()].filter(ref=>!used.has(ref.key)).map(({key,type,title,related})=>({key,type,title,related})),
        cards:cards.map(card=>{
          const {id,key,text}=card;
          const style=appearance(card,board.mode);
          if (!key) return {id,type:'note',text,...style};
          const ref=refs.get(key);
          if (ref) {
            dependencies?.add(ref.sourceId);
            const data=ref.read();
            if (style.view==='timeline' && !data.events?.length) style.view='text';
            return {id,type:ref.type,title:ref.title,...style,...data};
          }
          const next=candidate(card);
          if (next && !used.has(next.key)) return {id,type:'unavailable',...style,replacement:replacement(card,next)};
          return {id,type:'unavailable'};
        })};
  }
}
