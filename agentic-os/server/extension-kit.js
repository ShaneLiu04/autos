import {splitDelimitedLine} from './normalize.js';
import {WorkspaceError} from './workspace.js';

function check(ok,reason) {
  if (!ok) throw new WorkspaceError(reason);
}
function shape(obj,fields) {
  return obj && Object.getPrototypeOf(obj)===Object.prototype &&
    Object.keys(obj).length===fields.length && fields.every(k=>Object.hasOwn(obj,k));
}
const name=s=>typeof s==='string' && !!s.trim() && s===s.trim() && s.length<=64 && !/[\x00-\x1f]/.test(s);

// Manifests describe a bounded query. Neither the evaluator nor the viewer loads plugin code.
export function validate(m) {
  check(shape(m,['api','id','version','title','command','permission','input','labels','filter','unit','view','trigger']),
    '能力包字段不完整或包含未知字段');
  check(m.api===1 && m.permission==='snapshot.read','仅支持 API 1 和单份快照读取权限');
  check(name(m.id) && /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(m.id) &&
    name(m.version) && /^\d+\.\d+\.\d+$/.test(m.version),'能力标识或版本无效');
  check(name(m.title) && name(m.command) && ['manual','change-notice'].includes(m.trigger),'名称、指令或触发器无效');
  check(['csv','tsv','lines','speech'].includes(m.input) && ['bars','table','list'].includes(m.view),'输入或视图不兼容');
  check(Array.isArray(m.labels) && m.labels.length<=4 && m.labels.every(name) &&
    typeof m.unit==='string' && m.unit.length<=10,'标签或单位无效');
  if (['lines','speech'].includes(m.input)) {
    check(m.view==='list' && !m.labels.length && !m.unit && shape(m.filter,['contains']) &&
      name(m.filter.contains),'文本能力仅支持逐行字面匹配');
  } else {
    check(m.view!=='list' && m.labels.length && shape(m.filter,['column','operator','value']) &&
      name(m.filter.column) && ['lt','gt','eq'].includes(m.filter.operator) &&
      Number.isFinite(m.filter.value),'比较条件无效');
  }
  return structuredClone(m);
}

export function run(manifest,text) {
  const m=validate(manifest);
  const rows=[];
  const f=m.filter;
  let total=0;
  const add=row=>{total++;if (rows.length<60) rows.push(row);};
  if (m.input==='speech') {
    check(Array.isArray(text) && text.length<=10000,'需要本机识别的语音片段');
    text.forEach(({origin,start,end,text:utterance},i)=>{
      check(origin==='speech' && Number.isFinite(start) && Number.isFinite(end) &&
        start>=0 && end>start && typeof utterance==='string','转写片段或时间范围无效');
      if (utterance.includes(f.contains)) add({line:i+1,start,end,label:utterance.slice(0,300)});
    });
    return {rows,total,view:m.view,unit:m.unit,filter:m.filter};
  }
  check(typeof text==='string' && Buffer.byteLength(text)<=1048576 && !text.includes('\0'),'需要 1 MiB 以内的文本快照');
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
  check(lines.length<=10001,'最多处理一万行');
  if (m.input==='lines') {
    lines.forEach((line,i)=>{
      if (line.includes(f.contains)) add({label:line.slice(0,300),line:i+1});
    });
  } else {
    const parse=line=>{
      check(line.length<=16384 && (line.match(/"/g)||[]).length%2===0,'不支持跨行引号或超长行');
      return splitDelimitedLine(line,m.input==='csv'?',':'\t');
    };
    const header=parse(lines[0]);
    check(new Set(header).size===header.length && [...m.labels,f.column].every(c=>header.includes(c)),
      '表头不匹配或存在重复列');
    const column=header.indexOf(f.column),labels=m.labels.map(c=>header.indexOf(c));
    for (let i=1;i<lines.length;i++) {
      if (!lines[i].trim()) continue;
      const values=parse(lines[i]);
      check(values.length===header.length && /^-?\d+(?:\.\d+)?$/.test(values[column]) &&
        Number.isFinite(Number(values[column])),`第 ${i+1} 行的列数或数值无效`);
      const value=Number(values[column]);
      if (f.operator==='lt'?value<f.value:f.operator==='gt'?value>f.value:value===f.value)
        add({label:labels.map(j=>values[j].slice(0,72)).join(' · '),line:i+1,value});
    }
  }
  return {rows,total,view:m.view,unit:m.unit,filter:m.filter};
}
