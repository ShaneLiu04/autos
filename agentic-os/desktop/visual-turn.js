import {execFile} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const python=process.env.AUTOS_PYTHON||path.join(root,'..','.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const script=path.join(root,'media/visual_turn.py');
function infer(bytes,text,signal) {
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(new Error('无法完成本地图文匹配，请检查图片和本地视觉模型'));
    const child=execFile(python,['-B',script],{signal,windowsHide:true,maxBuffer:65536,timeout:45000},
      (err,stdout)=>{
        if(err) return fail();
        try {
          const result=JSON.parse(stdout);
          if (!Number.isFinite(result.score)||!Array.isArray(result.labels)) return fail();
          resolve(result);
        } catch {fail();}
      });
    child.stdin?.on('error',fail);
    child.stdin?.write(JSON.stringify(text)+'\n');
    child.stdin?.end(bytes);
  });
}

export class VisualTurn {
  #bytes;
  #job;
  #infer;
  constructor(run=infer) { this.#infer=run; }
  get active() {return !!this.#bytes;}
  clear() {
    this.#job?.abort();
    this.#bytes?.fill(0);
    this.#bytes=null;
  }
  select(file) {
    this.clear();
    if (!file) return null;
    if (!/\.(?:jpe?g|png)$/i.test(file)||!fs.lstatSync(file).isFile()) throw Error('请选择 JPEG 或 PNG 图片');
    const fd=fs.openSync(file,'r');
    try {
      const info=fs.fstatSync(fd);
      if (!info.isFile()||info.size<8||info.size>4194304) throw Error('图片最大 4 MiB');
      const bytes=Buffer.alloc(info.size+1);
      if (fs.readSync(fd,bytes)!==info.size||fs.fstatSync(fd).mtimeMs!==info.mtimeMs) throw Error('图片已变化');
      const png=bytes.readBigUInt64BE()===0x89504e470d0a1a0an;
      if (!png && bytes.readUInt16BE()!==0xffd8) throw Error('图片格式不符');
      this.#bytes=bytes.subarray(0,info.size);
      return {name:path.basename(file),image:`data:image/${png?'png':'jpeg'};base64,${this.#bytes.toString('base64')}`};
    } finally {fs.closeSync(fd);}
  }
  async ask(text) {
    if (!this.active) throw Error('请先授权一张图片');
    if (typeof text!=='string'||!text.trim()||text.length>128) throw Error('请输入要核对的画面描述');
    this.#job?.abort();
    const job=this.#job=new AbortController();
    try {
      const result=await this.#infer(this.#bytes,text.trim(),job.signal);
      job.signal.throwIfAborted();
      return result;
    } finally {if (this.#job===job) this.#job=null;}
  }
}
