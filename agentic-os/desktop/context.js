import fs from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {IntentRuntime} from '../server/intent-runtime.js';
import {desktopRegistry} from './capabilities.js';

export function bindShortcut(keys, preferred, handler) {
  for (const key of new Set([preferred, 'Ctrl+Alt+J', 'Ctrl+Alt+K'])) {
    if (!key) continue;
    try {
      if (keys.register(key, handler)) return key;
    } catch (error) {
      console.warn('无法注册快捷键，尝试备用键：', error.message);
    }
  }
  return null;
}

const limit = 128 * 1024;

function readSnapshot(file) {
  if (!/\.(md|txt)$/i.test(file) || !fs.lstatSync(file).isFile())
    throw new Error('仅支持普通 Markdown 或 TXT 格式文件');
  const fd = fs.openSync(file,'r');
  try {
    const info = fs.fstatSync(fd,{bigint:true});
    if (!info.isFile() || info.size > limit) throw new Error('文件不可用或超过 128 KiB');
    const size=Number(info.size);
    const bytes = Buffer.alloc(size + 1);
    if (fs.readSync(fd, bytes) !== size || fs.fstatSync(fd,{bigint:true}).mtimeNs!==info.mtimeNs)
      throw new Error('文件已变化，请重新选择');
    const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size));
    if (!text.trim() || text.includes('\0')) throw new Error('需要非空 UTF-8 文本');
    return {scope:'single',name:path.basename(file),text,
      identity:info.ino?`${info.dev}:${info.ino}`:fs.realpathSync(file)};
  } finally {
    fs.closeSync(fd);
  }
}

const content=({name,text})=>Object.freeze({name,text});

export class DesktopContext {
  #snapshot = null;
  #router = new IntentRuntime({});
  #recent;
  #clock;
  #turn;
  #registry;

  constructor(clock=()=>performance.now(),registry=desktopRegistry) {
    this.#clock=clock;
    this.#registry=registry;
  }
  commands() { return this.#registry.commands(this.#snapshot); }
  clear() {
    this.#snapshot=null;
    this.#recent=null;
    this.#turn?.abort(new Error('授权已失效'));
    this.#turn=null;
  }

  select(file) {
    this.clear();
    if (!file) return null;
    this.#snapshot = Object.freeze({scope:'single',...content(readSnapshot(file))});
    return this.#snapshot.name;
  }

  selectText(parts) {
    this.clear();
    if (!Array.isArray(parts) || ![1,2].includes(parts.length))
      throw new Error('请提供一段或两段选区文本');
    for (const text of parts) {
      if (typeof text!=='string' || text.length>limit || !text.isWellFormed() ||
          !text.trim() || text.includes('\0') || Buffer.byteLength(text)>limit)
        throw new Error('每段选区须为非空纯文本，最大 128 KiB');
    }
    const [a,b]=parts.map(text=>text.replace(/\r\n?/g,'\n'));
    if (b!==undefined) return this.#pair({name:'选区 A',text:a},{name:'选区 B',text:b});
    this.#snapshot=Object.freeze({scope:'single',name:'临时选区',text:a,selection:true});
    return this.#snapshot.name;
  }

  selectPair(before,after) {
    this.clear();
    if (!before || !after) return null;
    const baseline=readSnapshot(before);
    const current=readSnapshot(after);
    if (baseline.identity===current.identity) throw new Error('请分别选择两个不同的文件');
    return this.#pair(baseline,current);
  }

  #pair(baseline,current) {
    const name=`基线 ${baseline.name} → 当前 ${current.name}`;
    this.#snapshot=Object.freeze({scope:'pair',name,baseline:content(baseline),current:content(current)});
    return name;
  }

  async run(input) {
    const start = performance.now();
    const snapshot = this.#snapshot;
    if (!snapshot) throw Object.assign(new Error('请先授权一份文件'), {code:'NO_GRANT'});
    if (typeof input !== 'string' || input.length > 128) throw new Error('请输入简短指令');
    const text=input.trim();
    if (/^(?:stop|cancel|停止|取消|撤销授权)[。.!！]?$/i.test(text)) {
      this.clear();
      return {level:'L1',cleared:true,summary:'已停止 · 授权已清除',lines:[],method:'本地操作',elapsed:0};
    }
    // Only an explicit, short-lived correction may inherit the prior operation.
    this.#turn?.abort(new Error('已由新指令取代'));
    const turn=this.#turn=new AbortController();
    const cancelled=Promise.withResolvers();
    const onAbort=()=>cancelled.reject(turn.signal.reason);
    turn.signal.addEventListener('abort',onAbort,{once:true});
    const previous=this.#recent && this.#clock()-this.#recent.time<=15000?this.#recent:null;
    this.#recent=null;
    try {
      const {provider,mode,state}=this.#registry.resolve(snapshot.scope,text,previous);
      if (provider.route) {
        // Only classify the operation; keep the user's query and source out of the router.
        const parsed=this.#router.parseInput({text:provider.route,source:'desktop',force:true});
        const {level}=await Promise.race([this.#router.route(parsed),cancelled.promise]);
        turn.signal.throwIfAborted();
        if (level!==provider.level) throw new Error('当前执行器无法处理此指令');
      }
      const output=await Promise.race([provider.execute(snapshot,mode,state,turn.signal),cancelled.promise]);
      turn.signal.throwIfAborted();
      this.#recent={type:provider.id,time:this.#clock(),state:output.state};
      return {...output.result,capability:provider.id,label:provider.label,level:provider.level,
        elapsed:Math.ceil(performance.now()-start)};
    } catch (error) {
      turn.signal.throwIfAborted();
      throw error;
    } finally {
      turn.signal.removeEventListener('abort',onAbort);
      if (this.#turn===turn) this.#turn=null;
    }
  }
}
