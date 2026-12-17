import {fork} from 'node:child_process';
import {existsSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const weights=fileURLToPath(new URL('../build/writer/qwen2.5-0.5b-instruct-q4_k_m.gguf',import.meta.url));
const worker=fileURLToPath(new URL('./writer-worker.js',import.meta.url));
function modelSignature() {
  const stat=statSync(weights,{throwIfNoEntry:false,bigint:true});
  return stat?`${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs}:${stat.mtimeNs}`:null;
}

// One process slot per workspace. Never start its replacement until exit is confirmed.
export class LocalWriter {
  #enabled;
  #closed=false;
  #child;
  #model;
  #job;
  #idle;
  #exited=Promise.resolve();
  #metrics={calls:0,loads:0,hits:0,inputTokens:0,outputTokens:0,reusedTokens:0,last:null};

  constructor({enabled=process.env.AUTOS_KV_CACHE==='1'}={}) {
    this.#enabled=enabled;
  }
  get name() { return existsSync(weights)?'Qwen 2.5 · 0.5B · CPU':null; }
  stats() {
    return {enabled:this.#enabled,resident:!!this.#child,busy:!!this.#job,...structuredClone(this.#metrics)};
  }
  #release() {
    clearTimeout(this.#idle);
    const child=this.#child;
    this.#child=null;
    if (child && child.exitCode===null && child.signalCode===null) {
      child.ref();
      child.kill();
    }
    return this.#exited;
  }
  clear() {
    this.#job?.stop();
    this.#metrics.last=null;
    return this.#release();
  }
  close() {
    this.#closed=true;
    return this.clear();
  }
  #start() {
    this.#model=modelSignature();
    if (!this.#model) throw Error('Writer weights are not installed');
    const child=fork(worker,[weights],{stdio:['ignore','ignore','inherit','ipc'],windowsHide:true,execArgv:[]});
    this.#child=child;
    this.#metrics.loads++;
    const fail=()=>{
      if (child!==this.#child) return;
      this.#release();
      this.#job?.reject(new Error('Local generation failed. Check model and available memory.'));
    };
    this.#exited=new Promise(resolve=>child.once('close',()=>{fail(); resolve();}));
    child.on('error',fail);
    child.on('message',({id,error,text,usage})=>{
      if (child!==this.#child || id!==this.#job?.id) return;
      if (error) return fail();
      this.#job.resolve({text,usage});
    });
    return child;
  }
  async generate({system,user},signal) {
    signal?.throwIfAborted();
    if (this.#closed) throw new Error('Writer closed');
    if (this.#job) throw new Error('Writer busy');
    if (this.#child && this.#model!==modelSignature()) this.#release();
    clearTimeout(this.#idle);
    const started=performance.now();
    const id=++this.#metrics.calls;
    const {promise,resolve,reject}=Promise.withResolvers();
    const stop=()=>{
      if (this.#job?.id!==id) return;
      this.#job=null;
      this.#release();
      reject(new Error('Stopped'));
    };
    this.#job={id,resolve,reject,stop};
    const timer=setTimeout(stop,90000);
    signal?.addEventListener('abort',stop,{once:true});
    try {
      const send=()=>{
        if (this.#job?.id!==id) return;
        const child=this.#child??this.#start();
        child.ref();
        child.channel.ref();
        child.send({id,system,user});
      };
      if (this.#child) send();
      else this.#exited.then(send).catch(reject);
      const {text,usage}=await promise;
      if (this.#job?.id!==id) throw new Error('Stopped');
      if (this.#model!==modelSignature()) throw new Error('Model changed during generation');
      const hit=usage.reusedTokens>0;
      const metrics=this.#metrics;
      metrics.last={...usage,hit,elapsedMs:Math.round(performance.now()-started)};
      if (hit) metrics.hits++;
      for (const key of ['inputTokens','outputTokens','reusedTokens']) metrics[key]+=usage[key];
      if (this.#enabled) {
        this.#child.unref();
        this.#child.channel.unref();
        this.#idle=setTimeout(()=>this.#release(),120000).unref();
      } else this.#release();
      return text;
    } catch (error) {
      if (this.#job?.id===id) this.#release();
      throw error;
    } finally {
      if (this.#job?.id===id) this.#job=null;
      clearTimeout(timer);
      signal?.removeEventListener('abort',stop);
    }
  }
}
