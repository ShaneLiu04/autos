import {parseGoal} from './goal-intent.js';
const $=id=>document.getElementById(id);
const states={active:'跟踪中',waiting:'待审核',paused:'已暂停',expired:'已到期',exhausted:'次数已用完',blocked:'待核对来源'};
const operators={gt:'高于',lt:'低于'};
const stamp=ms=>new Date(ms).toLocaleString('sv-SE');
const title=s=>s?`${s.project||s.file} · ${s.metric}`:'来源不可用';
let state,current,editing,approval,sourceHash,loading=false,sending=false,autoPreview=false,revision,epoch=0;
function el(tag,text,cls) {
  const n=document.createElement(tag);
  n.textContent=text||'';
  if (cls) n.className=cls;
  return n;
}
function btn(label,onclick,cls) {
  const b=el('button',label,cls);
  b.onclick=onclick;
  return b;
}
function say(text) { $('message').textContent=text; }
function openIntent() {
  const params=new URLSearchParams(location.hash.slice(1));
  const text=params.get('intent')||'';
  const watch=params.get('watch');
  if (location.hash) window.history.replaceState(null,'',location.pathname);
  if (watch) {
    if (state) fromBoard(watch);
    else autoPreview=watch;
    return;
  }
  if (/^(?:持续意图|打开持续意图|待审草稿|goals|open goals)[。.!！]?$/i.test(text)||!text) return;
  $('intent').value=text.slice(0,240);
  if (state) preview(true);
  else autoPreview=true;
}
function fromBoard(evidence) {
  const item=state.series.find(s=>s.evidence===evidence);
  if (!item) return say('画布来源已变化或最新值不唯一，请重新核对。');
  preview(false,state.goals.find(g=>g.key===item.key)||{key:item.key});
  $('reason').textContent='来自工作画布 · 只跟踪此序列的最新一期，不会跟踪选中的历史行。';
}
function source() { return state?.series.find(s=>s.key===$('series').value); }
function baseline() {
  const s=source();
  revision=state.goals.find(g=>s && g.key===s.key);
  sourceHash=s?.hash;
  $('baseline').textContent=s?`${s.date} · 最新值 ${s.value} ${s.unit} · 第 ${s.line} 行 · ${s.hash.slice(0,10)}`:'请选择来源';
  $('unit').textContent=s?.unit||'';
  $('start').disabled=!s;
  $('start').textContent=revision?'确认修改跟踪条件':'确认并开始跟踪';
  for (const id of ['days','budget','notify']) $(id).disabled=!!revision;
  if (revision) {
    $('days').value=revision.days;
    $('budget').value=revision.budget;
    $('notify').checked=revision.notify;
    $('baseline').textContent+=` · 调整现有目标，不重置期限和已用次数`;
  }
}
function preview(parse,selected) {
  if (!state?.series.length) return say('尚未找到可用的带日期数值列，请在授权工作区添加项目测试表。');
  let spec=selected || (parse?parseGoal($('intent').value,state.series):null);
  const correction=parse && /^(?:改为|改成|阈值改为|actually)\s*(\d+(?:\.\d+)?)\s*(\S*)$/i.exec($('intent').value.trim());
  const target=state.goals.find(g=>g.id===current);
  if (correction && target?.point && (!correction[2]||correction[2].replace(/^毫秒$/,'ms')===target.point.unit))
    spec={key:target.key,op:target.op,limit:Number(correction[1])};
  $('series').replaceChildren(new Option('请选择一条指标',''),...state.series.map(
    s=>new Option(`${title(s)} (${s.unit||'数值'}) / ${s.file}`,s.key)));
  $('series').value=spec?.key||'';
  $('series').disabled=!!selected || !!(correction&&spec);
  $('op').value=spec?.op||'gt';
  $('limit').value=spec?.limit??'';
  $('notify').checked=false;
  $('reason').textContent=spec?'已用本地规则匹配，确认前不会启动。':
    parse?'未唯一匹配。请手动核对指标、单位和条件，不会执行其他操作。':'目标绑定当前来源、项目、指标和单位。';
  baseline();
  if (!$('setup').open) $('setup').showModal();
}
function preferences(goal) {
  editing=goal?.id;
  $('personal').hidden=$('remember').hidden=!goal;
  const memory=state.memories.find(m=>m.key===goal?.key);
  $('scope').textContent=goal?title(goal.point):'';
  $('style').value=memory?.style||'summary';
  $('instruction').value=memory?.instruction||'';
  $('memory-list').replaceChildren();
  if (!state.memories.length && !goal) $('memory-list').append(el('p','还没有偏好。在目标上选择「记住偏好」开始。'));
  for (const m of state.memories.filter(m=>!goal||m.key===goal.key)) {
    const s=state.series.find(item=>item.key===m.key);
    const row=el('div',null,'memory');
    const head=el('div',null,'row');
    head.append(el('b',title(s)),btn(m.enabled===false?'启用':'停用',()=>send({
      action:'toggle',key:m.key,enabled:m.enabled===false,confirm:true
    })),btn('忘记',()=>{
      if (confirm('删除这条偏好并重新核对待审草稿？')) send({action:'forget',key:m.key,confirm:true});
    }));
    row.append(head,el('p',`${s?.file||''} · ${m.style==='summary'?'结论在前':'证据在前'} · ${stamp(m.time)}`),
      el('div',m.instruction||'使用默认建议'));
    $('memory-list').append(row);
  }
  $('export').disabled=!state.memories.length;
  $('prefs').showModal();
}
function review(g) {
  approval={action:'approve',id:g.id,draft:g.draft.id,confirm:true};
  $('decision').value='';
  $('copy').textContent=g.draft.text;
  $('approval').showModal();
}
async function lineage(point,node) {
  const link=el('a','核对证据与历史决定 →');
  link.href=`/history.html#fact=${point.evidence}`;
  node.append(link);
  try {
    const res=await fetch(`/api/history?focus=${point.evidence}`,{cache:'no-store'});
    if (!res.ok||!node.isConnected) return;
    const {history}=await res.json();
    if (history.length && node.isConnected) node.prepend(el('span',`已关联 ${history.length} 条决定 · ${history[0].decision}`));
  } catch { /* Evidence links remain usable even when the lookup was interrupted. */ }
}
function render() {
  const list=$('goals'),body=$('detail');
  list.replaceChildren();
  body.replaceChildren();
  $('status').textContent=`${state.goals.length} 个目标 · ${state.pending} 份草稿待审核`;
  $('memories').textContent=`个人记忆 · ${state.memories.length}`;
  const goals=state.goals.slice().sort((a,b)=>Number(!!b.draft)-Number(!!a.draft));
  if (!goals.length) {
    body.append(el('small','LOCAL SERVICE  /  由本机服务持续检查'),
      el('h2','把一次请求，交给后台持续跟踪'),
      el('p','选择项目指标和阈值。数值越界时，服务生成带出处的复核报告，等待你决定是否写入工作画布。'));
    for (const point of state.series.slice(0,4)) {
      body.append(btn(`${title(point)} · ${point.value}${point.unit}`,()=>{
        preview(false);
        $('series').value=point.key;
        baseline();
      }));
    }
    list.append(el('p','暂无目标。只有你确认的条件才会触发。'));
    return;
  }
  const g=goals.find(item=>item.id===current)||goals[0];
  current=g.id;
  for (const item of goals) {
    const pick=btn('',()=>{current=item.id;render();});
    pick.setAttribute('aria-pressed',String(g===item));
    pick.append(el('small',states[item.state],item.draft?'warning':''),el('b',title(item.point)),
      el('span',item.point?`${operators[item.op]} ${item.limit} ${item.point.unit} · 已触发 ${item.used}/${item.budget}`:'未读取内容'));
    list.append(pick);
  }
  const top=el('div',null,'row'),point=g.point;
  top.append(el('h2',title(point)),el('small',states[g.state],g.draft?'warning pill':'pill'));
  if (point) {
    if (g.state==='paused') top.append(btn('恢复',()=>send({action:'resume',id:g.id})));
    if (['active','waiting'].includes(g.state)) top.append(btn('暂停',()=>send({action:'pause',id:g.id})));
    if (g.used<g.budget) top.append(btn('调整条件',()=>preview(false,g)));
    top.append(btn('记住偏好',()=>preferences(g)));
  }
  top.append(btn('停止',()=>{
    if(confirm('停止目标并删除待审草稿？已确认的笔记和单独保存的偏好将保留。')) send({action:'stop',id:g.id,confirm:true});
  }));
  body.append(top);
  if (!point) {
    body.append(el('p',g.state==='expired'?'已到期。停止并重新确认目标后才能继续。':'无法唯一核对最新值，暂停生成报告。请检查数据、授权或单位。'));
    return;
  }
  const signals=el('div',null,'signals');
  const previous=g.trail?.at(-2);
  for (const [name,value] of [[`观测值 / ${point.date}`,`${previous?previous.value+' → ':''}${point.value} ${point.unit}`],
    ['触发条件',`${operators[g.op]} ${g.limit} ${point.unit}`],['已用次数 / 上限',`${g.used} / ${g.budget} 次`]]) {
    const cell=el('div');
    cell.append(el('span',name),el('strong',value,g.draft&&name.startsWith('观测')?'warning':''));
    signals.append(cell);
  }
  body.append(signals);
  const memory=state.memories.find(m=>m.key===g.key && m.enabled!==false);
  const info=el('small',memory?`个人记忆 · ${memory.style==='evidence'?'证据在前':'结论在前'} · ${memory.instruction||'默认建议'}`:'本地规则 · 未应用个人记忆');
  body.append(info);
  if (g.draft) {
    const report=el('pre',g.draft.text);
    report.id='report';
    const evidence=el('div',null,'lineage');
    const actions=el('div',null,'row');
    actions.append(el('time','草稿生成于 '+stamp(g.draft.time)),
      btn('拒绝',()=>send({action:'reject',id:g.id,draft:g.draft.id})),btn('审核并加入画布',()=>review(g),'primary'));
    body.append(report,evidence,actions);
    lineage(point,evidence);
  } else {
    body.append(el('p',g.events[0].event),el('pre',`${point.file} · 第 ${point.line} 行\n${point.raw}`));
    const link=el('a','打开工作画布 →');
    link.href='/board.html';
    body.append(link);
  }
  const log=el('details');
  log.append(el('summary',`执行记录 · ${stamp(g.until)} 到期 · ${g.notify?'已请求桌面通知':'仅在本地收件箱提醒'}`));
  for (const event of g.events) log.append(el('p',`${stamp(event.time)}　${event.event}`));
  for (const observation of [...(g.trail||[])].reverse()) log.append(el('p',
    `${stamp(observation.time)}　观测 ${observation.value} ${point.unit} · ${observation.date} · ${observation.hash.slice(0,10)}`));
  body.append(log);
}
function closeDialogs() {
  document.querySelectorAll('dialog[open]').forEach(d=>d.close());
  $('copy').textContent=$('instruction').value=$('decision').value='';
  $('series').replaceChildren();
  $('scope').textContent=$('baseline').textContent='';
  $('memory-list').replaceChildren();
  approval=editing=null;
}
async function sync(body) {
  if (sending||(!body&&loading)) return;
  const ticket=++epoch;
  if (body) {sending=true;say('');}
  else loading=true;
  try {
    const token=document.cookie.split(/;\s*/).find(c=>c.startsWith('autos_system_csrf='))?.split('=')[1];
    const res=await fetch('/api/goals',{signal:AbortSignal.timeout(9000),cache:'no-store',...(body?{
      method:'POST',headers:{'Content-Type':'application/json','x-matrix-csrf':token||''},body:JSON.stringify(body)}:{})});
    const data=await res.json();
    if (ticket!==epoch) return;
    if (!res.ok) throw new Error(data.error||'目标服务不可用');
    const changed=JSON.stringify(data)!==JSON.stringify(state);
    if (body || (state && changed && document.querySelector('dialog[open]'))) {
      closeDialogs();
      if (!body) say('数据或偏好发生变化，请重新核对。');
    }
    state=data;
    document.body.classList.remove('offline');
    if (body?.action==='create') current=data.goals[0].id;
    if (body?.action==='approve') say(body.decision?'复核稿已加入工作画布，决定和依据已保存到时间线。':'已确认并加入工作画布。目标不会自动执行发布。');
    if (body?.action==='remember') say('偏好已保存，只影响所选来源与指标。');
    if (changed||body) render();
    if (autoPreview) {
      const start=autoPreview;
      autoPreview=false;
      if (start===true) preview(true);
      else fromBoard(start);
    }
  } catch (error) {
    if (ticket!==epoch) return;
    closeDialogs();
    say(error.message);
    if (!body) {
      state=null;
      $('detail').replaceChildren();
      $('goals').replaceChildren();
      $('status').textContent='暂时无法核对来源';
      document.body.classList.add('offline');
    }
  } finally {if (body) sending=false;else loading=false;}
}
const send=body=>sync(body);
$('command').onsubmit=e=>{e.preventDefault();preview(true);};
$('manual').onclick=()=>preview(false);
$('series').onchange=baseline;
$('start').onclick=()=>{
  if (!$('limit').reportValidity()||!$('budget').reportValidity()||!source()) return;
  if (revision) return send({action:'revise',id:revision.id,revision:revision.revision,sourceHash,
    op:$('op').value,limit:$('limit').valueAsNumber,confirm:true});
  send({action:'create',key:source().key,sourceHash,op:$('op').value,limit:$('limit').valueAsNumber,
    days:Number($('days').value),budget:$('budget').valueAsNumber,notify:$('notify').checked,confirm:true});
};
$('memories').onclick=()=>{if(state) preferences();};
$('remember').onclick=()=>send({action:'remember',id:editing,style:$('style').value,instruction:$('instruction').value,confirm:true});
$('export').onclick=()=>{
  const link=el('a');
  link.download='AutOS-goal-memory.json';
  link.href=URL.createObjectURL(new Blob([JSON.stringify(state.memories,null,2)],{type:'application/json'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
$('publish').onclick=()=>{if (approval) send({...approval,decision:$('decision').value.trim()||undefined});};
document.querySelectorAll('dialog').forEach(dialog=>dialog.oncancel=closeDialogs);
for (const id of ['cancel','close','back']) $(id).onclick=closeDialogs;
$('refresh').onclick=()=>sync();
window.addEventListener('hashchange',openIntent);
openIntent();
sync();
setInterval(()=>{if (!document.hidden) sync();},2500);
document.addEventListener('visibilitychange',()=>{if (!document.hidden) sync();});
