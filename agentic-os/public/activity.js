const $=id=>document.getElementById(id);
const names={voice:'本地听写',vision:'前台图文核对',writing:'文稿生成',query:'意图检索',index:'媒体索引',match:'画面匹配',
  start:'开始',finish:'结束',yield:'让行',defer:'延后',resume:'恢复',reclaim:'回收后台进程',failed:'匹配失败',split:'分阶段加载语音模型',
  running:'运行中',resident:'进程驻留',released:'已释放',active:'跟踪中',paused:'已暂停',
  expired:'已过期',changed:'文档已变化，请重建'};
const clock=s=>`${String(Math.floor(s/60)).padStart(2,'0')}:${String(Math.floor(s%60)).padStart(2,'0')}`;
const el=(tag,text='',cls='')=>{
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
};
function button(label,fn,cls) {
  const b=el('button',label,cls);
  b.onclick=fn;
  return b;
}
let state,epoch=0,loading=false,sending=false,context;
function intent() {
  const text=new URLSearchParams(location.hash.slice(1)).get('intent')||'';
  if (location.hash) history.replaceState(null,'',location.pathname);
  const match=/^(?:订阅画面|发现画面)[：:]\s*(.+)$/.exec(text);
  context=match?.[1]||'';
  if (text==='算力调度' && !$('monitor').open) $('monitor').showModal();
  if (context && state) setup();
}
function setup() {
  if (!state?.documents.length) {
    $('message').textContent='需要至少一份已授权并完成索引的本地文档。';
    return;
  }
  $('query').value=context||'';
  context='';
  $('notify').checked=false;
  $('folder').replaceChildren(...state.folders.map(f=>new Option(f==='.'?'工作区根目录':f,f)));
  $('anchor').replaceChildren(...state.documents.map(f=>new Option(f.name,f.id)));
  if (!$('setup').open) $('setup').showModal();
}
function drawCompute({compute:c,workers:w,writer}) {
  $('front').textContent=c.foreground.map(t=>names[t]).join('、')||'空闲';
  $('back').textContent=c.waiting?'为前台让行':names[c.background]||(c.paused?'延后新任务':c.low?'内存不足':'等待新素材');
  $('front').parentElement.classList.toggle('running',!!c.foreground.length);
  $('back').parentElement.classList.toggle('running',!!c.background);
  $('yields').textContent=`让行 ${c.yields} · 回收 ${c.reclaims}`;
  $('device').textContent=`CPU · ${c.threads} 逻辑核心`;
  $('defer').textContent=c.paused?'恢复后台处理':'延后新媒体处理';
  $('usage').replaceChildren(el('p',`调度可用余量 ${c.freeMiB} MiB · 低于 384 MiB 时延后新任务`));
  if (writer) $('usage').append(el('p',`写作：${writer.busy?'生成中':writer.resident?'进程驻留':'未驻留'} · KV 复用 ${writer.reusedTokens} token`));
  if (w) {
    $('usage').append(el('p',`视觉权重 ${w.vision?'已发现':'缺失'} · 语音权重 ${w.asr?'已发现':'缺失'}`));
    for (const [role,proc] of [['检索',w.foreground],['索引',w.background]]) {
      const usage=proc.usage;
      $('usage').append(el('p',`${role}：${names[proc.state]}${usage?
        ` · 上次 CPU ${usage.cpuMs} ms · ${usage.provider||'未加载视觉图'}`:''}`));
    }
  }
  $('events').replaceChildren(...c.events.map(e=>el('div',`${new Date(e.at).toLocaleTimeString()}　${names[e.task]} · ${names[e.state]}`)));
}
function drawRules(rules) {
  $('rules').replaceChildren();
  if (!rules.length) $('rules').append(el('p','尚未订阅。新素材不会自动加入画布。'));
  for (const r of rules) {
    const card=el('div','','rule');
    card.append(el('small',names[r.state]),el('h3',r.query),el('p',`目录：${r.folder==='.'?'根目录':r.folder}`),
      el('p',`关联：${r.document||'来源不可用'}`),el('p',`到期：${new Date(r.expires).toLocaleDateString()}`));
    if (r.state==='active'||r.state==='paused') {
      const pause=r.state==='active';
      card.append(button(pause?'暂停':'恢复',()=>sync({action:pause?'pause':'resume',id:r.id,confirm:true})));
    }
    card.append(button('停止',()=>{
      if (confirm('停止本条订阅并清除候选记录？不会删除已批准的画布卡片。')) sync({action:'stop',id:r.id,confirm:true});
    }));
    $('rules').append(card);
  }
}
function drawMatches(data) {
  const list=$('matches');
  for (const player of list.querySelectorAll('video')) {
    player.pause();
    player.removeAttribute('src');
    player.load();
  }
  list.replaceChildren();
  $('heading').textContent=`待核对的发现 · ${data.pending.length}`;
  if (!data.pending.length) {
    const empty=el('div','','empty');
    empty.append(el('h3',data.rules.length?'等待授权目录中的新画面':'让新素材主动找到正在做的工作'),
      el('p','例如：有新的树林视频时，找出对应片段和同期语音，与采访提纲一起交给我审核。'));
    const steps=el('div','','steps');
    ['01  目录变更','02  画面匹配','03  核对原片','04  授权入板'].forEach(s=>steps.append(el('b',s)));
    empty.append(steps,el('p',data.workers?.vision?'主服务运行时，关闭页面仍会继续匹配。':'未发现本地视觉模型，请先准备媒体权重。'));
    list.append(empty);
  }
  for (const item of data.pending) {
    const card=el('article'),figure=el('figure'),evidence=el('div','','evidence'),detail=el('div');
    const range=item.kind==='image'?'图片':`${clock(item.start)} – ${clock(item.end)}`;
    const player=el(item.kind==='image'?'img':'video');
    player.src='/api/canvas/media?'+new URLSearchParams({id:item.mediaId,hash:item.hash});
    if (item.kind==='image') player.alt=item.source;
    else {
      player.controls=true;
      player.muted=true;
      player.onloadedmetadata=()=>{player.currentTime=item.start;};
      player.onplay=()=>{
        if (player.currentTime<item.start||player.currentTime>=item.end) player.currentTime=item.start;
      };
      player.ontimeupdate=()=>{
        if (!player.paused && player.currentTime>=item.end) player.pause();
      };
    }
    figure.append(player,el('figcaption',`${item.source} · ${range}`));
    detail.append(el('small','同期转写 · 仅时间重叠'),el('blockquote',item.text||'无可核验的同期转写'),
      el('small','目标文档 · '+item.document),el('pre',item.excerpt));
    evidence.append(figure,detail);
    const actions=el('div','','line');
    if (item.kind==='video') actions.append(button('回放片段',()=>{
      player.currentTime=item.start;
      player.play().catch(()=>{$('message').textContent='无法播放，请核对来源版本。';});
    }));
    else actions.append(el('span','仅添加引用，不改原件'));
    actions.append(button('忽略',()=>sync({action:'reject',id:item.id})),
      button('批准加入工作画布',()=>sync({action:'approve',id:item.id,confirm:true}),'primary'));
    card.append(el('h3',`${item.query}　/　${range}`),evidence,actions);
    list.append(card);
  }
}
function render(data) {
  const changed=key=>JSON.stringify(state?.[key])!==JSON.stringify(data[key]);
  drawCompute(data);
  if (changed('rules')) drawRules(data.rules);
  if (changed('pending')||changed('rules')||state?.workers?.vision!==data.workers?.vision) drawMatches(data);
  if ($('setup').open && (changed('documents')||changed('folders'))) {
    $('setup').close();
    $('message').textContent='可用资料发生变化，请重新选择。';
  }
  state=data;
  $('new').disabled=false;
  $('status').textContent=`${data.rules.length} 条订阅 · ${data.pending.length} 条待核对`;
  if (context && data.documents.length) setup();
}
async function sync(command) {
  if (sending||(!command&&loading)) return;
  const id=++epoch;
  if (command) {sending=true;$('message').replaceChildren();}
  else loading=true;
  try {
    const csrf=document.cookie.split(/;\s*/).find(v=>v.startsWith('autos_system_csrf='))?.split('=')[1];
    const res=await fetch('/api/activity',{cache:'no-store',signal:AbortSignal.timeout(15000),...(command?{
      method:'POST',headers:{'content-type':'application/json','x-matrix-csrf':csrf||''},body:JSON.stringify(command)}:{})});
    const data=await res.json();
    if (id!==epoch) return;
    if (!res.ok) throw new Error(data.error||'服务不可用');
    render(data);
    if (command?.action==='approve') {
      const link=el('a','文档和片段已就位 · 打开工作画布 →');
      link.href='/board.html';
      $('message').append(link);
    }
  } catch (err) {
    if (id!==epoch) return;
    $('message').textContent=err.message;
    state=null;
    $('status').textContent='请刷新以重新核验';
    $('new').disabled=true;
    $('setup').close();
    $('rules').replaceChildren();
    $('anchor').replaceChildren();
    $('folder').replaceChildren();
    drawMatches({pending:[],rules:[]});
  } finally {if(command) sending=false;else loading=false;}
}
$('new').onclick=setup;
$('cancel').onclick=()=>$('setup').close();
$('start').onclick=()=>{
  const doc=state.documents.find(d=>d.id===$('anchor').value);
  if (!doc||!$('query').value.trim()) return $('query').focus();
  $('setup').close();
  sync({action:'watch',id:doc.id,hash:doc.hash,folder:$('folder').value,query:$('query').value,
    notify:$('notify').checked,confirm:true});
};
$('resources').onclick=()=>$('monitor').showModal();
$('close').onclick=()=>$('monitor').close();
$('defer').onclick=()=>{if(state) sync({action:'defer',paused:!state.compute.paused});};
$('release').onclick=()=>sync({action:'release'});
$('refresh').onclick=()=>sync();
window.addEventListener('hashchange',intent);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) sync();});
intent();
sync();
setInterval(()=>{if (!document.hidden) sync();},1500);
