import {randomUUID,createHash} from 'node:crypto';
import {validate,run} from './extension-kit.js';
import {WorkspaceError} from './workspace.js';
import {tx} from './db.js';

const check=(ok,message='能力或授权已变化，请重新核对')=>{if(!ok) throw new WorkspaceError(message);};
const supports=(manifest,doc)=>!!doc && (manifest.input==='lines'?doc.ext!=='speech':doc.ext===manifest.input);
const fingerprints=new WeakMap();
function fingerprint(doc) {
  if (!doc.media) return doc.hash;
  if (!fingerprints.has(doc)) fingerprints.set(doc,createHash('sha256')
    .update(JSON.stringify([doc.hash,doc.model,doc.media.speech])).digest('hex'));
  return fingerprints.get(doc);
}
export function installExtensions(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS autos_extensions(
    root TEXT, id TEXT, revision TEXT, manifest TEXT, source TEXT, digest TEXT, binding TEXT, pinned INTEGER,
    PRIMARY KEY(root,id));
    CREATE TRIGGER IF NOT EXISTS extension_withdraw AFTER INSERT ON canvas_denied BEGIN
      UPDATE autos_extensions SET source=NULL,digest=NULL,binding=NULL,pinned=0 WHERE source=NEW.id;
    END;`);
}

export class Extensions {
  constructor(board) {
    this.board=board;
    this.space=board.space;
    this.db=this.space.db;
    this.root=this.space.root;
    this.pending=new Map();
  }
  entries() {
    return this.db.prepare('SELECT * FROM autos_extensions WHERE root=? ORDER BY rowid').all(this.root)
      .map(e=>({...e,manifest:JSON.parse(e.manifest)}));
  }
  notices() {
    return this.entries().filter(item=>item.source && !item.binding && item.manifest.trigger==='change-notice').length;
  }
  commands() {
    const entries=this.entries().filter(item=>item.binding);
    return entries.flatMap(({source,digest,manifest})=>{
      const doc=this.space.docs.get(source);
      if (!doc || !this.space.catalog.get(source)?.allowed || fingerprint(doc)!==digest) return [];
      try {
        const current=this.space.inspect(doc.name);
        if (current.id!==source || current.stamp!==doc.stamp) return [];
      } catch {return [];}
      return [{title:manifest.title,command:manifest.command,status:'ready'}];
    });
  }
  sources() {
    const docs=new Map();
    for (const doc of this.space.docs.values()) {
      if (!this.space.catalog.get(doc.id)?.allowed) continue;
      if (!doc.media?.speech?.length && !['csv','tsv','txt','md','markdown'].includes(doc.name.split('.').pop().toLowerCase())) continue;
      try {
        const current=this.space.inspect(doc.name);
        if (current.id===doc.id && current.stamp===doc.stamp)
          docs.set(doc.id,{id:doc.id,hash:fingerprint(doc),name:doc.name,ext:doc.media?'speech':current.ext});
      } catch { /* A missing or unreadable source never grants access. */ }
    }
    return docs;
  }
  state() {
    const sources=this.sources();
    const extensions=this.entries().map(({id,manifest,revision,source,digest,pinned})=>{
      const doc=sources.get(source);
      const status=!source?'disabled':doc?.hash===digest?'ready':'changed';
      return {id,manifest,revision,status,pinned:!!pinned&&status==='ready',source:doc||null};
    });
    return {extensions,sources:[...sources.values()]};
  }
  evaluate(entry) {
    const doc=this.space.docs.get(entry.source);
    check(doc && entry.digest===fingerprint(doc) && this.space.catalog.get(doc.id)?.allowed);
    return {...run(entry.manifest,doc.media?.speech||doc.text),source:doc.name,hash:entry.digest};
  }
  contribute(offer,files) {
    for (const entry of this.entries()) {
      if (!entry.pinned) continue;
      const doc=this.space.docs.get(entry.source);
      if (!doc || files.get(doc.name)!==doc || fingerprint(doc)!==entry.digest) continue;
      offer('extension',[entry.binding,entry.digest],entry.manifest.title,()=>this.evaluate(entry),null,doc.id);
    }
  }
  request(body) {
    return this.space.serial(()=>{
      if (body===undefined) return this.state();
      const {action,id,revision,confirm}=body;
      const entries=this.entries();
      if (action==='install') {
        const m=validate(body.manifest);
        check(confirm===true && entries.length<24,'需要确认安装，每个工作区最多 24 项');
        check(!entries.some(e=>e.id===m.id||e.manifest.command.toLowerCase()===m.command.toLowerCase()),'重复标识或指令');
        this.db.prepare('INSERT INTO autos_extensions VALUES(?,?,?,?,NULL,NULL,NULL,0)')
          .run(this.root,m.id,randomUUID(),JSON.stringify(m));
        return this.state();
      }
      const item=entries.find(e=>e.id===id && e.revision===revision);
      check(item);
      const docs=this.sources();
      if (action==='grant') {
        const doc=docs.get(body.source);
        check(confirm===true && supports(item.manifest,doc) && doc.hash===body.hash,'请重新确认文件与版本');
        this.db.prepare('UPDATE autos_extensions SET source=?,digest=?,binding=?,pinned=0 WHERE root=? AND id=?')
          .run(doc.id,doc.hash,randomUUID(),this.root,id);
      } else if (action==='revoke') {
        this.db.prepare('UPDATE autos_extensions SET source=NULL,digest=NULL,binding=NULL,pinned=0 WHERE root=? AND id=?')
          .run(this.root,id);
      } else if (action==='uninstall') {
        check(confirm===true);
        this.db.prepare('DELETE FROM autos_extensions WHERE root=? AND id=?').run(this.root,id);
      } else {
        check(item.binding && docs.get(item.source)?.hash===item.digest);
        const result=this.evaluate(item);
        const signature=createHash('sha256').update(JSON.stringify([item.binding,result])).digest('hex');
        if (action==='run') {
          const token=randomUUID();
          this.pending.set(id,{token,signature,until:Date.now()+120000});
          return {...this.state(),preview:{...result,token,id}};
        }
        const pending=this.pending.get(id);
        check(action==='pin' && confirm===true && !item.pinned && pending && pending.token===body.token &&
          pending.signature===signature && pending.until>Date.now(),'请重新运行并确认当前结果');
        tx(this.db,()=>{
          this.db.prepare('UPDATE autos_extensions SET pinned=1 WHERE root=? AND id=?').run(this.root,id);
          const ref=[...this.board.catalog().values()].find(r=>r.extensionBinding===item.binding);
          check(ref);
          const version=this.board.read().version;
          this.board.read({action:'add',key:ref.key,version});
        });
      }
      this.pending.delete(id);
      return this.state();
    });
  }
}
