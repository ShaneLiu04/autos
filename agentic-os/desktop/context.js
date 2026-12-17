import fs from 'node:fs';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {IntentRuntime} from '../server/intent-runtime.js';
import {parseWorkspaceMarkdown} from '../server/workspace.js';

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
const amount = value => value.toLocaleString('en-US');

function readSnapshot(file) {
  if (!/\.(md|txt)$/i.test(file) || !fs.lstatSync(file).isFile())
    throw new Error('仅支持普通 Markdown 或 TXT 格式文件');
  const fd = fs.openSync(file,'r');
  try {
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.size > limit) throw new Error('文件不可用或超过 128 KiB');
    const bytes = Buffer.alloc(info.size + 1);
    if (fs.readSync(fd, bytes) !== info.size) throw new Error('文件已变化，请重新选择');
    const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,info.size));
    if (!text.trim() || text.includes('\0')) throw new Error('需要非空 UTF-8 文本');
    return {name:path.basename(file),text};
  } finally {
    fs.closeSync(fd);
  }
}

function analyze(text, cap) {
  const {items,total} = parseWorkspaceMarkdown(text);
  const delta = total - cap;
  const comparison = delta > 0 ? '超出' : '剩余';
  return {
    summary:`合计 ¥${amount(total)} · ${comparison} ${amount(Math.abs(delta))} 元`,
    lines:items.sort((a,b) => b.amount - a.amount).map(item =>
      `${item.name}  ·  ¥${amount(item.amount)}  ·  ${total ? Math.round(100*item.amount/total) : 0}%`),
    method:`提取 ${items.length} 项 → 按金额排序 → 对比上限 ¥${amount(cap)}`
  };
}

export class DesktopContext {
  #snapshot = null;
  #router = new IntentRuntime({});
  #recent;
  #clock;
  #turn = 0;

  constructor(clock=()=>performance.now()) { this.#clock=clock; }
  clear() { this.#snapshot = null; this.#recent=null; this.#turn++; }

  select(file) {
    this.clear();
    if (!file) return null;
    this.#snapshot = readSnapshot(file);
    return this.#snapshot.name;
  }

  async run(input) {
    const start = performance.now();
    const snapshot = this.#snapshot;
    if (!snapshot) throw Object.assign(new Error('请先授权一份文件'), {code:'NO_GRANT'});
    if (typeof input !== 'string' || input.length > 128) throw new Error('请输入简短指令');
    const turn=++this.#turn;
    let text=input.trim();
    if (/^(?:stop|cancel|停止|取消|撤销授权)[。.!！]?$/i.test(text)) {
      this.clear();
      return {level:'L1',cleared:true,summary:'已停止 · 授权已清除',lines:[],method:'本地操作',elapsed:0};
    }
    // Only an explicit, short-lived correction may inherit the prior operation.
    const previous=this.#recent;
    this.#recent=null;
    if (previous && this.#clock()-previous.time<=15000) {
      const correction=/^(?:改成|改为|上限改为|actually[,，]?|make that)\s*(\d{1,9})\s*元?$/i.exec(text);
      if (previous.type==='budget' && correction) text=`分析预算上限${correction[1]}`;
      if (previous.type==='search') text=text.replace(/^(?:改查|search instead for\s+)/i,'查找 ');
    }
    if (/^(?:open|show) (?:this |current )?file$/i.test(text)) text='打开文件';
    text=text.replace(/^budget\s+limit\s+/i,'分析预算上限');
    const search = /^(?:查找|搜索|检索|find\s+|search\s+)\s*(\S.*)$/i.exec(text);
    const budget = /^分析预算[，, ]*上限\s*(\d{1,9})\s*元?$/.exec(text);
    if (!search && !budget && !/^(?:打开|查看)(?:当前)?文件$/.test(text))
      throw new Error('不支持此操作，请使用下方指令');

    // Route the operation, not the search literals. No cache, model or ambient selection.
    const parsed = this.#router.parseInput({text:search ? '搜索' : text, source:'desktop', force:true});
    const {level} = await this.#router.route(parsed);
    if (this.#snapshot !== snapshot) throw new Error('授权已失效');
    if (turn!==this.#turn) throw new Error('已由新指令取代');
    const rows = snapshot.text.split(/\r?\n/);
    let result;
    if (level === 'L1') {
      result = {summary:snapshot.name, lines:rows, method:'只读快照 · 不修改原文件'};
    } else if (level === 'L2' && search) {
      const term = search[1].toLowerCase();
      const lines = rows.flatMap((s,i) => s.toLowerCase().includes(term) ? [`${i+1} · ${s}`] : []);
      result = {summary:`找到 ${lines.length} 行 · ${search[1]}`, lines, method:'本地文本匹配 · 原文行号'};
    } else if (level === 'L3' && budget) {
      result = analyze(snapshot.text, Number(budget[1]));
    } else throw new Error('当前执行器无法处理此指令');
    if (search || budget) {
      this.#recent={type:budget?'budget':'search',time:this.#clock()};
      result.method+=budget?' · 15 秒内可说「改成 3600」':' · 15 秒内可说「改查 运河」';
    }
    return {...result, level, elapsed:Math.ceil(performance.now()-start)};
  }
}
