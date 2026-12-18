import {extensionView} from './extension-view.js';
const $=id=>document.getElementById(id);
const labels={note:'本地笔记',extension:'扩展能力',document:'文档',trend:'指标',media:'引用片段',task:'后台任务',unavailable:'引用失效'};
const phases={queued:'排队中',planning:'规划中',waiting:'等待审批',approved:'已批准',running:'执行中',
  declined:'正在拒绝',rejected:'已拒绝',completed:'已完成',failed:'失败',cancelled:'已取消',
  review:'待核对',expired:'审批已过期'};
let state,busy=false,editing,request;
const elements=new Map();
const modes={review:'项目复盘',brief:'汇报提纲',evidence:'证据优先',follow:'任务跟进'};
const viewNames={chart:'趋势图',table:'明细表',metric:'关键值',text:'正文',compact:'节选',timeline:'时间轴'};
let dragging,proposal,planning;
function editMode(mode) {
  if (state?.cards.length) sync({action:'arrange',mode});
  else $('feedback').textContent='先输入项目查询，或者添加资料后选择布局。';
}
function propose(title,message,items,command) {
  proposal={...command,version:state.version};
  $('proposal-title').textContent=title;
  $('explain').textContent=message;
  $('proposal-error').textContent='';
  $('proposed').replaceChildren(...items.map(item=>{
    if (typeof item==='string') return el('div',item);
    const node=el('div');
    node.style.gridColumn=`span ${item.width}`;
    const label=item.type==='document' && item.view==='timeline'?'时间轴':labels[item.type];
    node.append(el('small',`${label}  /  ${item.width} 列${item.locked?' · 已锁定':''}`),
      el('b',item.title||label));
    return node;
  }));
  $('proposal').showModal();
}
function review(card) {
  const next=card.replacement;
  const rows=next.type==='trend'?
    next.changes.map(p=>`${p.date}  ·  ${p.value}${next.unit}  /  第 ${p.line} 行\n${p.raw}`):[next.preview];
  const detail=next.type==='trend'?
    `最近 60 条中，${rows.length} 条新增或变化，${next.removed} 条旧记录不再匹配。`:'以下是新版前 600 字。';
  propose(`核对新版 · ${next.title}`,`${detail} 确认后只替换这张卡片的引用。版本 ${next.hash.slice(0,12)}`,
    rows,{action:'rebind',id:card.id,key:next.key,confirm:true});
}
function modeFor(text) {
  if (/汇报|简报|演示|brief/i.test(text)) return 'brief';
  if (/证据|原文|核验|evidence/i.test(text)) return 'evidence';
  if (/跟进|审批|任务|follow/i.test(text)) return 'follow';
  return 'review';
}
function headers() {
  const csrf=document.cookie.split(/;\s*/).find(s=>s.startsWith('autos_system_csrf='))?.split('=')[1];
  return {'Content-Type':'application/json','x-matrix-csrf':csrf||''};
}
async function compose(text) {
  if (!text || !state || busy) return;
  const mode=modeFor(text);
  if (/^(?:(?:切换到|改成|换成|生成|只看|打开)\s*)?(?:复盘|项目复盘|汇报|汇报提纲|简报|证据优先|原文|任务跟进|跟进|brief|review|evidence|follow)$/i.test(text)) {
    editMode(mode);
    return;
  }
  request?.abort();
  const turn=planning=new AbortController();
  $('generate').textContent='停止';
  $('feedback').textContent='正在核对授权来源…';
  try {
    const res=await fetch('/api/canvas',{method:'POST',headers:headers(),signal:AbortSignal.any([turn.signal,AbortSignal.timeout(45000)]),
      body:JSON.stringify({action:'ask',intent:text})});
    const data=await res.json();
    if (!res.ok) throw new Error(data.error);
    if (planning!==turn) return;
    const fresh=await fetch('/api/board',{cache:'no-store',signal:AbortSignal.any([turn.signal,AbortSignal.timeout(10000)])});
    if (!fresh.ok) throw new Error('未能核对来源');
    const board=await fresh.json();
    if (planning!==turn) return;
    render(board);
    const related=board.choices.filter(c=>c.related);
    if (!related.length) throw new Error('没有新的匹配来源。请调整项目名称，或直接切换已有卡片的布局。');
    $('feedback').textContent='';
    const keys=related.map(c=>c.key);
    const preview=await fetch('/api/board',{method:'POST',headers:headers(),signal:turn.signal,
      body:JSON.stringify({action:'preview',version:board.version,mode,keys})});
    const plan=await preview.json();
    if (planning!==turn) return;
    if (!preview.ok) throw new Error(plan.error);
    propose(`${modes[mode]} · ${related.length} 张新卡片`,
      `${plan.layoutSource==='model'?'模型排序':'本地规则'} · 保留固定位置和手工设置。加入完整来源，不继承查询的日期过滤。`,
      plan.items,{action:'compose',mode,keys,signature:plan.signature});
  } catch(error) {
    if (planning===turn) $('feedback').textContent=error.message;
  } finally {
    if (planning===turn) planning=null;
    if (!planning) $('generate').textContent='生成布局';
  }
}

function el(tag,text) {
  const node=document.createElement(tag);
  if (text!==undefined) node.textContent=text;
  return node;
}
function button(text,fn,disabled=false) {
  const node=el('button',text);
  node.onclick=fn;
  node.disabled=disabled;
  return node;
}
function edit(card) {
  editing={version:card?state.version:undefined,id:card?.id};
  $('body').value=card?.text||'';
  $('notice').textContent='';
  $('editor').showModal();
  $('body').focus();
}
function sparkline(points) {
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 380 110');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label',`${points[0].date} 至 ${points.at(-1).date} · ${points.length} 个观测值`);
  const values=points.map(p=>p.value);
  const min=Math.min(...values),range=Math.max(...values)-min;
  const coords=points.map((p,i)=>[10+(i/(points.length-1))*360,range?91-73*(p.value-min)/range:55]);
  const append=(tag,attrs)=>{
    const child=document.createElementNS(ns,tag);
    for (const [k,v] of Object.entries(attrs)) child.setAttribute(k,v);
    svg.append(child);
  };
  for (const y of [20,55,90]) append('line',{x1:10,x2:370,y1:y,y2:y,stroke:'#34556b','stroke-dasharray':'3 6'});
  append('polygon',{points:`10,104 ${coords.join(' ')} 370,104`,fill:'#6ce4ca',opacity:.095});
  append('polyline',{points:coords.join(' '),fill:'none',stroke:'#73ecd4','stroke-width':3});
  coords.forEach(([cx,cy],i)=>{
    if (i===coords.length-1) append('circle',{cx,cy,r:10,fill:'#6dfad4',opacity:.22});
    append('circle',{cx,cy,r:4,fill:'#a2ffe9'});
  });
  return svg;
}
function series(node,card) {
  const plot=el('div'),evidence=el('pre');
  function trace(point) {
    const link=el('a','关联此行 →');
    link.href='/history.html#fact='+point.evidenceKey;
    link.className='trace-link';
    const watch=el('a','持续关注 · 最新值');
    watch.href='/goals.html#watch='+card.points.at(-1).evidenceKey;
    watch.className='watch-link';
    evidence.replaceChildren(link,watch,`${card.source} · 第 ${point.line} 行　 /　${point.raw}`);
  }
  plot.className='series';
  const values=card.points.map(p=>p.value);
  const latest=card.points.at(-1);
  if (card.view==='table') {
    const table=el('div');
    table.className='data-table';
    for (const p of card.points) {
      const row=button('',()=>trace(p));
      row.append(el('span',p.date),el('b',`${p.value}${card.unit}`),el('span',`第 ${p.line} 行`));
      table.append(row);
    }
    node.append(table,evidence);
    table.lastElementChild.click();
    return;
  }
  if (card.view==='metric') {
    const value=el('strong',`${latest.value}${card.unit}`);
    value.className='big-value';
    const details=el('details');
    trace(latest);
    details.append(el('summary',`${latest.date} · 最新值 · 查看依据`),evidence);
    const row=el('div');
    row.className='highlight';
    row.append(value);
    if (values.length>1) row.append(sparkline(card.points));
    node.append(row,details);
    return;
  }
  const scale=Math.max(1,...values.map(Math.abs));
  for (const point of card.points) {
    const control=button('',()=>{
      for (const other of plot.children) other.setAttribute('aria-pressed',String(other===control));
      trace(point);
    });
    const bar=el('i');
    bar.style.height=`${Math.max(2,Math.abs(point.value)/scale*82)}px`;
    control.append(el('b',`${point.value}${card.unit}`),bar,el('span',point.date));
    plot.append(control);
  }
  plot.title=`最近 ${values.length} / ${card.total} 条 · 柱高为绝对值，点击核对原文`;
  evidence.className='trace';
  node.append(plot,evidence);
  plot.lastElementChild.click();
  requestAnimationFrame(()=>{plot.scrollLeft=plot.scrollWidth;});
}
function media(node,card) {
  const player=el(card.kind==='image'?'img':card.kind);
  const query=new URLSearchParams({id:card.idRef,hash:card.hash});
  player.src='/api/canvas/media?'+query;
  if (card.kind==='image') player.alt=card.title;
  else {
    player.controls=true;
    player.preload='metadata';
    player.onloadedmetadata=()=>{player.currentTime=card.start;};
    player.onplay=()=>{
      if (player.currentTime<card.start || player.currentTime>=card.end) player.currentTime=card.start;
    };
    player.ontimeupdate=()=>{
      if (card.end>card.start && player.currentTime>=card.end && !player.paused) player.pause();
    };
    node.append(el('p',`引用区间 ${card.start} – ${card.end} 秒`));
  }
  node.append(player);
  if (card.speech) node.append(el('p',`同期转写 · ${card.speech}`));
}
function dispose(node) {
  for (const player of node.querySelectorAll('video,audio,img')) {
    player.pause?.();
    player.removeAttribute('src');
    player.load?.();
  }
  node.remove();
}
function picker(name,choices,selected,onChange) {
  const select=el('select');
  select.setAttribute('aria-label',name);
  for (const [value,label] of choices) {
    const option=el('option',label);
    option.value=value;
    option.selected=String(selected)===String(value);
    select.append(option);
  }
  select.onchange=()=>onChange(select.value);
  return select;
}
function controls(node,card,index,count) {
  node.style.setProperty('--span',card.width||6);
  const bar=node.querySelector('.bar');
  const id=card.id;
  const grip=el('span','⠿');
  grip.className='grip';
  grip.title='拖到另一张卡片以调整顺序';
  grip.draggable=true;
  grip.ondragstart=e=>{
    dragging={id,version:state.version};
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain',id);
    node.classList.add('dragging');
  };
  grip.ondragend=()=>{
    dragging=null;
    document.querySelectorAll('.over,.dragging').forEach(el=>el.classList.remove('over','dragging'));
  };
  node.ondragover=e=>{
    if (!dragging || dragging.id===id) return;
    e.preventDefault();
    node.classList.add('over');
  };
  node.ondragleave=e=>{if(!node.contains(e.relatedTarget)) node.classList.remove('over');};
  node.ondrop=e=>{
    e.preventDefault();
    if (dragging && dragging.id!==id) sync({...dragging,action:'place',target:id});
    grip.ondragend();
  };
  const move=delta=>sync({action:'move',id,delta});
  bar.replaceChildren(grip,el('small',labels[card.type]));
  if (card.type!=='unavailable') {
    const variants=card.type==='trend'?['chart','table','metric']:
      card.events?.length?['text','compact','timeline']:['document','note'].includes(card.type)?['text','compact']:[];
    if (variants.length) bar.append(picker('视图',variants.map(k=>[k,viewNames[k]]),card.view,
      view=>sync({action:'style',id,view})));
    bar.append(picker('卡片宽度',[[4,'1/3'],[6,'1/2'],[8,'2/3'],[12,'整行'],['auto','自动']],card.width,
      value=>sync({action:'style',id,width:value==='auto'?null:Number(value)})));
    const lock=button(card.locked?'已锁定':'锁定',()=>sync({action:'lock',id}));
    lock.title='自动编排时保持所在位置';
    lock.setAttribute('aria-pressed',String(card.locked));
    bar.append(lock);
  }
  bar.append(button('上移',()=>move(-1),index===0),button('下移',()=>move(1),index===count-1),button('移除',()=>{
    if (card.type!=='note'||confirm('永久移除这份本地笔记？')) sync({action:'remove',id});
  }));
}
function renderCard(card) {
  const node=el('article'),bar=el('div');
  node.dataset.type=card.type;
  node.dataset.id=card.id;
  bar.className='bar';
  node.append(bar);
  if (card.title) node.append(el('h2',card.title));
  if (card.type==='trend') series(node,card);
  if (card.type==='media') media(node,card);
  if (card.type==='extension') node.append(extensionView(card));
  if (card.view==='timeline' && card.events?.length) {
    const timeline=el('ol');
    timeline.className='timeline';
    for (const event of card.events) {
      const item=el('li');
      item.append(el('time',event.date),event.label);
      item.title=`第 ${event.line} 行`;
      timeline.append(item);
    }
    const source=el('details');
    source.append(el('summary','核对正文 · '+card.hash.slice(0,10)),el('pre',card.text));
    node.append(timeline,source);
  } else if (['document','note'].includes(card.type)) {
    const compact=card.view==='compact';
    const preview=compact && card.text.length>140?card.text.slice(0,140)+'…':card.text;
    if (card.type==='note') {
      const label=el('small','REVIEW NOTE  /  人工批注');
      label.className='note-label';
      node.append(label);
    }
    node.append(el('pre',preview));
    if (card.type==='document') node.append(el('p',`${card.truncated?'前 3000 字 · ':''}版本 ${card.hash.slice(0,12)}`));
    else node.append(button('编辑',()=>edit(card)));
  }
  if (card.type==='unavailable') {
    if (card.replacement) {
      node.append(el('h2',card.replacement.title),el('p','来源已更新。原卡片内容已隐藏，确认后才会替换。'),
        button('核对新版',()=>review(card)));
    } else node.append(el('p','来源已变化、取消引用或暂不可用。请核对资料后重新添加。'));
  }
  if (card.type==='task') {
    const link=el('a','前往任务中心核对 →');
    link.href='/tasks.html#'+new URLSearchParams({job:card.job});
    node.append(el('strong',phases[card.state]||card.state),
      el('p',`预算上限 ¥${card.cap} · ${card.job.slice(0,8)}`),link);
  }
  return node;
}
function choices() {
  const query=$('search').value.trim().toLowerCase();
  const related=state?.choices.filter(item=>item.related)||[];
  const collect=$('collect');
  collect.hidden=!related.length || !!query;
  collect.textContent=`加入当前查询来源 · ${related.length}`;
  collect.onclick=()=>{
    const list=related.map(c=>`${labels[c.type]} · ${c.title}`).join('\n');
    if (confirm(`引用以下来源，保留当前版本。文档和指标按来源添加，不沿用查询的时间筛选。\n\n${list}`))
      sync({action:'collect',keys:related.map(c=>c.key)});
  };
  const list=$('choices');
  list.replaceChildren();
  const groups=Object.groupBy(state?.choices||[],item=>item.type);
  for (const type of ['trend','document','media','task','extension']) {
    const hits=groups[type]?.filter(c=>c.title.toLowerCase().includes(query));
    if (!hits?.length) continue;
    list.append(el('h3',`${labels[type]} · ${hits.length}`));
    for (const c of hits.sort((a,b)=>Number(b.related)-Number(a.related)).slice(0,50)) {
      const add=button(c.title,()=>sync({action:'add',key:c.key}));
      if (c.related) add.className='related';
      add.dataset.type=c.type;
      list.append(add);
    }
    if (hits.length>50) list.append(el('p','仅显示前 50 项，请输入关键词筛选。'));
  }
  if (!list.childElementCount) list.append(el('p','暂无其他匹配资料。'));
}
function render(next) {
  const cards=next?.cards||[];
  const keys=new Set(cards.map(c=>c.id));
  for (const [id,entry] of elements) {
    if (!keys.has(id)) { dispose(entry.node); elements.delete(id); }
  }
  cards.forEach((card,index)=>{
    const {width,locked,...content}=card;
    const fingerprint=JSON.stringify(content);
    const layout=JSON.stringify([width,locked,index,cards.length]);
    const old=elements.get(card.id);
    const reuse=old?.fingerprint===fingerprint;
    if (old && !reuse) dispose(old.node);
    const node=reuse?old.node:renderCard(card);
    if (!reuse || old.layout!==layout) controls(node,card,index,cards.length);
    const grid=$('cards'),before=grid.children[index]||null;
    if (before!==node) {
      if (node.isConnected && grid.moveBefore) grid.moveBefore(node,before);
      else grid.insertBefore(node,before);
    }
    elements.set(card.id,{node,fingerprint,layout});
  });
  const updateList=JSON.stringify(state?.choices)!==JSON.stringify(next?.choices);
  state=next;
  if (updateList) choices();
  $('empty').hidden=!next||!!cards.length;
  $('queue').hidden=!next?.craft;
  $('new').disabled=!next;
  $('undo').disabled=!next?.canUndo;
  $('template').disabled=!cards.length;
  $('apply').hidden=$('forget').hidden=!next?.template;
  $('present').disabled=!cards.length;
  $('stage-mode').textContent=modes[next?.mode]||'';
  for (const btn of document.querySelectorAll('[data-mode]')) btn.setAttribute('aria-pressed',String(btn.dataset.mode===next?.mode));
  if (proposal && (!next || next.version!==proposal.version ||
    (proposal.action==='rebind' && !cards.some(c=>c.id===proposal.id && c.replacement?.key===proposal.key)) ||
    (proposal.action==='compose' && proposal.keys.some(key=>!next.choices.some(c=>c.related && c.key===key))))) {
    $('proposal').close();
    $('feedback').textContent='来源或布局发生变化，请重新核对。';
  }
  document.body.classList.toggle('offline',!next);
  if (next) $('status').textContent=`${cards.length} / 24 张卡片 · 本地版本 ${next.version} · 引用按当前授权核验`;
}
async function sync(command) {
  if (busy || (!command && (request||planning||dragging))) return;
  if (command) {
    stopPlanning();
    busy=true;
    request?.abort();
    $('feedback').textContent='';
  }
  const controller=request=new AbortController();
  try {
    const res=await fetch('/api/board',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),
      ...(command?{method:'POST',headers:headers(),
        body:JSON.stringify({...command,version:command.version??state?.version})}:{})});
    const data=await res.json();
    if (request!==controller) return;
    if (!res.ok) {
      if (res.status===409) {
        ($('editor').open?$('notice'):$('proposal').open?$('proposal-error'):$('feedback')).textContent=data.error;
        if (state) render(state);
        return;
      }
      throw new Error('unavailable');
    }
    if (command && command===proposal) $('proposal').close();
    if (!$('proposal').open) proposal=null;
    render(data);
    if (command) $('feedback').textContent=({
      compose:'布局已生成 · 点击图表可核对原始行',rebind:'已更新当前引用，其他卡片保持不变',
      template:'已记住布局，不保存来源和笔记正文',apply:'已按卡片类型套用布局',
      undo:'已恢复上一次布局',arrange:'已应用布局 · '+modes[data.mode]
    })[command.action]||'';
    if (command?.action==='note') $('editor').close();
  } catch {
    if (request!==controller) return;
    render(null);
    $('status').textContent='无法核验资料，已隐藏卡片。请检查统一工作区服务并刷新。';
    if ($('editor').open) $('notice').textContent='保存未确认，请保留草稿并刷新核对。';
  } finally {
    if (request===controller) request=null;
    if (command) busy=false;
  }
}
function stopPlanning() {
  if (!planning) return;
  planning.abort();
  planning=null;
  $('generate').textContent='生成布局';
  $('feedback').textContent='已停止等待，工作画布未更改。';
  fetch('/api/canvas',{method:'POST',headers:headers(),body:JSON.stringify({action:'stop'})}).catch(()=>{});
}
function present(enabled) {
  document.body.classList.toggle('presenting',enabled);
  $('stage').hidden=!enabled;
  window.scrollTo(0,0);
}
$('present').onclick=()=>present(true);
$('exit').onclick=()=>present(false);
document.addEventListener('keydown',event=>{
  if (event.key!=='Escape' || document.querySelector('dialog[open]')) return;
  if (planning) stopPlanning();
  else if (!$('stage').hidden) present(false);
});
$('proposal').onclose=()=>{proposal=null;$('proposed').replaceChildren();$('proposal-title').textContent='';};
$('accept').onclick=()=>{if(proposal) sync(proposal);};
$('dismiss').onclick=()=>$('proposal').close();
$('compose').onsubmit=e=>{
  e.preventDefault();
  if (planning) stopPlanning();
  else compose($('intent').value.trim());
};
$('sample').onclick=()=>{
  $('intent').value=$('sample').textContent;
  $('compose').requestSubmit();
};
for (const btn of document.querySelectorAll('[data-mode]')) btn.onclick=()=>editMode(btn.dataset.mode);
$('template').onclick=()=>sync({action:'template'});
$('apply').onclick=()=>sync({action:'apply'});
$('forget').onclick=()=>sync({action:'forget-template'});
$('undo').onclick=()=>sync({action:'undo'});
$('new').onclick=()=>edit();
$('cancel').onclick=()=>$('editor').close();
$('editor').onclose=()=>{editing=null;$('body').value='';};
$('save').onclick=()=>sync({...editing,action:'note',text:$('body').value,confirm:true});
$('search').oninput=choices;
$('reload').onclick=()=>sync();
document.addEventListener('visibilitychange',()=>{if (!document.hidden) sync();});
setInterval(()=>{if (!document.hidden) sync();},5000);
if (window.boardInbox) {
  window.boardInbox.receive(text=>{
    edit();
    $('body').value=text;
    $('notice').textContent='来自桌面临时选区，尚未保存。';
  });
  document.documentElement.dataset.autosBoard='ready';
}
sync();
