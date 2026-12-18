import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import {tx} from './db.js';
import {WorkspaceError} from './workspace.js';
import {matchMedia} from './media.js';

const check=(ok,message='来源或候选已变化，请刷新')=>{if(!ok) throw new WorkspaceError(message);};
const folderOf=name=>path.posix.dirname(name.replaceAll('\\','/'));
const token=doc=>createHash('sha256').update(JSON.stringify([doc.hash,doc.model,doc.name])).digest('hex');
const seconds=7*86400;

export function installActivity(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS autos_watches(
    id TEXT PRIMARY KEY, root TEXT, anchor TEXT, version TEXT, folder TEXT,
    query TEXT, expires INTEGER, paused INTEGER, notify INTEGER);
    CREATE TABLE IF NOT EXISTS autos_discoveries(
      id TEXT PRIMARY KEY, rule TEXT, source TEXT, version TEXT, status TEXT, span TEXT,
      UNIQUE(rule,source));
    CREATE TRIGGER IF NOT EXISTS autos_watch_cleanup AFTER DELETE ON autos_watches BEGIN
      DELETE FROM autos_discoveries WHERE rule=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS autos_watch_withdraw AFTER INSERT ON canvas_denied BEGIN
      DELETE FROM autos_watches WHERE anchor=NEW.id;
      DELETE FROM autos_discoveries WHERE source=NEW.id;
    END;`);
}

export class Activity {
  constructor(board,clock=Date.now,writer=null) {
    this.writer=writer;
    this.board=board;
    this.space=board.space;
    this.clock=clock;
    this.db=this.space.db;
    this.root=this.space.root;
  }
  rules() {
    return this.db.prepare('SELECT * FROM autos_watches WHERE root=? ORDER BY rowid DESC').all(this.root);
  }
  current(id) {
    const doc=this.space.docs.get(id);
    if (!doc || !this.space.catalog.get(id)?.allowed) return null;
    try {
      const item=this.space.inspect(doc.name);
      return item.id===id && item.stamp===doc.stamp?doc:null;
    } catch { return null; }
  }
  enabled(r) {
    const doc=this.current(r.anchor);
    return !r.paused && r.expires>this.clock() && doc && token(doc)===r.version;
  }
  eligible(r,doc) {
    return doc?.media && ['image','video'].includes(doc.media.kind) && folderOf(doc.name)===r.folder;
  }
  mark(rule,doc,status,hit) {
    const span=hit?JSON.stringify({start:hit.start,end:hit.end,basis:'vision'}):null;
    this.db.prepare('INSERT OR REPLACE INTO autos_discoveries VALUES(?,?,?,?,?,?)')
      .run(randomUUID(),rule,doc.id,token(doc),status,span);
  }
  async tick() {
    const c=this.space;
    if (!c.media||c.closed) return;
    const known=this.db.prepare('SELECT version,status FROM autos_discoveries WHERE rule=? AND source=?');
    for (const r of this.rules()) {
      if (!c.catalog.get(r.anchor)?.allowed) {
        this.db.prepare('DELETE FROM autos_watches WHERE id=?').run(r.id);
        continue;
      }
      if (!this.enabled(r)||!c.compute.canStart()) continue;
      for (const doc of c.docs.values()) {
        if (!this.eligible(r,doc)||!doc.media.scenes.length) continue;
        const previous=known.get(r.id,doc.id);
        if (previous?.status==='baseline' && previous.version===doc.stamp) continue;
        if (previous?.version===token(doc)||!this.current(doc.id)) continue;
        // Search only this newly indexed asset. Do not pull in adjacent subtitle files.
        let vector;
        try {
          vector=await c.compute.background('match',()=>c.media.encodeBackground?
            c.media.encodeBackground(r.query):c.media.encode(r.query));
        } catch (error) {
          if (error.code==='MEDIA_YIELD'||c.closed) return;
          c.compute.event('match','failed');
          continue;
        }
        const [hit]=await matchMedia('画面：'+r.query,[doc],{encode:async()=>vector});
        if (c.closed) return;
        const active=this.rules().find(item=>item.id===r.id);
        if (active && this.enabled(active) && this.current(doc.id)===doc)
          this.mark(r.id,doc,hit?'pending':'miss',hit);
        return; // One candidate per scan. Leave the next turn to foreground requests.
      }
    }
  }
  pending() {
    const result=[];
    for (const r of this.rules()) {
      if (!this.enabled(r)) continue;
      for (const item of this.db.prepare("SELECT * FROM autos_discoveries WHERE rule=? AND status='pending'").all(r.id)) {
        const doc=this.current(item.source);
        if (!this.eligible(r,doc)||item.version!==token(doc)) continue;
        const {start,end,basis}=JSON.parse(item.span);
        const text=doc.media.speech.filter(s=>s.start<end&&s.end>start)
          .map(s=>s.text).join(' ').slice(0,600);
        const anchor=this.current(r.anchor);
        if (!anchor) continue;
        result.push({id:item.id,rule:r.id,query:r.query,notify:!!r.notify,document:anchor.name,
          excerpt:anchor.text.slice(0,240),source:doc.name,mediaId:doc.id,hash:doc.hash,
          kind:doc.media.kind,start,end,basis,text});
      }
    }
    return result;
  }
  state() {
    const {space}=this;
    const documents=[],folders=new Set();
    for (const doc of space.docs.values()) {
      if (!this.current(doc.id)) continue;
      folders.add(folderOf(doc.name));
      if (!doc.media && !doc.subtitles) documents.push({id:doc.id,name:doc.name,hash:doc.hash});
    }
    for (const folder of space.directories||[]) folders.add(folder);
    const rules=this.rules().map(r=>({id:r.id,query:r.query,folder:r.folder,notify:!!r.notify,
      document:this.current(r.anchor)?.name,expires:r.expires,
      state:r.expires<=this.clock()?'expired':r.paused?'paused':this.enabled(r)?'active':'changed'}));
    return {documents,folders:[...folders],rules,pending:this.pending(),compute:space.compute.stats(),
      workers:space.media?.status?.()||null,writer:this.writer?.stats()||null};
  }
  request(command) {
    return this.space.serial(async()=>{
      if (command!==undefined) await this.apply(command);
      return this.state();
    });
  }
  async apply(command) {
    const {action,id,confirm}=command;
    const {space:c,db}=this;
    if (action==='defer') return c.compute.defer(command.paused);
    if (action==='release') {
      check(c.media?.releaseIdle,'未配置媒体执行器');
      c.media.releaseIdle();
      if (this.writer && !this.writer.stats().busy) await this.writer.clear();
      return;
    }
    const rules=this.rules();
    if (action==='watch') {
      const doc=this.current(id);
      const query=command.query?.trim?.();
      check(confirm===true && doc && !doc.media && !doc.subtitles && doc.hash===command.hash);
      check(query && query.length<=80 && !/[\x00-\x1f]/.test(query),'请输入 1–80 字的画面描述');
      check(c.media && rules.length<8 && this.state().folders.includes(command.folder),'请选择一个已授权目录，最多 8 条订阅');
      check(!rules.some(r=>r.anchor===id && r.folder===command.folder && r.query===query),'已有相同订阅');
      const key=randomUUID();
      // Build the baseline from the filesystem, including unprocessed/deferred files.
      const existing=c.discover();
      tx(db,()=>{
        db.prepare('INSERT INTO autos_watches VALUES(?,?,?,?,?,?,?,?,?)').run(key,this.root,id,token(doc),
          command.folder,query,this.clock()+seconds*1000,0,Number(command.notify===true));
        const insert=db.prepare("INSERT INTO autos_discoveries VALUES(?,?,?,?,'baseline',NULL)");
        for (const item of existing.values()) {
          if (item.allowed && ['image','video'].includes(item.mediaKind) && folderOf(item.name)===command.folder)
            insert.run(randomUUID(),key,item.id,item.stamp);
        }
      });
      return;
    }
    if (['pause','resume','stop'].includes(action)) {
      const r=rules.find(r=>r.id===id);
      check(r && confirm===true);
      if (action==='stop') db.prepare('DELETE FROM autos_watches WHERE id=?').run(id);
      else {
        check(r.expires>this.clock());
        db.prepare('UPDATE autos_watches SET paused=? WHERE id=?').run(Number(action==='pause'),id);
        if (action==='pause') db.prepare("DELETE FROM autos_discoveries WHERE rule=? AND status='pending'").run(id);
      }
      return;
    }
    const proposal=this.pending().find(p=>p.id===id);
    check(proposal);
    if (action==='reject') {
      db.prepare("UPDATE autos_discoveries SET status='rejected' WHERE id=?").run(id);
      return;
    }
    check(action==='approve' && confirm===true,'需要明确批准');
    const rule=rules.find(r=>r.id===proposal.rule);
    const anchor=this.current(rule.anchor);
    check(await c.digest(proposal.source)===proposal.hash && await c.digest(anchor.name)===anchor.hash);
    check(this.pending().some(item=>item.id===id));
    tx(db,()=>{
      const key=c.citeMedia({...proposal,id:proposal.mediaId});
      const refs=[...this.board.catalog().values()];
      const document=refs.find(r=>r.type==='document' && r.sourceId===rule.anchor);
      const clip=refs.find(r=>r.type==='media' && r.clipKey===key);
      check(document && clip);
      let state=this.board.read();
      const empty=!state.cards.length;
      for (const ref of [document,clip]) {
        if (state.choices.some(c=>c.key===ref.key)) state=this.board.read({action:'add',key:ref.key,version:state.version});
      }
      if (empty && state.cards[0].width===6)
        this.board.read({action:'style',id:state.cards[1].id,width:6,version:state.version});
      db.prepare("UPDATE autos_discoveries SET status='approved' WHERE id=?").run(id);
    });
  }
}
