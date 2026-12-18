import os from 'node:os';
import {createRequire} from 'node:module';
import {WorkspaceError} from './workspace.js';

function availableBytes() {
  if (process.platform!=='win32') return os.freemem;
  try {
    const status=createRequire(import.meta.url)('koffi').load('kernel32.dll')
      .func('int __stdcall GlobalMemoryStatusEx(void *)');
    return ()=>{
      const memory=Buffer.alloc(64);
      memory.writeUInt32LE(memory.length);
      // MEMORYSTATUSEX.ullAvailPageFile is the process commit headroom, not disk space.
      return status(memory)?Math.min(os.freemem(),Number(memory.readBigUInt64LE(32))):os.freemem();
    };
  } catch {return os.freemem;}
}

// Cooperative CPU scheduling for one local system service. No inference payloads in telemetry.
export class Compute {
  #front=new Map();
  #waiters=new Set();
  #leases=new Map();
  #paused=false;
  #closed=false;
  #yields=0;
  #reclaims=0;
  #events=[];
  #background=null;
  constructor(free=availableBytes()) {this.free=free;}
  #reserve() {
    if (this.free()<3072*1048576 && this.reclaim?.()) {
      this.#reclaims++;
      this.event('index','reclaim');
    }
  }
  event(task,state) {
    this.#events.unshift({task,state,at:Date.now()});
    this.#events.length=Math.min(12,this.#events.length);
  }
  #busy() {return this.#front.size>0||this.#leases.size>0;}
  #wake() {
    if (this.#busy()&&!this.#closed) return;
    for (const resume of this.#waiters) resume();
    this.#waiters.clear();
  }
  async interactive(task,run) {
    const ticket=Symbol();
    this.#front.set(ticket,task);
    this.event(task,'start');
    if (task==='writing') this.#reserve();
    try {return await run();}
    finally {
      this.#front.delete(ticket);
      this.event(task,'finish');
      this.#wake();
    }
  }
  voice(id,on,task='voice') {
    if (typeof id!=='string'|| !/^[a-z0-9-]{1,64}$/i.test(id)||typeof on!=='boolean'||!['voice','vision'].includes(task))
      throw new WorkspaceError('无效语音请求');
    if (on && !this.#closed) {
      if (this.#leases.size>=4 || this.#leases.has(id)) return;
      this.#leases.set(id,{task,timer:setTimeout(()=>this.voice(id,false),55000).unref()});
      this.event(task,'start');
      this.#reserve();
    } else if (this.#leases.has(id)) {
      const lease=this.#leases.get(id);
      clearTimeout(lease.timer);
      this.#leases.delete(id);
      this.event(lease.task,'finish');
      this.#wake();
    }
  }
  defer(value) {
    if (typeof value!=='boolean') throw new WorkspaceError('请选择是否延后新任务');
    this.#paused=value;
    this.event('index',value?'defer':'resume');
  }
  canStart() {
    return !this.#closed && !this.#paused && !this.#busy() && this.free()>=384*1024*1024;
  }
  async checkpoint() {
    if (!this.#busy()||this.#closed) return;
    this.#yields++;
    this.event('index','yield');
    await new Promise(resolve=>this.#waiters.add(resolve));
    this.event('index','resume');
  }
  async background(task,run) {
    this.#background=task;
    this.event(task,'start');
    try {return await run();}
    finally {this.#background=null;this.event(task,'finish');}
  }
  stats() {
    const freeMiB=Math.floor(this.free()/1048576);
    return {device:'CPU',threads:os.availableParallelism(),freeMiB,low:freeMiB<384,
      paused:this.#paused,foreground:[...this.#front.values(),...Array.from(this.#leases.values(),lease=>lease.task)],
      background:this.#background,waiting:this.#waiters.size,yields:this.#yields,reclaims:this.#reclaims,events:this.#events.slice()};
  }
  close() {
    this.#closed=true;
    for (const {timer} of this.#leases.values()) clearTimeout(timer);
    this.#leases.clear();
    this.#wake();
  }
}
