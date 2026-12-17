import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {WorkspaceError} from './workspace.js';

const javaArgs = fileURLToPath(new URL('../build/craft/java.args',import.meta.url));
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const active = ['planning','waiting','approved','declined','running'];
const check = (valid, reason) => { if (!valid) throw new WorkspaceError(reason,'STALE'); };

function launch(folder) {
  const child = spawn('java',['@'+javaArgs,'AutOSWorker',folder],
    {stdio:'ignore',windowsHide:true,detached:true});
  child.on('error',error => console.error('Craft worker:',error.code));
  child.unref();
  return child.pid;
}

function alive(pid) {
  if (!pid) return false;
  try { process.kill(pid,0); return true; } catch { return false; }
}

function read(folder,name) {
  const file = path.join(folder,name+'.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : null;
}

export class TaskQueue {
  constructor(workspace,dataDir,start = launch) {
    if (start === launch && !fs.existsSync(javaArgs))
      throw new Error('请先运行 python scripts/prepare-craft.py <任务引擎根目录>');
    this.ws = workspace;
    this.db = workspace.db;
    this.root = workspace.root;
    this.start = start;
    this.dir = path.resolve(dataDir,'craft-jobs');
    fs.mkdirSync(this.dir,{recursive:true,mode:0o700});
    this.db.exec(`CREATE TABLE IF NOT EXISTS autos_jobs (
      id TEXT PRIMARY KEY, root TEXT, request TEXT, state TEXT, data TEXT,
      UNIQUE(root,request));
      CREATE INDEX IF NOT EXISTS autos_job_state ON autos_jobs(root,state);`);
  }

  // One committed envelope contains both materialized state and its ordered transitions.
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  rows(filter='', ...params) {
    return this.db.prepare(`SELECT data FROM autos_jobs WHERE root=? ${filter}`)
      .all(this.root,...params).map(row=>JSON.parse(row.data));
  }

  list() {
    return this.rows(`ORDER BY state IN ('queued','planning','waiting','approved','declined','running') DESC,
      rowid DESC LIMIT 50`).map(record=>{
      const {pid,digest,object,...job} = record;
      if (job.state==='waiting') {
        try { Object.assign(job,this.scope(record)); }
        catch (error) {
          job.unavailable = error instanceof WorkspaceError ? error.message : '无法核对原文件或计划';
        }
      }
      return job;
    });
  }

  save(job,state,reason='') {
    job.state = state;
    job.events.push({state,time:Date.now(),reason});
    this.db.prepare('UPDATE autos_jobs SET state=?,data=? WHERE root=? AND id=?')
      .run(state,JSON.stringify(job),this.root,job.id);
  }

  submit({key,file,version,cap}) {
    check(typeof key==='string' && uuid.test(key) && Number.isSafeInteger(cap) && cap>=1 && cap<=999999999,
      '需要有效操作编号及正整数预算上限');
    const [existing] = this.rows('AND request=?',key);
    if (existing) {
      check(existing.file===file && existing.version===version && existing.cap===cap,'重复操作编号与内容不符');
      return {id:existing.id};
    }
    const view = this.ws.current();
    check(view && file===view.file && version===view.version,'资料已变化，请重新选择当前修订');
    const pending = this.rows("AND state IN ('queued','planning','waiting','approved','declined','running')");
    const same = pending.find(j=>j.object===view.id && j.version===version && j.cap===cap);
    if (same) return {id:same.id};
    check(pending.length<12,'队列已满，请先处理待确认的任务');
    const job = {id:randomUUID(),file,version,cap,object:view.id,digest:view.digest,events:[]};
    this.db.prepare('INSERT INTO autos_jobs(id,root,request) VALUES(?,?,?)').run(job.id,this.root,key);
    this.save(job,'queued');
    return {id:job.id};
  }

  command(command) {
    return this.transaction(()=>{
      const {action,id,craftId} = command;
      if (action==='submit') return this.submit(command);
      check(typeof id==='string' && uuid.test(id),'无效任务编号');
      const [job] = this.rows('AND id=?',id);
      check(job,'任务不存在');
      if (action==='cancel' && job.state==='queued') {
        this.save(job,'cancelled');
        return {id};
      }
      check(['approve','reject'].includes(action) && job.state==='waiting' && craftId===job.craftId,
        '审批已处理或任务编号不符，请刷新');
      check(alive(job.pid),'执行器已停止，请核对任务');
      if (action==='approve') {
        const {planRef} = this.scope(job);
        check(command.planRef===planRef,'审批范围已变化，请重新核对');
        job.planRef = planRef;
      }
      // Persist the human decision before publishing to the worker (transactional outbox).
      this.save(job,action==='approve'?'approved':'declined');
      return {id};
    });
  }

  scope(job) {
    const {id,craftId,file,version,object,digest,steps,cap} = job;
    const folder = path.join(this.dir,id);
    const plan = read(folder,'plan');
    check(plan?.status==='PAUSED' && plan.craftId===craftId &&
      read(folder,'start')?.craftId===craftId && JSON.stringify(plan.steps)===JSON.stringify(steps) &&
      !read(folder,'result') && !read(folder,'running') && alive(job.pid),'计划已失效，请核对任务');
    const paused = job.events.find(e=>e.state==='waiting').time;
    check(Date.now()-paused < 30*60_000,'审批已过期');
    const view = this.ws.read(job.file);
    check(view && view.id===job.object && view.version===job.version && view.digest===digest &&
      this.ws.source(job.file).digest===job.digest,'修订或原文件已变化，请拒绝旧计划后重新提交');
    const items = view.items.map(({name,amount})=>({name,amount}));
    const planRef = createHash('sha256').update(JSON.stringify(
      {id,craftId,paused,file,version,object,digest,steps,cap,items})).digest('hex');
    return {planRef,items};
  }

  publish(job,folder) {
    const file = path.join(folder,'decision.json');
    if (fs.existsSync(file)) return;
    const data = {craftId:job.craftId,decision:job.state==='approved'?'approve':'reject'};
    if (data.decision==='approve') {
      const {planRef,items} = this.scope(job);
      check(planRef===job.planRef,'已批准的范围已变化，未交付预算数据');
      data.cap = job.cap;
      data.items = items;
    }
    const tmp = path.join(folder,randomUUID()+'.tmp');
    fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  }

  reconcile(job) {
    const folder = path.join(this.dir,job.id);
    // Probe first: a process which exits during this scan may have just published its result.
    const workerAlive = alive(job.pid);
    const start = read(folder,'start');
    if (start) {
      check(uuid.test(start.craftId) && (!job.craftId || start.craftId===job.craftId),'引擎 ID 不一致');
      job.craftId = start.craftId;
    }
    const plan = read(folder,'plan');
    if (plan && job.state==='planning') {
      check(plan.craftId===job.craftId && plan.status==='PAUSED' && plan.steps?.length,'无法验证计划');
      job.steps = plan.steps;
      this.save(job,'waiting');
    }
    const result = read(folder,'result');
    const running = read(folder,'running');
    if (running && job.state==='approved') {
      check(running.craftId===job.craftId && running.status==='RUNNING','执行编号不符');
      this.save(job,'running');
    }
    if (result) {
      check(job.craftId && result.craftId===job.craftId,'产物与任务不符');
      if (result.status==='COMPLETED') {
        check(job.state==='running' && typeof result.output==='string' && result.output.trim(),'执行依据或产物缺失');
        job.output = result.output;
        job.trace = result.trace;
        this.save(job,'completed');
      } else if (result.status==='ABORTED') {
        this.save(job,job.state==='declined'?'rejected':'expired');
      } else {
        this.save(job,'failed',result.output || '引擎未返回有效结果');
      }
      fs.rmSync(path.join(folder,'decision.json'),{force:true});
      return;
    }
    const age = Date.now()-job.events.at(-1).time;
    check(workerAlive && age < (job.state==='waiting'?31*60_000:90_000),'执行器失联或超时，未自动重放');
    if (['approved','declined'].includes(job.state)) this.publish(job,folder);
  }

  tick() {
    if (!this.db.prepare(`SELECT 1 FROM autos_jobs WHERE root=? AND state IN
      ('queued','planning','waiting','approved','declined','running') LIMIT 1`).get(this.root)) return;
    this.transaction(()=>{
      const jobs = this.rows("AND state IN ('queued','planning','waiting','approved','declined','running') ORDER BY rowid");
      for (const job of jobs.filter(j=>active.includes(j.state))) {
        try { this.reconcile(job); }
        catch (e) { this.save(job,'review',e instanceof WorkspaceError?e.message:'无法核对执行记录'); }
      }
      let slots = 2-jobs.filter(j=>active.includes(j.state)).length;
      for (const job of jobs.filter(j=>j.state==='queued')) {
        if (slots-- <= 0) break;
        const folder = path.join(this.dir,job.id);
        try {
          fs.mkdirSync(folder,{mode:0o700});
          job.pid = this.start(folder);
          check(job.pid,'Java 启动失败');
          this.save(job,'planning');
        } catch {
          this.save(job,'review','工作进程未能认领任务，请核对运行环境');
        }
      }
    });
  }
}
