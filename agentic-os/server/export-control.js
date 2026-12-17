import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {tx} from './db.js';
import {WorkspaceError} from './workspace.js';

const hash=value=>createHash('sha256').update(value).digest('hex');
const fields={preview:['ids','formats'],approve:['token'],reject:['token'],grant:[],revoke:[],audit:[]};
const check=(ok,message,code='INVALID')=>{if (!ok) throw new WorkspaceError(message,code);};
const within=(base,file)=>{
  const rel=path.relative(base,file);
  return !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep);
};
const identity=stat=>`${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;

// Never create a configured path. Resolve every ancestor, including junctions.
function destination(dir,protectedDirs) {
  if (!dir || dir===path.parse(dir).root) return null;
  try {
    for (let p=dir;p!==path.dirname(p);p=path.dirname(p)) {
      if (!fs.lstatSync(p).isDirectory()) return null;
    }
    const real=fs.realpathSync.native(dir);
    // Windows TEMP may use a legitimate 8.3 alias. Compare objects, not spelling.
    const key=identity(fs.lstatSync(dir,{bigint:true}));
    if (key!==identity(fs.statSync(real,{bigint:true}))) return null;
    for (const base of protectedDirs) {
      const root=fs.realpathSync.native(base);
      if (within(root,real) || within(real,root)) return null;
    }
    return hash(real+'\0'+key);
  } catch { return null; }
}

function filename(doc,format) {
  const stem=path.parse(doc.name).name.replace(/[^\p{L}\p{N}_-]/gu,'_');
  const lineage=hash(`${doc.id}:${doc.hash}`).slice(0,12);
  return `export-${[...stem].slice(0,36).join('')}-${lineage}-v${doc.version}.${format}`;
}

export class ExportControl {
  constructor(canvas,studio,{directory,dataDir}={}) {
    this.canvas=canvas;
    this.studio=studio;
    this.db=canvas.db;
    this.root=canvas.root;
    this.directory=typeof directory==='string' && directory.trim()?path.resolve(directory):null;
    this.protectedDirs=[this.root];
    if (dataDir && dataDir!==':memory:') this.protectedDirs.push(dataDir);
    const {file}=this.db.prepare('PRAGMA database_list').get();
    if (file) this.protectedDirs.push(path.dirname(file));
    this.pending=new Map();
    this.instances=new WeakMap();
    this.db.exec(`CREATE TABLE IF NOT EXISTS export_permissions(
      root TEXT PRIMARY KEY, target TEXT, epoch INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS export_journal(
      seq INTEGER PRIMARY KEY, root TEXT NOT NULL, event TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS export_recent ON export_journal(root,seq);`);
  }

  close() {
    this.closed=true;
    this.pending.clear();
  }

  permission() {
    const target=destination(this.directory,this.protectedDirs);
    const row=this.db.prepare('SELECT * FROM export_permissions WHERE root=?').get(this.root);
    return {target,epoch:row?.epoch??0,granted:!!target && row?.target===target};
  }

  record(action,outcome,details={}) {
    const event={time:Date.now(),action,outcome,...details};
    this.db.prepare('INSERT INTO export_journal(root,event) VALUES(?,?)').run(this.root,JSON.stringify(event));
  }

  async state() {
    const {target,granted}=this.permission();
    const documents=[];
    for (const {id,name,hash} of this.canvas.docs.values()) {
      if (!/\.(md|markdown)$/i.test(name) || /^styles?\//i.test(name)) continue;
      let source;
      try { source=this.studio.authorized(id,hash); }
      catch { continue; } // The scanner may not yet have observed a deletion.
      documents.push({id,name,hash,version:this.studio.row(source).version});
    }
    const events=this.db.prepare('SELECT event FROM export_journal WHERE root=? ORDER BY seq DESC LIMIT 50')
      .all(this.root).map(row=>JSON.parse(row.event));
    return {directory:target?this.directory:null,granted,documents,events};
  }

  // An index entry is replaced on revoke/re-index, even if restored bytes match.
  // Keep only a weak identity and digest, never a draft or a model response.
  snapshot(id) {
    const source=this.studio.source(id);
    const row=this.studio.row(source);
    const refs=new Map([[id,source.hash]]);
    const assets=this.studio.document(source,row).sections.flatMap(s=>s.assets);
    for (const asset of assets) {
      check(asset.kind!=='missing','Attachment unavailable','STALE');
      refs.set(asset.id,asset.hash);
      for (const cue of asset.speech) if (cue.origin==='subtitle') refs.set(cue.id,cue.hash);
    }
    const stamps=[];
    for (const [key,digest] of refs) {
      const doc=this.studio.authorized(key,digest);
      check(!this.db.prepare('SELECT 1 FROM canvas_denied WHERE id=?').get(key),'Source revoked','STALE');
      if (!this.instances.has(doc)) this.instances.set(doc,randomUUID());
      stamps.push(this.instances.get(doc));
    }
    return {id,name:source.name,hash:source.hash,version:row.version,
      stamp:hash(JSON.stringify([stamps,assets,row.attachments,hash(row.markdown)]))};
  }

  preview({ids,formats}) {
    check(Array.isArray(ids) && ids.length>0 && ids.length<=20 && new Set(ids).size===ids.length &&
      ids.every(id=>typeof id==='string' && this.canvas.docs.has(id)),'Select 1–20 distinct drafts');
    check(Array.isArray(formats) && formats.length>0 && formats.length<=2 && new Set(formats).size===formats.length &&
      formats.every(f=>f==='md'||f==='docx'),'Select Markdown or Word');
    const {target,epoch}=this.permission();
    check(target,'Configure a dedicated export directory','DIRECTORY');
    const documents=ids.map(id=>this.snapshot(id));
    const files=documents.flatMap(doc=>formats.map(f=>filename(doc,f)));
    check(new Set(files).size===files.length,'Duplicate destination');
    const token=randomUUID(),expires=Date.now()+5*60000,batch=randomUUID();
    const details={batch,files,documents:documents.map(({stamp,...doc})=>doc),directory:this.directory};
    this.record('preview','ready',details);
    for (const [key,p] of this.pending) if (p.expires<=Date.now()) this.pending.delete(key);
    if (this.pending.size>=32) this.pending.delete(this.pending.keys().next().value);
    this.pending.set(token,{target,epoch,documents,formats:[...formats],files,expires,batch});
    return {token,expires,...details,files:[...files]};
  }

  validate(p) {
    const {target,epoch,granted}=this.permission();
    check(!this.closed && granted && target===p.target && epoch===p.epoch,'Export permission missing or changed','DENIED');
    check(p.expires>Date.now(),'Preview expired','EXPIRED');
    for (const doc of p.documents) {
      const now=this.snapshot(doc.id);
      check(now.stamp===doc.stamp && now.version===doc.version && now.hash===doc.hash,'Review changed drafts again','STALE');
    }
    for (const name of p.files) {
      check(!fs.lstatSync(path.join(this.directory,name),{throwIfNoEntry:false}),'Destination already exists','EXISTS');
    }
  }

  async write(p) {
    this.validate(p);
    this.record('approve','accepted',{batch:p.batch});
    const buffers=[];
    let size=0;
    for (const {id,version,hash} of p.documents) {
      for (const format of p.formats) {
        const bytes=await this.studio.export({id,version,hash,format});
        size+=bytes.length;
        check(size<=64*1024*1024,'Batch exceeds 64 MiB','LIMIT');
        buffers.push(bytes);
      }
    }
    // No await from final authorization to publication. Take the SQLite writer
    // lock first so a concurrent workspace revoke cannot interleave with commit.
    const staged=[],published=[];
    const cleanup=entries=>{
      for (const {file,key} of entries) {
        try {
          if (destination(this.directory,this.protectedDirs)===p.target &&
            identity(fs.lstatSync(file,{bigint:true}))===key) fs.unlinkSync(file);
        } catch { /* Do not remove replacements or follow redirected paths. */ }
      }
    };
    try {
      tx(this.db,()=>{
        this.record('write','written',{batch:p.batch,files:p.files,bytes:size});
        this.validate(p);
        for (const bytes of buffers) {
          check(destination(this.directory,this.protectedDirs)===p.target,'Destination changed','DIRECTORY');
          const file=path.join(this.directory,`.autos-${randomUUID()}.tmp`);
          const fd=fs.openSync(file,'wx',0o600);
          try {
            staged.push({file,key:identity(fs.fstatSync(fd,{bigint:true}))});
            fs.writeFileSync(fd,bytes);
            fs.fsyncSync(fd);
          } finally { fs.closeSync(fd); }
        }
        this.validate(p);
        for (const [i,{file,key}] of staged.entries()) {
          check(destination(this.directory,this.protectedDirs)===p.target &&
            identity(fs.lstatSync(file,{bigint:true}))===key,'Staging changed','DIRECTORY');
          const final=path.join(this.directory,p.files[i]);
          fs.linkSync(file,final); // atomic create-if-absent, unlike rename on POSIX
          published.push({file:final,key});
        }
      });
    } catch (error) {
      cleanup(published);
      throw error;
    } finally { cleanup(staged); }
    return {batch:p.batch,files:p.files,directory:this.directory,bytes:size};
  }

  async command(body) {
    check(!this.closed,'Export control closed','DENIED');
    const action=typeof body?.action==='string' && Object.hasOwn(fields,body.action)?body.action:'invalid';
    const review=action==='approve'||action==='reject';
    const p=review?this.pending.get(body.token):null;
    if (review) this.pending.delete(body.token);
    try {
      check(action!=='invalid' && Object.keys(body).every(k=>k==='action'||fields[action].includes(k)),
        'Invalid export command');
      if (action==='audit') {
        this.record('audit','exported');
        return this.db.prepare('SELECT event FROM export_journal WHERE root=? ORDER BY seq')
          .all(this.root).map(r=>r.event+'\n').join('');
      }
      if (action==='preview') return this.preview(body);
      if (review) {
        check(p && p.expires>Date.now(),'Preview expired or already used','EXPIRED');
        if (action==='approve') return await this.write(p);
        this.record(action,'rejected',{batch:p.batch});
        return {rejected:true};
      }
      const grant=action==='grant';
      const target=grant?this.permission().target:null;
      check(!grant || target,'Configure a dedicated export directory','DIRECTORY');
      tx(this.db,()=>{
        this.db.prepare(`INSERT INTO export_permissions(root,target,epoch) VALUES(?,?,?)
          ON CONFLICT(root) DO UPDATE SET target=excluded.target,
          epoch=epoch+CASE WHEN excluded.target IS NULL OR
          (target IS NOT NULL AND target<>excluded.target) THEN 1 ELSE 0 END`).run(this.root,target,grant?0:1);
        this.record(action,grant?'granted':'revoked',{directory:this.directory});
      });
      if (!grant) this.pending.clear();
      return {granted:grant};
    } catch (error) {
      const failure=error instanceof WorkspaceError?error:new WorkspaceError('Export unavailable; review again','EXPORT');
      if (!this.closed) this.record(action,'denied',{batch:p?.batch,code:failure.code});
      throw failure;
    }
  }
}
