import {parseDraft} from '../server/writing.js';

// Align only unique titles. Preserve original slices, including CRLF, for review.
function group(source,role) {
  const groups=new Map();
  let line=1,offset=0;
  for (const section of parseDraft(source.text).sections) {
    line+=source.text.slice(offset,section.start).match(/\r\n?|\n/g)?.length||0;
    offset=section.start;
    const key=section.title;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push({role,name:source.name,line,raw:section.text});
  }
  return groups;
}

function compare({baseline,current}) {
  const left=group(baseline,'基线'),right=group(current,'当前');
  const normalize=text=>text.replace(/\r\n?/g,'\n');
  return Array.from(new Set([...left.keys(),...right.keys()]),title=>{
    const a=left.get(title)||[], b=right.get(title)||[];
    const ambiguous=a.length>1 || b.length>1;
    const status=ambiguous?'重名待核对':!a.length?'新增':!b.length?'删除':
      normalize(a[0].raw)===normalize(b[0].raw)?'未变':'改写';
    return {name:title||'无标题正文',status,unmatched:ambiguous,evidence:[...a,...b]};
  });
}

export const sectionComparison={
  id:'text.versions',scope:'pair',level:'L1',key:5,label:'对比正文',command:'对比正文',
  match(text) {
    if (/^(对比正文|比较章节|compare text)$/i.test(text)) return 'compare';
    if (/^(全部章节|all sections)$/i.test(text)) return 'all';
    if (/^(只看变化|changes only)$/i.test(text)) return 'changes';
  },
  execute(snapshot,mode,previous) {
    const all=mode==='compare'?compare(snapshot):previous;
    if (!all) throw new Error('请先执行「对比正文」，15 秒内可筛选');
    const changed=all.filter(row=>row.status!=='未变');
    const ambiguous=changed.filter(row=>row.unmatched).length;
    const rows=mode==='all'?all:changed;
    return {
      state:all,
      result:{
        summary:`${all.length} 组正文 · ${changed.length-ambiguous} 组变化${ambiguous?` · ${ambiguous} 组待核对`:''}`,
        method:'按标题匹配 · 展开核对正文',
        lines:rows.map(row=>`${row.name} · ${row.status}`),
        surface:{type:'section-comparison',rows,empty:'正文相同，未发现变化。',
          actions:[mode==='all'?'只看变化':'全部章节']}
      }
    };
  }
};
