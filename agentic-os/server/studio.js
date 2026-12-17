import {createHash,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {parseDraft,profileStyle,writingPrompt} from './writing.js';
import {LocalWriter} from './writer.js';
import {WorkspaceError} from './workspace.js';

const check=(condition,message)=>{if (!condition) throw new WorkspaceError(message);};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const stylePath=/^styles?\/([^/]+)\/.+\.(?:md|markdown|txt)$/i;
const markdown=name=>/\.(?:md|markdown)$/i.test(name) && !/^styles?\//i.test(name);
const marker=/(?:\[\s*(?:continue|todo)\s*\]|(?:TODO|WIP|待续|未完待续|待补充)[:：]?)[ \t]*$/i;
const signature=sections=>sections.map(s=>s.id).join('/');
const identity=doc=>`${doc.id}:${doc.hash}`;
const isSource=(doc,canvas)=>doc && canvas.catalog.get(doc.id)?.allowed;

function removeEcho(candidate,left,right) {
  // Trim only sufficiently long verbatim overlaps at the two boundaries.
  for (let n=Math.min(candidate.length,left.length);n>=10;n--) {
    if (left.trimEnd().endsWith(candidate.slice(0,n))) {
      candidate=candidate.slice(n).trimStart();
      break;
    }
  }
  for (let n=Math.min(candidate.length,right.length);n>=10;n--) {
    if (right.startsWith(candidate.slice(-n))) return candidate.slice(0,-n).trimEnd();
  }
  return candidate;
}

export class Studio {
  constructor(canvas,writer=new LocalWriter()) {
    this.canvas=canvas;
    this.writer=writer;
    this.db=canvas.db;
    this.pending=new Map();
    this.jobs=new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS studio_history (
      source TEXT, version INTEGER, parent INTEGER, markdown TEXT NOT NULL,
      attachments TEXT NOT NULL, action TEXT, time INTEGER, PRIMARY KEY(source,version));
      CREATE TABLE IF NOT EXISTS studio_current(root TEXT PRIMARY KEY, id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS studio_roots(root TEXT, id TEXT, PRIMARY KEY(root,id));
      CREATE TABLE IF NOT EXISTS studio_focus(source TEXT PRIMARY KEY, section TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS studio_style(source TEXT PRIMARY KEY, sample TEXT NOT NULL);`);
    this.db.exec('INSERT OR IGNORE INTO studio_roots SELECT root,id FROM canvas_docs');
    this.writerSources=new Set();
    canvas.onInvalidate=id=>{
      for (const [token,review] of this.pending) {
        if (review.dependencies.has(id)) this.pending.delete(token);
      }
      if (this.writerSources.has(id)) {
        for (const job of this.jobs.values()) job.abort();
        this.writerSources.clear();
        void this.writer.clear?.();
      }
    };
  }

  interrupt() {
    for (const job of this.jobs.values()) job.abort();
    this.pending.clear();
    this.writerSources.clear();
    return this.writer.clear?.();
  }

  close() {
    this.interrupt();
    this.writer.close?.();
  }

  authorized(id,expected) {
    const doc=this.canvas.docs.get(id);
    check(isSource(doc,this.canvas),'Source is no longer authorized');
    check((!expected || expected===doc.hash) && this.canvas.inspect(doc.name).stamp===doc.stamp,
      'Source changed. Refresh Studio.');
    return doc;
  }

  source(id) {
    const doc=this.authorized(id);
    check(markdown(doc.name),'Draft not found');
    const bytes=fs.readFileSync(this.canvas.content.resolveSafe(doc.name));
    check(digest(bytes)===doc.hash,'Source changed. Refresh Studio.');
    return {...doc,original:bytes.toString('utf8')};
  }

  styles() {
    const groups=new Map();
    for (const doc of this.canvas.docs.values()) {
      const name=doc.name.match(stylePath)?.[1];
      if (!name || !isSource(doc,this.canvas)) continue;
      if (!groups.has(name)) groups.set(name,[]);
      groups.get(name).push(doc);
    }
    return [...groups].map(([name,docs])=>{
      docs.sort((a,b)=>a.name.localeCompare(b.name));
      const profile=profileStyle(docs.map(d=>d.text));
      return {name,profile,docs,id:digest(JSON.stringify(docs.map(identity)))};
    }).filter(s=>s.profile.samples);
  }

  assets() {
    const assets=this.canvas.clips().map(a=>({...a}));
    for (const doc of this.canvas.docs.values()) {
      if (doc.media?.kind!=='image' || !isSource(doc,this.canvas) || assets.some(a=>a.id===doc.id)) continue;
      assets.push({key:digest(identity(doc)),source:doc.name,id:doc.id,hash:doc.hash,kind:'image',
        label:path.parse(doc.name).name,speech:[]});
    }
    return assets.map(asset=>({...asset,url:asset.kind!=='audio'?
      '/api/canvas/media?'+new URLSearchParams({id:asset.id,hash:asset.hash}):null}));
  }

  row(source,version) {
    const row=this.db.prepare(`SELECT * FROM studio_history WHERE source=? AND version<=?
      ORDER BY version DESC LIMIT 1`).get(identity(source),version??Number.MAX_SAFE_INTEGER);
    return row?{...row,attachments:JSON.parse(row.attachments)}:
      {version:1,parent:null,markdown:source.original,attachments:{}};
  }

  document(source,row=this.row(source)) {
    const parsed=parseDraft(row.markdown);
    const assets=new Map(this.assets().map(a=>[a.key,a]));
    const sections=parsed.sections.map(s=>({...s,assets:(row.attachments[s.id]||[]).map(key=>
      assets.get(key) || {key,source:'Unavailable',label:'Source changed or revoked',kind:'missing'})}));
    const history=this.db.prepare(`SELECT version,action,time FROM studio_history WHERE source=?
      ORDER BY version DESC LIMIT 30`).all(identity(source));
    const focus=this.db.prepare('SELECT section FROM studio_focus WHERE source=?').get(identity(source))?.section;
    const style=this.db.prepare('SELECT sample FROM studio_style WHERE source=?').get(identity(source))?.sample;
    return {id:source.id,name:source.name,title:parsed.title || path.parse(source.name).name,
      hash:source.hash,version:row.version,canUndo:row.parent!==null,sections,history,focus,style};
  }

  library() {
    const drafts=[];
    for (const d of this.canvas.docs.values()) {
      if (!isSource(d,this.canvas) || !markdown(d.name)) continue;
      const {title,reasons}=parseDraft(this.row(d).markdown ?? d.text);
      drafts.push({id:d.id,name:d.name,title,reasons});
    }
    drafts.sort((a,b)=>b.reasons.length-a.reasons.length || a.name.localeCompare(b.name));
    const active=this.db.prepare('SELECT id FROM studio_current WHERE root=?').get(this.canvas.root);
    const current=drafts.some(d=>d.id===active?.id)?this.document(this.source(active.id)):null;
    return {drafts,current,assets:this.assets(),styles:this.styles().map(({docs,...info})=>info),
      ready:!!this.canvas.version && !this.canvas.scanning,model:this.writer.name};
  }

  target(body) {
    const source=this.source(body.id);
    check(!body.hash || body.hash===source.hash,'Source changed. Refresh Studio.');
    const row=this.row(source);
    check(row.version===body.version,'Version conflict');
    const parsed=parseDraft(row.markdown);
    const section=parsed.sections.find(s=>s.id===body.section);
    if (body.action!=='undo') check(section,'Section not found');
    return {source,row,parsed,section};
  }

  style(id) {
    if (!id) return null;
    const group=this.styles().find(g=>g.id===id);
    check(group,'Writing sample changed or revoked');
    for (const doc of group.docs) this.authorized(doc.id,doc.hash);
    return group;
  }

  material(row,section) {
    const keys=row.attachments[section.id] || [];
    if (!keys.length) return null;
    const assets=new Map(this.assets().map(asset=>[asset.key,asset]));
    const evidence=keys.map(key=>{
      const asset=assets.get(key);
      check(asset,'Remove stale media before writing');
      this.canvas.mediaFile(asset);
      for (const cue of asset.speech.filter(c=>c.origin==='subtitle')) this.authorized(cue.id,cue.hash);
      return {key,source:asset.source,range:[asset.start,asset.end],label:asset.label,
        refs:[asset.id,...asset.speech.filter(c=>c.origin==='subtitle').map(c=>c.id)],
        cues:asset.speech.map(c=>`${c.origin}: ${c.text}`)};
    });
    return {refs:evidence.flatMap(e=>e.refs),stamp:digest(JSON.stringify(evidence)),excerpt:evidence.map(item=>
      [item.label,...item.cues].join(' · ')).join('\n')};
  }

  async propose(body) {
    const {source,row,section,parsed}=this.target(body);
    const {requestId,mode,start,end,instruction,style}=body;
    check(this.writer.name,'Install the local writer first · 请先安装本地写作模型');
    check(!this.jobs.size,'Another proposal is running');
    check(typeof requestId==='string' && requestId.length<=80 && requestId.length>0 &&
      typeof instruction==='string' && instruction.length<=800 &&
      ['continue','rewrite'].includes(mode) && Number.isInteger(start) && Number.isInteger(end),'Invalid request');
    const before=section.text;
    check(start>=0 && end>=start && end<=before.length && (mode!=='rewrite' || end>start) &&
      [start,end].every(i=>!i || !(before.codePointAt(i-1)>0xffff) && before.slice(i-1,i+1)!=='\r\n'),
      'Invalid section range');
    const group=this.style(style);
    const material=this.material(row,section);
    const dependencies=new Set([source.id,...(group?.docs || []).map(d=>d.id),...(material?.refs || [])]);
    const nl=row.markdown.includes('\r\n')?'\r\n':'\n';
    const continuation=mode==='continue';
    const prefix=before.slice(0,continuation?end:start);
    const left=continuation?prefix.replace(marker,''):prefix;
    const right=before.slice(end);
    const position=parsed.sections.indexOf(section);
    const context=position?parsed.sections[position-1].text.slice(-250):'';
    const prompt=writingPrompt({title:parsed.title,section:{...section,text:left+before.slice(continuation?end:start)},
      start:continuation?left.length:start,end:continuation?left.length:end,mode,instruction,
      profile:group?.profile,sample:group?.docs[0].text,context,material:material?.excerpt});
    const controller=new AbortController();
    // A new review of this target retires its previous approval, even in another tab.
    for (const [token,p] of this.pending) {
      if (p.expires<=Date.now() || (p.id===body.id && p.section===section.id)) this.pending.delete(token);
    }
    this.writerSources=dependencies;
    this.jobs.set(requestId,controller);
    const at=Date.now();
    try {
      const generated=await this.writer.generate(prompt,controller.signal);
      check(!controller.signal.aborted,'Stopped');
      check(typeof generated==='string' && generated.trim() && generated.length<9000,'Empty proposal');
      const fresh=this.target(body);
      check(fresh.source.hash===source.hash,'Source changed');
      this.style(style);
      check(this.material(row,section)?.stamp===material?.stamp,'Remove stale media before writing');
      const addition=removeEcho(generated.trim().replace(/\r\n?|\n/g,nl),left,right);
      check(addition.trim(),'No change proposed. Try a more specific instruction.');
      const separator=continuation && left && !/\s$/.test(left)?(end===before.length?nl+nl:' '):'';
      const after=left+separator+addition+right;
      check(after!==before,'No change proposed. Try a more specific instruction.');
      const token=randomUUID();
      if (this.pending.size>=20) this.pending.delete(this.pending.keys().next().value);
      this.pending.set(token,{id:body.id,hash:source.hash,section:section.id,version:row.version,
        style,requestId,left,right,dependencies:new Set(dependencies),material:material?.stamp,expires:Date.now()+15*60_000});
      return {before,after,token,engine:this.writer.name,elapsed:Date.now()-at};
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      throw new WorkspaceError(controller.signal.aborted?'Stopped':'Local writer unavailable. Check the model and memory.');
    } finally { this.jobs.delete(requestId); }
  }

  async command(body) {
    const {action,id,token}=body;
    if (action==='cancel') {
      this.jobs.get(body.requestId)?.abort();
      for (const [key,p] of this.pending) if (p.requestId===body.requestId) this.pending.delete(key);
      return {};
    }
    if (action==='discard') { this.pending.delete(token); return {}; }
    if (action==='propose') return this.propose(body);
    if (action==='open') {
      const doc=this.document(this.source(id));
      this.db.prepare('INSERT OR REPLACE INTO studio_current VALUES(?,?)').run(this.canvas.root,id);
      return doc;
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const {source,row,section,parsed}=this.target(body);
      let {markdown:content,attachments}=row;
      let parent=row.version;
      if (action==='undo') {
        check(row.parent!==null,'Nothing to undo');
        const old=this.row(source,row.parent);
        content=old.markdown;
        attachments=old.attachments;
        parent=old.parent;
      } else if (action==='edit' || action==='apply') {
        const text=body.text;
        check(typeof text==='string' && !text.includes('\0'),'Invalid text');
        if (action==='apply') {
          const p=this.pending.get(token);
          check(p && p.expires>Date.now() && p.id===id && p.hash===source.hash &&
            p.version===row.version && p.section===section.id,'Proposal expired or superseded');
          this.style(p.style);
          check(this.material(row,section)?.stamp===p.material,'Remove stale media before writing');
          this.db.prepare('INSERT OR REPLACE INTO studio_style VALUES(?,?)').run(identity(source),p.style||'');
          check(text.startsWith(p.left) && text.endsWith(p.right) &&
            text.length>=p.left.length+p.right.length,'Keep edits inside the selection');
        }
        const newline=content.includes('\r\n')?'\r\n':'\n';
        const prefix=content.slice(0,section.start);
        const suffix=content.slice(section.end);
        content=prefix+(prefix && !prefix.endsWith('\n') && !section.text?newline:'')+
          text+(!section.text && suffix && text?newline:'')+suffix;
        check(Buffer.byteLength(content)<=1048576 && signature(parseDraft(content).sections)===signature(parsed.sections),
          'Keep the outline intact. Edit section content only.');
      } else {
        const keys=attachments[section.id]??=[];
        const index=keys.indexOf(body.key);
        if (action==='attach') {
          const asset=this.assets().find(a=>a.key===body.key);
          check(asset && index<0 && Object.values(attachments).flat().length<12,'Invalid media or attachment limit reached');
          this.canvas.mediaFile(asset);
          keys.push(asset.key);
        } else {
          check(index>=0,'Attachment not found');
          if (action==='detach') keys.splice(index,1);
          else {
            const to=index+(action==='up'?-1:1);
            check(['up','down'].includes(action) && to>=0 && to<keys.length,'Cannot move attachment');
            [keys[to],keys[index]]=[keys[index],keys[to]];
          }
        }
      }
      this.db.prepare('INSERT INTO studio_history VALUES(?,?,?,?,?,?,?)')
        .run(identity(source),row.version+1,parent,content,JSON.stringify(attachments),action,Date.now());
      if (section) this.db.prepare('INSERT OR REPLACE INTO studio_focus VALUES(?,?)')
        .run(identity(source),section.id);
      this.db.prepare('INSERT OR REPLACE INTO studio_current VALUES(?,?)').run(this.canvas.root,id);
      this.db.prepare('INSERT OR IGNORE INTO studio_roots VALUES(?,?)').run(this.canvas.root,id);
      const doc=this.document(source);
      this.db.exec('COMMIT');
      if (action==='apply') this.pending.delete(token);
      return doc;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async export({id,version,format,hash}) {
    check(['docx','md'].includes(format),'Unsupported format');
    const read=()=>{
      const source=this.source(id);
      check(!hash || hash===source.hash,'Source changed. Refresh Studio.');
      const row=this.row(source);
      check(row.version===version,'Version conflict');
      return {...this.document(source,row),markdown:row.markdown};
    };
    const doc=read();
    const validate=async asset=>{
      check(asset.kind!=='missing','Remove stale media before export');
      const {file}=this.canvas.mediaFile(asset);
      check(await this.canvas.digest(asset.source)===asset.hash,'Media changed');
      for (const c of asset.speech.filter(c=>c.origin==='subtitle')) this.authorized(c.id,c.hash);
      return file;
    };
    for (const asset of doc.sections.flatMap(s=>s.assets)) {
      const file=await validate(asset);
      if (format==='docx' && asset.kind!=='audio')
        asset.poster=await this.canvas.media.poster(file,asset);
    }
    const {manuscript}=await import('./manuscript.js');
    const bytes=await manuscript(doc,format);
    const current=read();
    check(current.hash===doc.hash,'Source changed');
    for (const asset of current.sections.flatMap(s=>s.assets)) await validate(asset);
    return bytes;
  }
}
