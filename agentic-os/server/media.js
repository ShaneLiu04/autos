import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root=fileURLToPath(new URL('../',import.meta.url));
const python=process.env.AUTOS_PYTHON || path.join(root,'..','.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
const script=path.join(root,'media/worker.py');
const models=process.env.AUTOS_MEDIA_ROOT||path.join(root,'build/media');
const weights=['vision/onnx/model_quantized.onnx','vision/onnx/text.onnx','vision/onnx/image.onnx',
  'vision/tokenizer.json','vision/preprocessor_config.json',
  'asr/model.bin','asr/config.json','asr/tokenizer.json','asr/vocabulary.txt'];
export const mime={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',
  mp4:'video/mp4',webm:'video/webm',mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',ogg:'audio/ogg',flac:'audio/flac'};
export const kindOf=ext=>Object.hasOwn(mime,ext)?mime[ext].split('/')[0]:null;

// Single flight per process. A decoder never holds up a foreground text embedding.
class Process {
  constructor(background=false) {this.background=background;}
  run(request,checkpoint) {
    if (this.pending) return Promise.reject(new Error('媒体执行器忙'));
    clearTimeout(this.idle);
    if (!this.child) {
      const child=spawn(python,['-u',script],{stdio:['pipe','pipe','inherit'],windowsHide:true});
      if (this.background && child.pid) {
        try {os.setPriority(child.pid,os.constants.priority.PRIORITY_BELOW_NORMAL);}
        catch { /* OS may decline priority changes; cooperative gating remains active. */ }
      }
      this.child=child;
      const fail=()=>{if (this.child===child) this.close();};
      child.once('error',fail);
      child.once('close',fail);
      child.stdin.on('error',fail);
      createInterface({input:child.stdout}).on('line',line=>{
        if (child!==this.child || !this.pending) return;
        try {
          const message=JSON.parse(line);
          if (message.checkpoint && this.pending.checkpoint) {
            const job=this.pending;
            job.checkpoint().then(()=>{
              if (this.child===child && this.pending===job) child.stdin.write('continue\n');
            },fail);
            return;
          }
          if (message.usage) this.usage=message.usage;
          clearTimeout(this.timeout);
          if (message.error) this.pending.reject(new Error(message.error));
          else this.pending.resolve(message.result);
          this.pending=null;
          this.idle=setTimeout(()=>this.close(),request.op==='index'?3500:30_000).unref();
        } catch { fail(); }
      });
    }
    return new Promise((resolve,reject)=>{
      this.pending={resolve,reject,checkpoint};
      this.timeout=setTimeout(()=>this.close(),request.op==='index'?300_000:25_000);
      this.child.stdin.write(JSON.stringify({...request,cooperate:!!checkpoint})+'\n');
    });
  }
  async release() {
    if (!this.child || this.pending) return;
    const done=once(this.child,'close');
    this.close();
    await done;
  }
  close(reason=new Error('本地媒体执行器退出或超时')) {
    clearTimeout(this.timeout);
    clearTimeout(this.idle);
    this.pending?.reject(reason);
    this.pending=null;
    this.child?.kill();
    this.child=null;
  }
}

export class MediaRuntime {
  background=new Process(true);
  foreground=new Process();
  get version() {
    return ['cnclip-whisper-v1',process.env.AUTOS_ASR_LANGUAGE||'zh',process.env.AUTOS_VISION_DEVICE||'cpu',...weights.map(name=>{
      const s=fs.statSync(path.join(models,name),{throwIfNoEntry:false});
      return s?`${s.size}-${s.mtimeMs}`:'missing';
    })].join(':');
  }
  async index(file,kind,background=false) {
    const gate=background&&this.compute?()=>this.compute.checkpoint():null;
    const separateSpeech=kind==='video' && !!gate && this.compute.free()<3072*1048576;
    const result=await this.background.run({op:'index',path:file,kind,separateSpeech},gate);
    if (result.needsSpeech) {
      this.compute.event('index','split');
      await this.background.release();
      await gate();
      if (!this.compute.canStart()) throw Object.assign(new Error('语音阶段已延后'),{code:'MEDIA_YIELD'});
      const audio=await this.background.run({op:'index',path:file,kind:'audio'},gate);
      await this.background.release();
      result.speech=audio.speech;
      result.warnings.push(...audio.warnings);
      delete result.needsSpeech;
    }
    return result;
  }
  encodeBackground(text) {
    return this.background.run({op:'query',text},this.compute?()=>this.compute.checkpoint():null);
  }
  subtitles(text) { return this.background.run({op:'subtitles',text}); }
  endBatch() { if (!this.compute && !this.background.pending) this.background.close(); }
  reclaim() {
    const busy=!!this.background.child;
    this.releaseIdle();
    if (this.background.pending?.checkpoint)
      this.background.close(Object.assign(new Error('后台模型为前台释放资源'),{code:'MEDIA_YIELD'}));
    return busy&&!this.background.child;
  }
  releaseIdle() {
    if (!this.background.pending) this.background.close();
    if (!this.foreground.pending) {this.foreground.close();this.last=null;}
  }
  status() {
    const describe=proc=>({state:proc.pending?'running':proc.child?'resident':'released',usage:proc.usage||null});
    return {vision:fs.existsSync(path.join(models,weights[0])),asr:fs.existsSync(path.join(models,'asr/model.bin')),
      foreground:describe(this.foreground),background:describe(this.background)};
  }
  async encode(text) {
    const key=this.version+text;
    if (this.last?.key===key) return this.last.vector;
    const vector=await this.foreground.run({op:'query',text});
    this.last={key,vector};
    return vector;
  }
  poster(file,item) {
    return this.foreground.run({op:'poster',path:file,kind:item.kind,start:item.start ?? 0});
  }
  close() { this.foreground.close();this.background.close();this.last=null; }
}

export function byteRange(range,size) {
  const m=/^bytes=(\d*)-(\d*)$/.exec(range);
  if (!m || (!m[1] && !m[2])) return null;
  const start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
  const end=m[2] && m[1]?Math.min(size-1,Number(m[2])):size-1;
  return start<=end && start<size?[start,end]:null;
}

export function streamMedia(req,res,{file,size,type}) {
  const range=req.headers.range;
  const span=range?byteRange(range,size):[0,size-1];
  if (!span) {
    res.writeHead(416,{'Content-Range':`bytes */${size}`});
    return res.end();
  }
  const [start,end]=span;
  res.writeHead(range?206:200,{
    'Content-Type':type,'Cache-Control':'private, no-store','Accept-Ranges':'bytes',
    'Content-Length':end-start+1,...(range?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})
  });
  if (req.method==='HEAD') return res.end();
  const stream=fs.createReadStream(file,{start,end});
  stream.on('error',()=>res.destroy());
  res.once('close',()=>stream.destroy());
  stream.pipe(res);
}

const stem=name=>name.replace(/\.[^.]+$/,'');
const norm=text=>text.toLowerCase().replace(/[\s\p{P}]/gu,'');
export function cuesFor(doc,docs) {
  const extra=docs.filter(d=>d.subtitles && stem(d.name)===stem(doc.name));
  return [...doc.media.speech,...extra.flatMap(d=>d.subtitles
    .filter(c=>c.start<doc.media.duration)
    .map(c=>({...c,end:Math.min(c.end,doc.media.duration),id:d.id,hash:d.hash,source:d.name})))];
}

function hit(doc,span,basis,score,speech) {
  return {id:doc.id,hash:doc.hash,source:doc.name,kind:doc.media.kind,duration:doc.media.duration,
    start:span.start,end:span.end,label:span.label || span.text || doc.name,basis,score,speech};
}

export function mediaIntent(intent) {
  return /照片|图片|图像|视频|片段|画面|音频|录音|语音|字幕|说了什么|文件名[:：]|素材/.test(intent);
}

export function mediaTimeline(anchor,docs) {
  const doc=docs.find(d=>d.media && d.id===anchor.id && d.hash===anchor.hash);
  if (!doc) return [];
  const cues=cuesFor(doc,docs);
  if (!doc.media.scenes.length) return cues.slice(0,240).map(c=>hit(doc,c,c.origin,null,[c]));
  return doc.media.scenes.map(scene=>hit(doc,scene,'vision',null,
    cues.filter(c=>c.start<scene.end && c.end>scene.start).slice(0,15)));
}

export async function matchMedia(intent,docs,worker) {
  const explicit=intent.match(/^(语音|录音|字幕|文件名|画面|图片|照片|视频)\s*[:：]\s*(.+)$/);
  const filter=/照片|图片|图像/.test(intent)?'image':/视频/.test(intent)?'video':/音频|录音/.test(intent)?'audio':'';
  const query=(explicit?.[2] || intent.replace(/^(?:请|帮我|找一下|找到|查找|找出|找|之前拍摄的|本地有个|那张|那段|一张|一段|\s)+/g,'')
    .replace(/(?:的)?(?:视频|图片|照片|声音|画面|片段|录音|音频)|(?:主要)?说了什么|[，。？！,?]/g,'')).trim();
  const mode=explicit?.[1] || '';
  const results=[];
  const candidates=docs.filter(d=>d.media && (!filter || d.media.kind===filter));
  let vector=null;
  if (!['语音','录音','字幕','文件名'].includes(mode) && query && candidates.some(d=>d.media.scenes.length)) {
    try { vector=await worker.encode(query); }
    catch (error) {
      console.warn('视觉检索不可用，仅保留语音和字幕命中：',error.message);
    }
  }
  for (const doc of candidates) {
    const {duration,scenes}=doc.media;
    const cues=cuesFor(doc,docs);
    if (mode==='文件名') {
      if (norm(doc.name).includes(norm(query))) results.push(hit(doc,{start:0,end:duration},'filename',null,cues.slice(0,10)));
      continue;
    }
    if (!mode || ['语音','字幕','录音'].includes(mode)) {
      for (const cue of cues) {
        if (mode && (mode==='字幕')!==(cue.origin==='subtitle')) continue;
        if (!query || norm(cue.text).includes(norm(query))) results.push(hit(doc,cue,cue.origin,null,[cue]));
      }
    }
    for (const scene of scenes) {
      if (!vector || vector.length!==scene.vector.length) continue;
      const score=scene.vector.reduce((s,v,i)=>s+v*vector[i],0);
      if (!Number.isFinite(score) || score<.405) continue;
      const overlapping=cues.filter(c=>c.start<scene.end && c.end>scene.start);
      results.push(hit(doc,scene,'vision',score,overlapping.slice(0,15)));
    }
  }
  return results.sort((a,b)=>(b.score??1)-(a.score??1) || a.start-b.start).slice(0,24);
}
