import {parseWorkspaceMarkdown} from '../server/workspace.js';
import {metricComparison,versionComparison} from './metrics.js';
import {sectionComparison} from './sections.js';

// Trusted, in-process read operations only. No executable handlers cross IPC.
export class CapabilityRegistry {
  #providers=[];
  constructor(providers) {
    for (const provider of providers) {
      const {id,scope,key,level,label,command,effect,match,execute}=provider;
      if (typeof id!=='string' || !/^[a-z][a-z0-9.-]+$/.test(id) ||
          !['single','pair'].includes(scope) || !['L1','L2','L3'].includes(level) ||
          !Number.isInteger(key) || key<1 || key>9 || effect!=='read' ||
          ![label,command].every(value=>typeof value==='string' && value.trim() && value.length<=128) ||
          typeof match!=='function' || typeof execute!=='function')
        throw new Error('无效的只读能力声明');
      if (this.#providers.some(p=>p.id===id || (p.scope===scope && p.key===key)))
        throw new Error('能力标识或快捷键重复');
      this.#providers.push(Object.freeze({...provider}));
    }
  }
  commands(snapshot) {
    return this.#providers.filter(p=>p.scope===snapshot?.scope && (!p.supports || p.supports(snapshot)))
      .map(({id,key,level,label,command,selection})=>({
        id,key,level,label,command,...(snapshot.selection?selection:null)
      }));
  }
  resolve(scope,text,previous) {
    let selected;
    for (const provider of this.#providers) {
      if (provider.scope!==scope) continue;
      const continuation=previous?.type===provider.id;
      // Try the literal first so dictated punctuation in a search term remains data.
      const mode=provider.match(text,continuation) ||
        (/[。.!！]$/.test(text) && provider.match(text.slice(0,-1).trimEnd(),continuation));
      if (!mode) continue;
      if (selected) throw new Error('指令匹配多个能力，请明确操作');
      selected={provider,mode,state:continuation?previous.state:undefined};
    }
    if (!selected) throw new Error(scope==='pair'?'双报告仅支持对比，其他操作请重新授权单文件':'不支持此操作，请使用左侧指令');
    return selected;
  }
}

const file={
  id:'file.open',level:'L1',key:1,label:'打开文件',command:'打开文件',route:'打开文件',
  selection:{label:'查看选区',command:'查看选区'},
  match:text=>/^(?:(?:打开|查看)(?:当前)?(?:文件|选区)|(?:open|show) (?:this |(?:the )?(?:current )?)(?:file|selection))$/i.test(text),
  execute:({name,text})=>({result:{summary:name,lines:text.split(/\r?\n/),method:'只读快照 · 不修改原文件'}})
};

const find={
  id:'file.find',level:'L2',key:2,label:'查找龙井',command:'查找 龙井',route:'搜索',
  selection:{label:'查找关键词',command:'查找 ',prompt:true},
  match(text,continuation) {
    const query=continuation?text.replace(/^(?:改查|search instead for\s+)/i,'查找 '):text;
    return /^(?:查找|搜索|检索|find\s+|search\s+)\s*(\S.*)$/i.exec(query)?.[1];
  },
  execute({text},query) {
    const term=query.toLowerCase();
    const lines=text.split(/\r?\n/).flatMap((s,i)=>s.toLowerCase().includes(term)?[`${i+1} · ${s}`]:[]);
    return {result:{summary:`找到 ${lines.length} 行 · ${query}`,lines,method:'本地文本匹配 · 原文行号 · 15 秒内可说「改查 运河」'}};
  }
};

const amount=value=>value.toLocaleString('en-US');
const budget={
  id:'budget.check',level:'L3',key:3,label:'分析预算',command:'分析预算，上限 3000 元',route:'分析预算上限3000',
  supports({text}) {
    try { parseWorkspaceMarkdown(text); return true; }
    catch { return false; }
  },
  match(text,continuation) {
    if (continuation) {
      const correction=/^(?:改成|改为|上限改为|actually[,，]?|make that)\s*(\d{1,9})\s*元?$/i.exec(text);
      if (correction) return correction[1];
    }
    return /^(?:分析预算[，, ]*上限|budget\s+limit\s+)\s*(\d{1,9})\s*元?$/i.exec(text)?.[1];
  },
  execute({text},value) {
    const cap=Number(value);
    const {items,total}=parseWorkspaceMarkdown(text);
    const delta=total-cap;
    return {result:{
      summary:`合计 ¥${amount(total)} · ${delta>0?'超出':'剩余'} ${amount(Math.abs(delta))} 元`,
      lines:items.sort((a,b)=>b.amount-a.amount).map(item=>
        `${item.name}  ·  ¥${amount(item.amount)}  ·  ${total?Math.round(100*item.amount/total):0}%`),
      method:`提取 ${items.length} 项 → 按金额排序 → 对比上限 ¥${amount(cap)} · 15 秒内可说「改成 3600」`
    }};
  }
};

const metrics={level:'L1',key:4,label:'对比指标',command:'对比指标'};
export const desktopRegistry=new CapabilityRegistry([
  file,find,budget,{...metrics,...metricComparison},{...metrics,...versionComparison},sectionComparison
].map(provider=>({scope:'single',effect:'read',...provider})));
