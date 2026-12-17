// Local capability: consume only the caller's authorized snapshot, never a path.
const cells = line => line.trim().replace(/^\||\|$/g,'').split('|').map(s=>s.trim());
const singleHeader = '指标|前值|现值|优化方向';
const pairHeader = '指标|数值|单位|优化方向';
const decimal = /^-?\d{1,24}(?:\.\d{1,12})?$/;

// Fixed-point comparison avoids rounding distinct report values to the same float.
function units(text) {
  const [whole,fraction='']=text.split('.');
  return BigInt(whole+fraction.padEnd(12,'0'));
}

function classify(before,after,direction) {
  const change=(units(after)-units(before))*(direction==='越高越好'?1n:-1n);
  return change<0n?'退化':change>0n?'改善':'持平';
}

function readRows(text,role='') {
  const header=role?pairHeader:singleHeader;
  const lines=text.split(/\r?\n/);
  const headers=lines.flatMap((line,i)=>cells(line).join('|')===header?[i]:[]);
  const start=headers[0];
  const separator=cells(lines[start+1]||'');
  if (headers.length!==1 || separator.length!==4 || !separator.every(s=>/^:?-{3,}:?$/.test(s)))
    throw new Error(`${role}需要一张指标表：${header}`);
  const rows=[];
  const names=new Set();
  for (let i=start+2;i<lines.length && lines[i].includes('|');i++) {
    const raw=lines[i];
    const fields=cells(raw);
    const [name,before,after,direction]=fields;
    if (fields.length!==4 || !name || names.has(name) || !decimal.test(before) || (role?!after:!decimal.test(after))
      || !['越高越好','越低越好'].includes(direction))
      throw new Error(`${role}第 ${i+1} 行：指标名须唯一，${role?'填写数字和单位':'前后值须为数字'}，方向填越高越好或越低越好`);
    names.add(name);
    if (role) rows.push({name,value:before,unit:after,direction,line:i+1,raw});
    else rows.push({name,before,after,direction,line:i+1,raw,status:classify(before,after,direction)});
  }
  if (!rows.length) throw new Error(`${role}指标表没有数据行`);
  return rows;
}

function pairRows({baseline,current}) {
  const index=(source,role)=>new Map(readRows(source.text,role).map(row=>[row.name,row]));
  const left=index(baseline,'基线');
  const right=index(current,'当前');
  return Array.from(new Set([...left.keys(),...right.keys()]),name=>{
    const a=left.get(name), b=right.get(name);
    const issue=!a?'新增':!b?'缺失':a.unit!==b.unit?'单位不同':a.direction!==b.direction?'方向不同':null;
    const evidence=[];
    if (a) evidence.push({role:'基线',name:baseline.name,line:a.line,raw:a.raw});
    if (b) evidence.push({role:'当前',name:current.name,line:b.line,raw:b.raw});
    return {name,before:a?`${a.value} ${a.unit}`:'—',after:b?`${b.value} ${b.unit}`:'—',
      status:issue??classify(a.value,b.value,a.direction),unmatched:!!issue,evidence};
  });
}

const comparison={
  match(text) {
    if (/^(对比指标|比较指标|compare metrics)$/i.test(text)) return 'compare';
    if (/^(只看退化项|regressions only)$/i.test(text)) return 'filter';
    if (/^(只看待核对|unmatched only)$/i.test(text)) return 'review';
    if (/^(全部指标|all metrics)$/i.test(text)) return 'restore';
  },
  execute(snapshot,mode,previous) {
    const all=mode==='compare'?this.read(snapshot):previous;
    if (!all) throw new Error('请先执行「对比指标」，15 秒内可筛选');
    const bad=all.filter(r=>r.status==='退化');
    const review=all.filter(r=>r.unmatched);
    const rows=mode==='filter'?bad:mode==='review'?review:all;
    const command=rows===all?'只看退化项':'全部指标';
    const actions=[command];
    if (review.length && mode!=='review') actions.push('只看待核对');
    if (mode==='review') actions.push('只看退化项');
    const scope=rows===all?'全部指标':mode==='filter'?'仅退化项':'待核对';
    return {
      state:all,
      result:{
        summary:`${all.length} 项指标 · ${bad.length} 项退化${review.length?` · ${review.length} 项待核对`:''}`,
        method:`${scope} · 展开核对原文`,
        lines:rows.map(r=>`${r.name} · ${r.before} → ${r.after} · ${r.status}`),
        surface:{type:'metric-comparison',source:snapshot.name,rows,action:{command},actions,
          unmatched:review.length,empty:mode==='review'?'没有待核对项。':'没有退化项。'}
      }
    };
  }
};

const hasTable=(source,header)=>source.text.split(/\r?\n/).some(line=>cells(line).join('|')===header);
export const metricComparison={...comparison,id:'metrics.compare',scope:'single',
  supports:s=>hasTable(s,singleHeader),read:s=>readRows(s.text)};
export const versionComparison={...comparison,id:'metrics.versions',scope:'pair',
  supports:s=>hasTable(s.baseline,pairHeader)&&hasTable(s.current,pairHeader),read:pairRows};
