import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {RuntimeContent} from './runtime-content.js';
import {WorkspaceError} from './workspace.js';
import {interpret, terms, planFor, assemble, layout} from './surface-plan.js';
import {kindOf,mime,mediaIntent,matchMedia,mediaTimeline,cuesFor} from './media.js';
import {WorkspaceMemory} from './memory.js';
import {WebSources} from './web-sources.js';
import {installGoals,pruneGoals} from './goals.js';
import {installActivity} from './activity.js';
import {installExtensions} from './extensions.js';

const formats = {md:'Markdown',markdown:'Markdown',txt:'文本',csv:'数据表',tsv:'数据表',
  jsonl:'知识库导出',html:'网页快照',vtt:'字幕',srt:'字幕',pdf:'PDF',docx:'Word',xlsx:'Excel'};
const rich = new Set(['pdf','xlsx','docx']);
const hash = value=>createHash('sha256').update(value).digest('hex');
const check = (ok,msg)=>{if (!ok) throw new WorkspaceError(msg);};
const stamp = stat=>`${stat.ino}/${stat.size}/${stat.mtimeNs}/${stat.ctimeNs}`;
const normalized = bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n');
// The tour hosts multiple workspaces in one process. Only one background decoder
// batch should load weights at a time; foreground queries keep their own lane.
let idleMedia=Promise.resolve();

export class Canvas {
  constructor(kernel,{bridge=new RuntimeContent(),clock=()=>new Date(),media=null,webUrls=[],webFetch}={}) {
    this.kernel = kernel;
    this.content = kernel.content;
    this.db = kernel.db;
    this.clock = clock;
    this.bridge = bridge;
    this.media = media;
    this.root = fs.realpathSync(this.content.workspaceDir);
    this.memory = new WorkspaceMemory(this.db,this.root);
    this.web = new WebSources({db:this.db,root:this.root,urls:webUrls,fetch:webFetch});
    this.restoring=true;
    this.docs = new Map();
    this.catalog = new Map();
    this.changed = 0;
    this.failed = new Map();
    this.queue = Promise.resolve();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS canvas_docs (
        id TEXT PRIMARY KEY, root TEXT NOT NULL, digest TEXT, model TEXT, body TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS canvas_terms USING fts5(id UNINDEXED, text, tokenize='trigram');
      CREATE TABLE IF NOT EXISTS canvas_denied(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS canvas_identity(root TEXT, physical TEXT, id TEXT UNIQUE, PRIMARY KEY(root,physical));
      CREATE TABLE IF NOT EXISTS canvas_exclusions(root TEXT, pathHash TEXT, PRIMARY KEY(root,pathHash));
      CREATE TABLE IF NOT EXISTS canvas_views(root TEXT PRIMARY KEY, plan TEXT);
      CREATE TABLE IF NOT EXISTS canvas_folders(id TEXT PRIMARY KEY, root TEXT, plan TEXT);
      CREATE TABLE IF NOT EXISTS canvas_clips(key TEXT PRIMARY KEY,root TEXT,id TEXT,ref TEXT);
      CREATE TABLE IF NOT EXISTS autos_history(
        id TEXT PRIMARY KEY, root TEXT NOT NULL, created INTEGER NOT NULL,
        parent TEXT, evidence TEXT NOT NULL, board TEXT, decision TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS history_by_root ON autos_history(root,created);
      CREATE TABLE IF NOT EXISTS autos_history_sources(
        checkpoint TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY(checkpoint,source));
      CREATE INDEX IF NOT EXISTS history_by_source ON autos_history_sources(source);
      CREATE TRIGGER IF NOT EXISTS history_cleanup AFTER DELETE ON autos_history
        BEGIN DELETE FROM autos_history_sources WHERE checkpoint=OLD.id; END;
      CREATE TRIGGER IF NOT EXISTS history_withdraw AFTER INSERT ON canvas_denied
        BEGIN DELETE FROM autos_history WHERE id IN
          (SELECT checkpoint FROM autos_history_sources WHERE source=NEW.id); END;
    `);
    installGoals(this.db);
    installActivity(this.db);
    installExtensions(this.db);
    this.plan = JSON.parse(this.db.prepare('SELECT plan FROM canvas_views WHERE root=?').get(this.root)?.plan || 'null');
    this.surface = null;
    this.engine = '本地规则';
  }

  start() {
    const tick = ()=>{
      if (this.busy || this.closed) return;
      this.busy = true;
      const run=()=>this.closed?undefined:this.scan();
      const batch=this.media?idleMedia.then(run):run();
      const completed=batch.catch(err=>console.error('画布同步失败',err.code || err.name))
        .finally(()=>{this.busy=false;});
      if (this.media) idleMedia=completed;
    };
    tick();
    this.timer = setInterval(tick,1200);
    this.timer.unref();
  }

  close() {
    this.turn?.abort();
    clearInterval(this.timer);
    this.closed = true;
    this.compute?.close();
    this.bridge.close();
    this.web.close();
    this.media?.close();
  }

  serial(fn) {
    const operation = this.queue.then(fn);
    this.queue = operation.catch(()=>{ /* rejection is reported by the caller; do not poison the queue */ });
    return operation;
  }

  // Root grant is explicit at launch. Individual exclusions never fall through to legacy retrieval.
  inspect(name) {
    const file = this.content.resolveSafe(name);
    const stat = fs.lstatSync(file,{bigint:true});
    const ext = path.extname(name).slice(1).toLowerCase();
    const mediaKind=this.media && kindOf(ext);
    check((Object.hasOwn(formats,ext)||mediaKind) && stat.isFile() && !this.content.isSensitive(name) &&
      fs.realpathSync(file)===path.join(this.root,name) &&
      stat.size<=BigInt(mediaKind?268435456:rich.has(ext)?8388608:1048576),'文件不可读或未授权');
    const pathHash=hash(this.root+'\0'+name);
    const physical=stat.ino && stat.birthtimeNs>0n ? hash(`${this.root}:${stat.dev}:${stat.ino}:${stat.birthtimeNs}`) : pathHash;
    let id=this.db.prepare('SELECT id FROM canvas_identity WHERE root=? AND physical=?').get(this.root,physical)?.id;
    if (!id) {
      // Preserve pre-migration references on first observation. Never reuse a displaced ID.
      id=this.db.prepare('SELECT 1 FROM canvas_identity WHERE id=?').get(pathHash)?physical:pathHash;
      this.db.prepare('INSERT INTO canvas_identity VALUES(?,?,?)').run(this.root,physical,id);
    }
    return {id,pathHash,name,ext,stamp:stamp(stat),mediaKind,
      kind:mediaKind?{image:'图像',video:'视频',audio:'音频'}[mediaKind]:formats[ext]};
  }

  discover() {
    const found = new Map();
    const directories=new Set();
    const denied = new Set(this.db.prepare('SELECT id FROM canvas_denied').all().map(x=>x.id));
    const blocked = new Set(this.db.prepare('SELECT pathHash FROM canvas_exclusions WHERE root=?').all(this.root).map(x=>x.pathHash));
    const pending=[this.content.workspaceDir];
    while (pending.length) {
      const folder=pending.pop();
      let children;
      try { children=fs.readdirSync(folder,{withFileTypes:true}); }
      catch { continue; } // A directory that lost access must not retain its old references.
      directories.add(this.content.toRel(folder)||'.');
      for (const child of children) {
        if (child.name.startsWith('.') || child.isSymbolicLink()) continue;
        const abs=path.join(folder,child.name);
        const name=this.content.toRel(abs);
        if (this.content.isSensitive(name)) continue;
        if (child.isDirectory()) {
          if (!['node_modules','build','dist','target','__pycache__'].includes(child.name))
            pending.push(abs);
          continue;
        }
        const ext=path.extname(name).slice(1).toLowerCase();
        if (!child.isFile() || (!Object.hasOwn(formats,ext) && !(this.media && kindOf(ext)))) continue;
        try {
          const item = this.inspect(name);
          const allowed=!denied.has(item.id) && !blocked.has(item.pathHash) &&
            found.get(item.id)?.allowed!==false;
          found.set(item.id,{...item,allowed});
        } catch { /* Unsupported, private, removed or outside the root. */ }
      }
    }
    this.directories=directories;
    return found;
  }

  purge(id) {
    this.docs.delete(id);
    this.failed.delete(id);
    const removed=this.db.prepare('DELETE FROM canvas_docs WHERE id=?').run(id);
    if (removed.changes) {
      this.memory.content.invalidations++;
      this.onInvalidate?.(id);
    }
    this.db.prepare('DELETE FROM canvas_terms WHERE id=?').run(id);
    this.db.prepare("DELETE FROM canvas_clips WHERE id=? OR json_extract(ref,'$.subtitle')=?").run(id,id);
  }

  modelFor(item) {
    if (item.mediaKind || (this.media && ['srt','vtt'].includes(item.ext))) return 'a05:'+this.media.version;
    return `a04-1:${this.content.embeddingModelId}:${this.bridge.available}`;
  }

  async digest(name) {
    const digest=createHash('sha256');
    for await (const bytes of fs.createReadStream(this.content.resolveSafe(name))) digest.update(bytes);
    return digest.digest('hex');
  }

  async index(item,model,background=false) {
    const {name,id,ext} = item;
    const data = item.mediaKind ? null : await fs.promises.readFile(this.content.resolveSafe(name));
    check(item.allowed && this.inspect(name).stamp===item.stamp,'文件发生变化');
    const digest = data ? hash(data) : await this.digest(name);
    const saved = this.db.prepare('SELECT body FROM canvas_docs WHERE id=? AND digest=? AND model=?')
      .get(id,digest,model);
    const cached=saved && JSON.parse(saved.body);
    const reuse=!!cached && !cached.media?.warnings?.length &&
      path.extname(cached.name).toLowerCase()===path.extname(name).toLowerCase();
    const renamed=reuse && cached.name!==name;
    if (reuse) this.memory.content.hits++;
    else this.memory.content.misses++;
    let doc;
    if (reuse) {
      doc = cached;
      if (renamed) {
        doc.name=name;
        if (!doc.media) doc.facts=interpret(ext==='html'?doc.text.replace(/<[^>]*>/g,' '):doc.text,name);
      }
    } else if (item.mediaKind) {
      if (background && this.compute && !this.compute.canStart()) return false;
      check(item.allowed && this.inspect(name).stamp===item.stamp,'文件发生变化');
      let media;
      const run=()=>this.media.index(this.content.resolveSafe(name),item.mediaKind,background);
      try { media=background&&this.compute?await this.compute.background('index',run):await run(); }
      catch (error) {
        if (error.code==='MEDIA_YIELD') return false;
        media={kind:item.mediaKind,duration:0,scenes:[],speech:[],warnings:['仅文件名 · 请核对本地模型与媒体格式']};
      }
      doc={name,id,hash:digest,media,facts:[],text:'',summary:''};
    } else {
      let text;
      if (rich.has(ext)) {
        this.parsing=(this.parsing || 0)+1;
        try { text=await this.bridge.parse(path.basename(name),data); }
        finally { this.parsing--; }
      } else text=normalized(data);
      check(text && !text.includes('\0') && text.length<=2_000_000,'缺少可索引文本');
      const readable = ext==='html' ? text.replace(/<[^>]*>/g,' ').replace(/[ \t]+/g,' ') : text;
      const summary = this.content.offlineSummary({kind:ext,name},readable);
      const facts = interpret(readable,name);
      const context = `${name}\n${summary}\n${readable.slice(0,4000)}`;
      check(item.allowed && this.catalog.get(id)===item,'来源授权已变化');
      const vector = this.content.remoteEmbeddingMode ? await this.kernel.llm.embed(context) : null;
      doc = {name,id,hash:digest,text,summary,facts,vector:vector || this.content.offlineEmbed(context),embedded:!!vector};
      if (this.media && ['srt','vtt'].includes(ext)) doc.subtitles=await this.media.subtitles(text);
    }
    check(!this.closed && item.allowed && this.catalog.get(id)===item &&
      this.inspect(name).stamp===item.stamp,'文件发生变化');
    if (!reuse || renamed) {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        if (!reuse) this.purge(id);
        else this.db.prepare('DELETE FROM canvas_terms WHERE id=?').run(id);
        this.db.prepare('INSERT OR REPLACE INTO canvas_docs VALUES(?,?,?,?,?)').run(id,this.root,digest,model,JSON.stringify(doc));
        this.db.prepare('UPDATE autos_extensions SET binding=NULL,pinned=0,digest=NULL WHERE root=? AND source=? AND digest<>?')
          .run(this.root,id,digest);
        if (!doc.media) this.db.prepare('INSERT INTO canvas_terms VALUES(?,?)').run(id,`${name}\n${doc.summary}\n${doc.text}`);
        this.db.exec('COMMIT');
      } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    }
    this.docs.set(id,{...doc,stamp:item.stamp,model});
    return !reuse;
  }

  // Parsing/embedding never owns the foreground command queue. Publish only complete snapshots.
  scan() {
    this.scanning ??= this.sync().then(async()=>{
      if (!this.closed) this.goals?.tick();
      if (!this.closed) await this.activity?.tick();
    }).finally(()=>{this.scanning=null;});
    return this.scanning;
  }

  async sync() {
    const found = this.discover();
    pruneGoals(this.db,this.root,found);
    for (const {source} of this.db.prepare('SELECT DISTINCT source FROM autos_extensions WHERE root=? AND source IS NOT NULL').all(this.root)) {
      if (!found.get(source)?.allowed) this.db.prepare(
        'UPDATE autos_extensions SET source=NULL,digest=NULL,binding=NULL,pinned=0 WHERE root=? AND source=?'
      ).run(this.root,source);
    }
    // Content refresh also calls purge(); only actual loss of the source invalidates history.
    const dependencies=this.db.prepare(`SELECT DISTINCT source FROM autos_history_sources s
      JOIN autos_history h ON h.id=s.checkpoint WHERE h.root=?`).all(this.root);
    for (const {source} of dependencies) {
      if (!this.media && this.db.prepare("SELECT 1 FROM canvas_docs WHERE id=? AND model LIKE 'a05:%'").get(source)) continue;
      if (!found.get(source)?.allowed) this.db.prepare(`DELETE FROM autos_history WHERE root=? AND id IN
        (SELECT checkpoint FROM autos_history_sources WHERE source=?)`).run(this.root,source);
    }
    const day = this.clock().toISOString().slice(0,10);
    let dirty = !this.version || this.day!==day;
    this.day=day;
    let changed = 0;
    for (const {id,model} of this.db.prepare('SELECT id,model FROM canvas_docs WHERE root=?').all(this.root)) {
      // Not mounting the media provider is not the same thing as deleting an asset.
      if (!this.media && model.startsWith('a05:') && !found.has(id)) continue;
      if (!found.get(id)?.allowed) { this.purge(id); changed++; dirty=true; }
    }
    for (const id of this.catalog.keys()) if (!found.has(id)) dirty=true;
    this.catalog = found;
    const cost=item=>item.mediaKind?(item.mediaKind==='image'?2:3):Number(rich.has(item.ext));
    const ordered = [...found.values()].sort((a,b)=>cost(a)-cost(b));
    let batch=0;
    for (const item of ordered) {
      if (this.closed) return;
      if (!item.allowed) continue;
      const model=this.modelFor(item);
      const failure = this.failed.get(item.id);
      if (failure?.stamp===item.stamp && failure.model===model && failure.retry>Date.now()) {
        item.kind += ' · 解析不可用';
        continue;
      }
      const old = this.docs.get(item.id);
      if (old?.stamp===item.stamp && old.model===model && old.name===item.name) continue;
      if (item.mediaKind && this.compute && !this.compute.canStart()) {
        if (old) {this.docs.delete(item.id);dirty=true;}
        continue;
      }
      if (old) {
        this.docs.delete(item.id);
      }
      dirty = true;
      if (++batch%16===0 || item.mediaKind || (rich.has(item.ext) && this.docs.size && !this.version)) {
        this.changed=changed;
        await this.serial(()=>this.compose());
        await new Promise(resolve=>setImmediate(resolve));
      }
      try {
        if (await this.index(item,model,true)) changed++;
        this.failed.delete(item.id);
      } catch {
        if (this.closed) return;
        if (!item.allowed || this.catalog.get(item.id)!==item) continue;
        this.purge(item.id);
        this.failed.set(item.id,{stamp:item.stamp,model,retry:Date.now()+60_000});
        item.kind += ' · 解析不可用';
      }
    }
    this.media?.endBatch?.();
    if (dirty && !this.closed) {
      this.changed = changed;
      await this.serial(async()=>{
        const plan=this.plan;
        if (this.restoring && plan && !plan.anchor && !plan.month) {
          const key=this.memory.key(plan,this.kernel.llm);
          const cached=this.memory.find(key);
          if (cached) {
            const started=performance.now();
            await this.compose({...plan,order:cached.order,layoutSource:cached.source});
            this.memory.commit({key,...cached,hit:true,started,layoutCalls:0});
            return;
          }
        }
        await this.compose();
      });
    }
    this.restoring=false;
  }

  async compose(plan=this.plan, signal) {
    signal?.throwIfAborted();
    const counts=new Map();
    const allDocs=[...this.docs.values(),...this.web.docs()];
    for (const doc of allDocs) {
      for (const project of new Set(doc.facts.map(f=>f.project).filter(Boolean)))
        counts.set(project,(counts.get(project)||0)+1);
    }
    this.projects=[...counts].sort((a,b)=>b[1]-a[1]).map(([name])=>name).slice(0,12);
    let surface=null,engine=this.engine;
    if (plan) {
      const docs = allDocs.filter(d=>!d.media);
      const query = plan.query || plan.intent;
      const words = terms(query);
      const clause = [...new Set([...words,...terms(plan.intent)])].filter(w=>w.length>=3).map(w=>`"${w}"`).join(' OR ');
      const hits = new Map();
      if (clause) {
        const rows = this.db.prepare('SELECT id FROM canvas_terms WHERE canvas_terms MATCH ? ORDER BY rank LIMIT 100').all(clause);
        rows.forEach(({id},i)=>hits.set(id,1/(1+i)));
      }
      const vector = this.content.offlineEmbed(query);
      const embedding = plan.level!=='L1' && docs.some(d=>d.embedded)?await this.kernel.llm.embed(query):null;
      const score = doc=>(hits.get(doc.id)||0)+this.content.cosine(doc.embedded?embedding:vector,doc.vector);
      const scores = new Map(docs.map(d=>[d.id,score(d)]));
      docs.sort((a,b)=>scores.get(b.id)-scores.get(a.id));
      signal?.throwIfAborted();
      engine = `FTS5 · ${embedding?'模型向量':'词项向量'}`;
      if (plan.level!=='L1' && this.bridge.available && docs.length && !this.parsing && !mediaIntent(plan.intent)) {
        try {
          const ids = await this.bridge.rank([query,...words].join(' ').slice(0,800),
            docs.slice(0,256).map(d=>({id:d.id,text:d.name+' '+d.summary+' '+d.text.slice(0,5000)})));
          const ranks = new Map(ids.map((id,i)=>[id,i]));
          docs.sort((a,b)=>(ranks.get(a.id)??Infinity)-(ranks.get(b.id)??Infinity));
          engine += ' · AutOS RRF';
        } catch { engine += ' · 本地降级'; }
      }
      signal?.throwIfAborted();
      const configured={...plan,order:this.memory.prioritize(plan.order || [])};
      surface = assemble(configured,docs.map(doc=>({
        ...doc,semanticMatch:plan.mode==='search' && doc.embedded && embedding &&
          this.content.cosine(embedding,doc.vector)>=0.72
      })),this.clock());
      if (this.media) {
        const citations=this.clips();
        const isBrief=plan.mode==='brief';
        const review=plan.intent==='查看引用';
        const matches=plan.anchor ? mediaTimeline(plan.anchor,[...this.docs.values()]) :
          isBrief || review ? citations :
          mediaIntent(plan.intent) || plan.mode==='search' ?
            await matchMedia(plan.intent,[...this.docs.values()],this.media) : [];
        if (plan.anchor || review || (!isBrief && mediaIntent(plan.intent))) {
          surface.sections=[];
          surface.title=plan.anchor?'原片时间轴':review?'已引用的素材':'跨模态检索';
        }
        if (matches.length) {
          const section={type:'media',title:isBrief || review?'时间与画面证据':'匹配片段与原始资料',items:matches};
          if (isBrief) surface.sections.push(section);
          else surface.sections.unshift(section);
        }
      }
    }
    signal?.throwIfAborted();
    if (signal) this.db.prepare('INSERT OR REPLACE INTO canvas_views VALUES(?,?)').run(this.root,JSON.stringify(plan));
    this.surface=surface;
    this.plan=plan;
    this.engine=engine;
    this.version = hash(JSON.stringify([this.plan,this.day,this.engine,this.changed,this.docs.size,this.clips(),
      this.memory.first,this.web.list(),
      this.folders(),...this.catalog.values()]));
  }

  folders() {
    return this.db.prepare('SELECT id,plan FROM canvas_folders WHERE root=? ORDER BY rowid DESC').all(this.root)
      .map(({id,plan})=>{
        const {project,intent} = JSON.parse(plan);
        return {id,name:project && !intent.includes(project) ? `${project} · ${intent}` : intent};
      });
  }

  snapshot() {
    const docs=[...this.docs.values()].filter(d=>d.media);
    const media=this.media?{indexed:docs.length,degraded:docs.filter(d=>d.media.warnings?.length).length,
      total:[...this.catalog.values()].filter(i=>i.mediaKind && i.allowed).length,
      scenes:docs.reduce((n,d)=>n+d.media.scenes.length,0),cues:docs.reduce((n,d)=>n+d.media.speech.length,0)}:null;
    return {version:this.version,surface:this.surface,folders:this.folders(),projects:this.projects || [],media,clips:this.clips(),web:this.web.list(),
      sources:[...this.catalog.values()].map(({id,name,kind,allowed})=>({id,name,kind,allowed,
        warnings:this.docs.get(id)?.media?.warnings || []})),
      stats:{indexed:this.docs.size,changed:this.changed,engine:this.engine}};
  }

  state() { return this.serial(()=>this.snapshot()); }

  ask(intent) {
    const turn=new AbortController();
    this.turn=turn;
    const {signal}=turn;
    // Bound the foreground wait even when an optional provider ignores cancellation.
    return this.serial(async ()=>{
      signal.throwIfAborted();
      const interrupted=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
      const run=async ()=>{
        const started=performance.now();
        const plan=planFor(intent,this.plan);
        const components=['trend','timeline','evidence'];
        const local=/^(只看指标趋势|恢复全景|查看引用|只看里程碑)$/.test(intent);
        if (local) {
          plan.level='L1';
        } else {
          const parsed=this.kernel.intent.parseInput({text:intent,source:'canvas',force:true});
          const route=await this.kernel.intent.route(parsed);
          signal.throwIfAborted();
          plan.level=route.level;
        }
        const key=this.memory.key(plan,this.kernel.llm);
        const cached=this.memory.find(key);
        const layoutCalls=Number(!cached && !local && !!this.kernel.llm.configured && plan.mode==='overview');
        plan.order=cached?.order || (local?components:await layout(this.kernel.llm,plan,components));
        signal.throwIfAborted();
        plan.layoutSource=cached?.source || (plan.order===components?'rules':'model');
        await this.compose(plan,signal);
        this.memory.commit({key,order:plan.order,source:plan.layoutSource,hit:!!cached,started,layoutCalls});
        return this.snapshot();
      };
      return Promise.race([run(),interrupted]);
    }).finally(()=>{if(this.turn===turn) this.turn=null;});
  }

  command(body) {
    const stop=body.action==='stop' || (body.action==='ask' && /^(?:stop|cancel|停止|取消)[。.!！]?$/i.test(String(body.intent).trim()));
    if (stop || ['ask','reset','access','recall','month','timeline'].includes(body.action))
      this.turn?.abort(new WorkspaceError('本次查询已中断'));
    if (stop) return this.state();
    if (body.action==='ask') {
      if (typeof body.intent!=='string' || !body.intent.trim() || body.intent.length>240)
        return Promise.reject(new WorkspaceError('请输入明确的意图'));
      const run=()=>this.ask(body.intent.trim());
      return this.compute?this.compute.interactive('query',run):run();
    }
    return this.serial(async ()=>{
      const {action,id,allowed} = body;
      if (action==='access') {
        check(this.catalog.has(id) && typeof allowed==='boolean','未知来源');
        const item=this.catalog.get(id);
        this.db.prepare(allowed?'DELETE FROM canvas_denied WHERE id=?':'INSERT OR IGNORE INTO canvas_denied VALUES(?)').run(id);
        this.db.prepare(allowed?'DELETE FROM canvas_exclusions WHERE root=? AND pathHash=?':
          'INSERT OR IGNORE INTO canvas_exclusions VALUES(?,?)').run(this.root,item.pathHash);
        item.allowed=allowed;
        if (!allowed) this.purge(id);
        else if (!this.docs.has(id)) {
          const replacement={...this.inspect(item.name),allowed:true};
          this.catalog.set(id,replacement);
          await this.index(replacement,this.modelFor(replacement));
        }
        this.changed=1;
        await this.compose();
        return this.snapshot();
      }
      if (action==='timeline') {
        check(this.surface?.sections.some(s=>s.type==='media' && s.items.some(i=>i.id===id && i.hash===body.hash)),
          '请在当前画布选择一个片段');
        this.mediaFile({id,hash:body.hash});
        this.plan={intent:'展开原片时间轴',query:'',level:'L1',mode:'timeline',anchor:{id,hash:body.hash}};
      } else if (action==='cite') {
        const item=this.surface?.sections.find(s=>s.type==='media')?.items.find(x=>
          x.id===id && x.hash===body.hash && x.start===body.start && x.end===body.end && x.basis===body.basis);
        check(item,'请重新选择有效的画布片段');
        this.citeMedia(item);
      } else if (action==='uncite') {
        check(typeof body.key==='string','无效引用');
        this.db.prepare('DELETE FROM canvas_clips WHERE root=? AND key=?').run(this.root,body.key);
      } else if (action==='pin') {
        check(this.plan,'先输入要持续跟踪的意图');
        const serialized = JSON.stringify(this.plan);
        const key = hash(this.root+'\0'+serialized);
        const folders = this.folders();
        check(folders.length<24 || folders.some(f=>f.id===key),'目录已满，请先移除不用的意图');
        this.db.prepare('INSERT OR IGNORE INTO canvas_folders VALUES(?,?,?)').run(key,this.root,serialized);
      } else if (action==='forget' || action==='recall') {
        const saved = this.db.prepare('SELECT plan FROM canvas_folders WHERE root=? AND id=?').get(this.root,id);
        check(saved,'未找到此语义目录');
        if (action==='forget') this.db.prepare('DELETE FROM canvas_folders WHERE root=? AND id=?').run(this.root,id);
        else this.plan = JSON.parse(saved.plan);
      } else if (action==='month') {
        const item = this.surface?.sections.flatMap(s=>s.items).find(x=>
          x.id===id && x.hash===body.hash && x.line===body.line && x.date);
        if (item?.url) this.web.evidence(item);
        else check(item && this.inspect(item.source).stamp===this.docs.get(id)?.stamp,'原文发生变化，请重新选择');
        const month = item.date.slice(0,7);
        const project = item.project || this.plan.project;
        this.plan = {...this.plan,project,month,mode:'overview',query:project || this.plan.query,
          intent:`关联 ${month} 的资料`,order:['timeline','trend','evidence']};
      } else {
        check(action==='reset','请输入明确的意图');
        this.plan = null;
      }
      this.db.prepare('INSERT OR REPLACE INTO canvas_views VALUES(?,?)').run(this.root,JSON.stringify(this.plan));
      await this.compose();
      return this.snapshot();
    });
  }

  citeMedia(item) {
    this.mediaFile(item);
    const {id,start,end,basis}=item;
    const key=hash([id,item.hash,start,end,basis].join('/'));
    const clips=this.clips();
    check(clips.length<8 || clips.some(x=>x.key===key),'最多引用 8 个片段');
    const ref={start,end,basis,hash:item.hash,subtitle:basis==='subtitle'?item.speech[0].id:null};
    this.db.prepare('INSERT OR IGNORE INTO canvas_clips VALUES(?,?,?,?)').run(key,this.root,id,JSON.stringify(ref));
    return key;
  }

  mediaFile({id,hash:digest}) {
    const doc=this.docs.get(id);
    check(this.media && doc?.media && this.catalog.get(id)?.allowed,'媒体未授权');
    const item=this.inspect(doc.name);
    check(item.stamp===doc.stamp && digest===doc.hash,'原文件发生变化');
    const file=this.content.resolveSafe(doc.name);
    return {file,size:fs.statSync(file).size,type:mime[item.ext]};
  }

  clips() {
    if (!this.media) return [];
    const rows=this.db.prepare('SELECT key,id,ref FROM canvas_clips WHERE root=? ORDER BY rowid').all(this.root);
    return rows.flatMap(({key,id,ref})=>{
      const doc=this.docs.get(id);
      const {hash,start,end,basis,subtitle}=JSON.parse(ref);
      if (!doc?.media || doc.hash!==hash || !this.catalog.get(id)?.allowed) return [];
      const {kind,duration,scenes}=doc.media;
      const speech=cuesFor(doc,[...this.docs.values()]).filter(c=>c.start<end && c.end>start);
      const scene=scenes.find(s=>s.start===start);
      const cue=speech.find(c=>c.start===start && c.origin===basis && (!subtitle || c.id===subtitle));
      if ((basis==='speech' || basis==='subtitle') && !cue) return [];
      return [{key,id,hash,start,end,basis,kind,duration,source:doc.name,
        label:cue?.text || scene?.label || doc.name,score:null,speech:speech.slice(0,15)}];
    });
  }

  async evidence({id,hash:digest,line}) {
    return this.serial(async ()=>{
      if (id?.startsWith('web-')) return this.web.evidence({id,hash:digest,line});
      const doc = this.docs.get(id);
      check(doc && this.catalog.get(id)?.allowed,'未授权或来源已删除');
      const n = Number(line);
      check(doc.facts.some(f=>f.line===n),'不存在的行号');
      this.inspect(doc.name);
      const bytes = await fs.promises.readFile(this.content.resolveSafe(doc.name));
      check(doc.hash===digest && hash(bytes)===digest,'原文发生变化，请重新核对');
      return {name:doc.name,line:n,text:doc.text};
    });
  }

  exportSurface(version) {
    return this.serial(async ()=>{
      check(version===this.version && this.surface?.sections.length,'画布发生变化或尚无可引用内容');
      const items=this.surface.sections.flatMap(section=>section.items);
      for (const [id,item] of new Map(items.map(i=>[i.id,i]))) {
        if (id.startsWith('web-')) {
          const evidence=this.web.evidence(item);
          check(evidence.lastSuccessfulAt===item.lastSuccessfulAt && evidence.stale===item.stale,'网页来源发生变化');
          continue;
        }
        const doc=this.docs.get(id);
        check(doc && this.catalog.get(id)?.allowed && doc.hash===item.hash,'来源或授权发生变化');
        this.inspect(doc.name);
        check(await this.digest(doc.name)===item.hash,'原文发生变化，请等待画布刷新');
      }
      for (const item of items.flatMap(i=>i.speech || []).filter(c=>c.origin==='subtitle')) {
        const doc=this.docs.get(item.id);
        check(doc && this.catalog.get(item.id)?.allowed && this.inspect(doc.name).stamp===doc.stamp &&
          await this.digest(doc.name)===item.hash,'字幕来源发生变化');
      }
      return this.surface;
    });
  }

  async withPosters(surface) {
    const copy=structuredClone(surface);
    for (const section of copy.sections.filter(s=>s.type==='media')) {
      check(surface.mode==='brief' && section.items.every(i=>i.key),'请先引用片段并生成汇报稿');
      for (const item of section.items) {
        const {file}=this.mediaFile(item);
        if (item.kind!=='audio') item.poster=await this.media.poster(file,item);
      }
    }
    return copy;
  }
}
