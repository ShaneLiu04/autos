import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const python=process.env.AUTOS_PYTHON || path.join(root,'..','.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const model=process.env.AUTOS_ASR_DIR || path.join(root,'build/media/asr');
const validClip=bytes=>bytes instanceof Uint8Array && bytes.length<=1048576 &&
  [26,69,223,163].every((b,i)=>bytes[i]===b);
export function voiceReady() {
  return existsSync(python) && ['model.bin','config.json','tokenizer.json','vocabulary.txt'].every(f=>existsSync(path.join(model,f)));
}

function recognize(bytes,signal) {
  return new Promise((resolve,reject)=>{
    const fail=error=>{
      if (signal.aborted) return reject(new Error('已取消本地转写'));
      if (error?.killed) return reject(new Error('本地转写超时，请稍后重试'));
      if (process.argv.includes('--trace-actions')) console.warn('AUTOS:asr-exit',error?.code,error?.signal);
      reject(new Error('本地转写失败，请检查语音依赖与模型'));
    };
    const child=execFile(python,['-B',path.join(root,'media/dictate.py'),model],{
      signal,timeout:30000,windowsHide:true,maxBuffer:65536,
      env:{...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',
        OPENBLAS_NUM_THREADS:'1',MKL_NUM_THREADS:'1',OMP_NUM_THREADS:'1'}
    },(error,stdout)=>{
      if (error) return fail(error);
      try { resolve(JSON.parse(stdout)); } catch { fail(); }
    });
    child.stdin?.on('error',fail);
    child.stdin?.end(bytes);
  });
}

export class VoiceSession {
  #turn;
  #clock;
  #recognize;
  constructor({clock=()=>performance.now(),recognize:run=recognize}={}) {
    this.#clock=clock;
    this.#recognize=run;
  }
  begin() {
    this.cancel();
    this.#turn={id:randomUUID(),start:this.#clock(),controller:new AbortController(),phase:'request'};
    return this.#turn.id;
  }
  permit(types) {
    const turn=this.#turn;
    if (turn?.phase!=='request' || this.#clock()-turn.start>5000 ||
        types?.length!==1 || types[0]!=='audio') return false;
    turn.phase='recording';
    return true;
  }
  cancel() {
    this.#turn?.preview?.abort();
    this.#turn?.controller.abort();
    this.#turn=null;
  }
  async preview(id,bytes) {
    const turn=this.#turn;
    if (!turn || id!==turn.id || turn.phase!=='recording' || turn.preview || !validClip(bytes)) return '';
    const now=this.#clock();
    if (now-turn.start>20000 || now-(turn.last??turn.start)<2000) return '';
    turn.last=now;
    const preview=turn.preview=new AbortController();
    try {
      const text=await this.#recognize(bytes,preview.signal);
      return !preview.signal.aborted && this.#turn===turn && turn.phase==='recording'?text.trim().slice(0,128):'';
    } catch {
      // An incomplete WebM prefix can be undecodable. Always allow final recognition.
      return '';
    } finally {turn.preview=null;}
  }
  async finish(id,bytes) {
    const turn=this.#turn;
    if (!turn || id!==turn.id || turn.phase!=='recording') throw new Error('录音已失效');
    turn.phase='transcribing';
    turn.preview?.abort();
    try {
      if (this.#clock()-turn.start>22000 || !validClip(bytes)) throw new Error('录音无效或已超时');
      const {signal}=turn.controller;
      const text=(await this.#recognize(bytes,signal)).trim();
      signal.throwIfAborted();
      if (!text) throw new Error('未识别到语音，请重试');
      if (text.length>128) throw new Error('语音过长，请使用简短指令');
      return text;
    } finally {
      if (turn===this.#turn) this.#turn=null;
    }
  }
}
