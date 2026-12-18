const $=id=>document.getElementById(id);
const labels={same:'依据未变',changed:'内容变化',missing:'原项缺失',ambiguous:'多条候选',
  current:'依据一致',review:'待复核',superseded:'已有后续决定'};
const selected=new Map();
let state,active,parent,onlyPending=false,busy=false,offset=0,query={},draftVersion,queued=false;
let detailsOpen=new Set();
let focused;
const initial=new URLSearchParams(location.hash.slice(1)).get('fact');
if (/^[a-f0-9]{64}$/.test(initial)) query.focus=initial;
const stamp=value=>new Date(value).toLocaleString('sv-SE');
const origin=f=>`${f.name} : ${f.line}  ·  ${f.hash.slice(0,8)}`;
const valueOf=f=>f.metric?`${f.value}${f.unit}`:f.label;
const owner=f=>f.project||`source:${f.sourceId}`;
function el(tag,text,cls) {
  const node=document.createElement(tag);
  if (text!==undefined) node.textContent=text;
  if (cls) node.className=cls;
  return node;
}
function button(text,fn,cls) {
  const b=el('button',text,cls);
  b.onclick=fn;
  return b;
}
function clearDraft() {
  selected.clear();
  parent=null;
  draftVersion=undefined;
  $('with-board').checked=false;
  $('decision').value='';
}
function message(text) { $('message').textContent=text; }
function mode(history,pending=false) {
  onlyPending=pending;
  $('history').hidden=!history;
  $('library').hidden=history;
  $('timeline').setAttribute('aria-pressed',String(history&&!pending));
  $('explore').setAttribute('aria-pressed',String(!history));
  $('pending').setAttribute('aria-pressed',String(pending));
  message('');
  render();
  if (history && query.focus) {
    query={};
    refresh();
  }
}
async function api(body) {
  const csrf=document.cookie.split(/;\s*/).find(c=>c.startsWith('autos_system_csrf='))?.split('=')[1];
  const response=await fetch('/api/history?'+new URLSearchParams({...query,offset,selected:[...selected.keys()].join(',')}),{
    cache:'no-store',signal:AbortSignal.timeout(10000),
    ...(body?{method:'POST',headers:{'content-type':'application/json','x-matrix-csrf':csrf},body:JSON.stringify(body)}:{})});
  const data=await response.json();
  if (!response.ok) throw new Error(data.error||'当前服务不支持历史视图');
  return data;
}
function toggle(f) {
  if (selected.has(f.key)) selected.delete(f.key);
  else {
    if (selected.size>=12) return message('最多选择 12 条依据');
    if (selected.size && owner([...selected.values()][0])!==owner(f)) return message('请选择同项目资料，或先清空当前选择。');
    selected.set(f.key,f);
  }
  message('');
  renderFacts();
}
function saveState() {
  $('save').disabled=busy||!selected.size||!$('decision').value.trim()||!state;
}
function renderFacts() {
  const list=$('facts');
  const scroll=list.scrollTop;
  list.replaceChildren();
  $('matches').textContent=query.focus?'从指标追溯依据':`资料时间线 · ${state.total}`;
  $('prev').hidden=$('next').hidden=state.total<=80;
  $('prev').disabled=!offset;
  $('next').disabled=offset+80>=state.total;
  $('draft-title').textContent=(parent?'追加复核决定':'记录决定')+` · ${selected.size} 条依据`;
  $('save').textContent=parent?'确认并追加新版本':'确认并保存检查点';
  $('basket').replaceChildren();
  const neighbors=new Set();
  for (const f of selected.values()) {
    const item=button(`${f.name} · 第 ${f.line} 行  ×`,()=>toggle(f),'chip');
    $('basket').append(item);
    for (const key of f.related||[]) neighbors.add(key);
  }
  $('hint').textContent=selected.size?'同项目、同月是关联线索。只有手动选中的行才是依据。':
    '先选一条原文，再核对同项目、同月份的关联资料。';
  const all=[...state.facts,...state.related.filter(f=>neighbors.has(f.key))];
  const trend=all.find(f=>selected.has(f.key) && f.series?.length>1);
  if (trend) {
    const trail=el('div',undefined,'trail');
    trail.append(el('small',`${trend.metric} · 同源走势（不自动引用）`));
    const points=el('div',undefined,'periods');
    for (const p of trend.series) {
      const point=el('div',undefined,p.date===trend.date?'chosen':'');
      point.title=`${trend.name} · 第 ${p.line} 行`;
      point.append(el('time',p.date),el('b',p.value+trend.unit));
      points.append(point);
    }
    trail.append(points);
    list.append(trail);
  }
  all.sort((a,b)=>Number(neighbors.has(b.key)||selected.has(b.key))-Number(neighbors.has(a.key)||selected.has(a.key)));
  for (const f of all) {
    const checked=selected.has(f.key);
    const related=!checked&&neighbors.has(f.key);
    const item=button('',()=>toggle(f),`fact${related?' related':''}`);
    item.setAttribute('aria-pressed',String(checked));
    const head=el('div',undefined,'row');
    head.append(el('time',f.date||'无日期'),el('span',f.project||'未分项目'),
      el('small',checked?'已选依据':related?'同项目 · 同月':f.metric?'指标':'原文'));
    item.append(head,el('strong',f.label),el('span',origin(f),'origin'));
    if (f.decisions?.length) {
      const group=el('div',undefined,'linked');
      const trace=button(`追溯 ${f.decisions.length} 条决定`,()=>{
        focused=f.key;
        active=f.decisions[0];
        $('filter').value='';
        mode(true);
      },'trace');
      group.append(item,trace);
      list.append(group);
    } else list.append(item);
  }
  if (!all.length) list.append(el('p','暂无匹配的授权资料，请检查项目、时间或关键词。'));
  list.scrollTop=scroll;
  saveState();
}
function recordTitle(item) {
  return item.evidence[0].before.project||item.evidence[0].before.name;
}
function status(text,flag) {
  return el('small',text,flag?'warning':'');
}
function showRecord(id) {
  focused=null;
  active=id;
  detailsOpen.clear();
  $('filter').value='';
  mode(true);
}
function renderRecords() {
  const term=$('filter').value.trim().toLowerCase();
  const items=state.history.filter(item=>(!focused||item.evidence.some(e=>e.now?.key===focused)) &&
    (!onlyPending||item.status==='review')&&
    [recordTitle(item),stamp(item.created),item.decision,...item.evidence.flatMap(e=>[e.before.name,e.before.date,e.before.label])]
      .some(field=>field.toLowerCase().includes(term)));
  const list=$('records'),panel=$('detail');
  $('record-title').textContent=focused?'依赖这条证据':'确认时间';
  list.replaceChildren();
  panel.replaceChildren();
  const item=items.find(row=>row.id===active)||items[0];
  if (!item) {
    panel.append(el('h2',onlyPending?'没有待复核的决定':'暂无匹配的检查点'),
      el('p','从关联资料中勾选事实，记录决定和当时的依据。'),button('选择依据',()=>mode(false),'primary'));
    return;
  }
  active=item.id;
  for (const row of items) {
    const b=button('',()=>{active=row.id;detailsOpen.clear();renderRecords();},'record');
    b.setAttribute('aria-pressed',String(row.id===active));
    b.append(status(labels[row.status],row.status==='review'),el('strong',row.decision),el('time',stamp(row.created)));
    list.append(b);
  }
  const header=el('div',undefined,'row');
  header.append(el('small',recordTitle(item)+'  /  '+item.evidence.length+' 条确认依据'),
    status(labels[item.status],item.status==='review'));
  panel.append(header,el('h2',item.decision));
  const nav=el('div',undefined,'row');
  nav.append(el('time',stamp(item.created)));
  if (state.history.some(c=>c.id===item.parent)) nav.append(button('前一版',()=>showRecord(item.parent)));
  const next=state.history.find(c=>c.parent===item.id);
  if (next) nav.append(button('后一版',()=>showRecord(next.id)));
  nav.append(button(item.captured?'回看历史画布':'回看快照',()=>open(item.id),'recall'));
  panel.append(nav);
  const grid=el('div',undefined,'compare head');
  grid.append(el('span','确认时的依据'),el('span','当前授权版本'));
  panel.append(grid);
  for (const link of item.evidence) {
    const {before,now}=link;
    const section=el('details',undefined,link.status==='same'?'stable':'changed');
    if (focused && now?.key===focused) section.classList.add('traced');
    const summary=el('summary');
    const top=el('div',undefined,'row');
    top.append(el('b',`${before.date}  ${before.metric||before.name}`),status(labels[link.status],link.status!=='same'));
    if (before.metric && now && link.status==='changed') {
      section.classList.add('numeric');
      const diff=+(now.value-before.value).toPrecision(7);
      top.append(el('b',`Δ ${diff>0?'+':''}${diff}${before.unit==='%'?' 个百分点':before.unit}`,'delta'));
    }
    const compare=el('div',undefined,'compare');
    compare.append(el('strong',valueOf(before)),el('strong',now?valueOf(now):'请重新选择'));
    summary.append(top,compare);
    const raw=el('div',undefined,'compare raw');
    for (const f of [before,now]) {
      const col=el('div');
      if (f) col.append(el('span',origin(f),'origin'),el('pre',f.text));
      else col.append(el('span','未自动匹配，不猜测替代来源。'));
      raw.append(col);
    }
    section.append(summary,raw);
    section.open=detailsOpen.has(before.key);
    section.ontoggle=()=>{if(section.isConnected) section.open?detailsOpen.add(before.key):detailsOpen.delete(before.key);};
    panel.append(section);
  }
  const actions=el('div',undefined,'row bottom');
  actions.append(button('删除检查点',()=>{
    if (confirm('删除本次决定、证据快照和附带的历史画布？不会修改当前工作画布。')) refresh({action:'delete',id:item.id,confirm:true});
  }));
  if (!next) actions.append(button('按当前证据复核',()=>{
    if (($('decision').value||selected.size)&&!confirm('替换未保存的选择和草稿？')) return;
    clearDraft();
    parent=item.id;
    for (const link of item.evidence) if (link.now) selected.set(link.now.key,link.now);
    mode(false);
    message('请核对新版本，补选缺失或存在歧义的依据。原决定将保留。');
    $('decision').focus();
  },'primary'));
  panel.append(actions);
}
function closeSnapshot() {
  $('snapshot').close();
  $('archive').replaceChildren();
}
async function open(id) {
  if (busy) return;
  busy=true;
  try {
    const {item,board}=await api({action:'open',id});
    const archive=$('archive');
    archive.replaceChildren(el('h2',item.decision),el('time',stamp(item.created)+'  ·  不修改当前画布，不重放任务'));
    const cards=el('div',undefined,'frozen');
    for (const card of board?.cards||[]) {
      const cell=el('article');
      cell.style.gridColumn=`span ${card.width}`;
      cell.append(el('small',card.title||'人工批注'));
      if (card.type==='trend') {
        cell.append(el('strong',`${card.points.at(-1).value}${card.unit}`,'big'));
        const points=el('div',undefined,'points');
        const scale=Math.max(1,...card.points.map(p=>Math.abs(p.value)));
        for (const p of card.points) {
          const bar=el('i');
          bar.style.height=`${Math.max(2,Math.abs(p.value)/scale*55)}px`;
          bar.title=`${p.date} · ${p.value}${card.unit}`;
          points.append(bar);
        }
        cell.append(points);
      } else cell.append(el('pre',card.text??card.state??`${card.start} – ${card.end} 秒 · 仅位置`));
      cards.append(cell);
    }
    archive.append(cards,el('h3','已确认依据 · 历史原文'));
    for (const {before} of item.evidence) archive.append(el('span',origin(before),'origin'),el('pre',before.text));
    $('snapshot').showModal();
  } catch(error) {message(error.message);}
  finally {busy=false;saveState();}
}
function render() {
  if (!state) return;
  $('count').textContent=state.history.length;
  $('pending').textContent=`待复核 ${state.pending}`;
  $('pending').classList.toggle('warning',state.pending>0);
  const previous=$('project').value;
  $('project').replaceChildren(new Option('全部项目',''),...state.projects.map(p=>new Option(p,p)));
  $('project').value=previous;
  renderFacts();
  renderRecords();
}
async function refresh(command) {
  if (busy) {if(!command) queued=true;return;}
  busy=true;
  saveState();
  const checkKeys=[...selected.keys()];
  try {
    const data=await api(command);
    const changed=JSON.stringify(state)!==JSON.stringify(data);
    if (!state && query.focus && data.facts[0]?.key===query.focus) {
      selected.set(query.focus,data.facts[0]);
      window.history.replaceState(null,'',location.pathname);
    }
    state=data;
    if (!command) {
      for (const key of checkKeys) if (!data.valid.includes(key) && selected.delete(key))
        message('已移除发生变化或不可用的依据，请重新选择。');
      if (parent && !state.history.some(h=>h.id===parent && h.status!=='superseded')) {
        clearDraft();
        message('原决定已复核或已失效，复核草稿已清除。');
      }
      if (focused && !state.history.some(h=>h.evidence.some(e=>e.now?.key===focused))) {
        focused=null;
        message('引用已变化，请从最新资料重新追溯。');
      }
    }
    if ($('snapshot').open && !state.history.some(h=>h.id===active)) closeSnapshot();
    if (command?.action==='checkpoint') {
      clearDraft();
      showRecord(data.saved);
      message('已保存本地检查点。只读回看不会执行任务。');
    } else if (changed) render();
  } catch(error) {
    closeSnapshot();
    if (!command) {
      state=null;
      selected.clear();
      if (query.focus) query={};
      for (const id of ['facts','records','detail','basket','project']) $(id).replaceChildren();
    }
    message(error.message);
  } finally {
    busy=false;
    saveState();
    if (queued) {queued=false;refresh();}
  }
}
$('search').onsubmit=e=>{
  e.preventDefault();
  query={q:$('q').value,month:$('month').value,project:$('project').value};
  offset=0;
  refresh();
};
$('reset').onclick=()=>{
  $('q').value=$('month').value=$('project').value='';
  $('search').requestSubmit();
};
$('prev').onclick=()=>{offset=Math.max(offset-80,0);refresh();};
$('next').onclick=()=>{offset+=80;refresh();};
$('refresh').onclick=()=>refresh();
$('timeline').onclick=$('all').onclick=()=>{focused=null;$('filter').value='';mode(true);};
$('pending').onclick=()=>{focused=null;$('filter').value='';mode(true,true);};
$('explore').onclick=()=>mode(false);
$('filter').oninput=()=>{if(state) renderRecords();};
$('decision').oninput=saveState;
$('with-board').onchange=()=>{draftVersion=$('with-board').checked?state?.boardVersion:undefined;};
$('discard').onclick=()=>{clearDraft();message('');render();};
$('close').onclick=closeSnapshot;
$('snapshot').onclose=()=>$('archive').replaceChildren();
$('save').onclick=()=>refresh({action:'checkpoint',keys:[...selected.keys()],decision:$('decision').value,
  parent:parent||undefined,boardVersion:draftVersion,confirm:true});
mode(location.hash==='#timeline');
refresh();
setInterval(()=>{if(!document.hidden) refresh();},3500);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
