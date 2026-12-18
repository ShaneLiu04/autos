const $ = selector => document.querySelector(selector);
const labels = {
  queued:'排队中', planning:'生成计划', waiting:'等待人工审批', approved:'已批准', running:'正在核对',
  completed:'报告已交付', cancelled:'已取消', declined:'正在拒绝', rejected:'已拒绝',
  review:'待核对', failed:'执行失败', expired:'审批已过期'
};
const stages = ['queued','planning','waiting','approved','running','completed'];
const money = n => '¥'+n.toLocaleString('en-US');
let view, selected, last, polling = false, sending = false, key = crypto.randomUUID();
const linkedJob=new URLSearchParams(location.hash.slice(1)).get('job');
if (linkedJob) selected=linkedJob;
const approval = $('#approval');
let profile='matrix';
let pending, generation = 0;

function review({id,craftId,planRef,file,version,items,cap,steps}) {
  if (!planRef || sending || pending) return;
  pending = Object.freeze({action:'approve',id,craftId,planRef});
  $('#reference').textContent = `Craft ID  ${craftId}\n计划  ${planRef.slice(0,12)} · ${steps.length} 步`;
  $('#revision').textContent = `${file} · V${version}　/　${items.length} 项预算`;
  const rows = $('#items');
  rows.replaceChildren();
  for (const {name,amount} of items) rows.append(el('dt',name),el('dd',money(amount)));
  const total = items.reduce((sum,item)=>sum+item.amount,0);
  $('#summary').textContent = `合计 ${money(total)}　/　上限 ${money(cap)}`;
  approval.showModal();
  rows.scrollTop = 0;
}
function dismiss() {
  pending = null;
  approval.close();
}
approval.oncancel = dismiss;
$('#back').onclick = dismiss;
$('#confirm').onclick = () => {
  const decision = pending;
  dismiss();
  if (decision) send(decision);
};

function el(tag,text,id) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (id) item.id = id;
  return item;
}
function button(text,id,click) {
  const b = el('button',text,id);
  b.onclick = click;
  return b;
}

function audit(job) {
  $('#history pre').textContent = [
    job.craftId || job.id, '',
    ...job.events.map(e=>`${new Date(e.time).toLocaleTimeString('zh-CN',{hour12:false})}   ${labels[e.state]}  ${e.reason}`),
    '',...(job.trace || [])
  ].join('\n');
  $('#history').showModal();
}

function download(job) {
  const content = `${job.file} · V${job.version}\nCraft ID: ${job.craftId}\n\n${job.output}`;
  const link = el('a','');
  link.download = `AutOS-${job.id}.txt`;
  link.href = URL.createObjectURL(new Blob([content],{type:'text/plain;charset=utf-8'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1000);
}

function render(jobs) {
  const list = $('#jobs'), detail = $('#detail');
  list.replaceChildren();
  detail.replaceChildren();
  const job = jobs.find(j=>j.id===selected) || (linkedJob && selected===linkedJob?null:jobs[0]);
  if (pending && (job?.state!=='waiting' || job.id!==pending.id ||
      job.craftId!==pending.craftId || job.planRef!==pending.planRef)) dismiss();
  if (!job && !linkedJob) {
    detail.append(el('h2','让本地服务接手预算核对'),
      el('p','提交后可关闭窗口。重新打开任务中心，核对计划并决定是否执行。'),
      el('p','每次审批仅授权一个修订的项目名、金额和上限，不发送原文。'));
    return;
  }
  for (const j of jobs) {
    const pick = button(`${j.file} · V${j.version}　${money(j.cap)}`,null,()=>{
      selected = j.id;
      render(jobs);
    });
    pick.dataset.state = j.state;
    pick.setAttribute('aria-pressed',String(j===job));
    pick.append(el('span',`${labels[j.state]}　#${j.id.slice(0,8)}`));
    list.append(pick);
  }
  if (!job) {
    detail.append(el('h2','此任务当前不可用'),el('p','请检查来源授权，或从队列中选择其他任务。'));
    return;
  }
  const heading = el('div','');
  heading.className = 'heading';
  heading.append(el('h2',labels[job.state]), button('事件记录','audit',()=>audit(job)));
  const steps = el('div','');
  steps.className = 'steps';
  stages.forEach((stage,index)=>{
    const step = el('span',labels[stage]);
    if (job.events.some(e=>e.state===stage)) step.className = 'done';
    if (index===stages.indexOf(job.state)) step.className = 'now';
    steps.append(step);
  });
  detail.append(heading,el('div',job.craftId ? `Craft ID  ${job.craftId}` : `AutOS ID  ${job.id}`,'identity'),steps);
  const actions = el('div','');
  actions.className = 'actions';
  const decide = action => send({action,id:job.id,craftId:job.craftId});
  if (job.state==='waiting') {
    const plan = el('ol','');
    for (const step of job.steps) plan.append(el('li',step));
    detail.append(el('b',`${job.file} · V${job.version}　/　${money(job.cap)}　/　${job.steps.length} 步本地计划`),
      plan,el('p','仅核对预算，不回写文件、不联网。30 分钟内确认；拒绝将结束任务。'));
    const approve = button('查看授权范围','approve',()=>review(job));
    approve.disabled = !job.planRef;
    if (job.unavailable) detail.append(el('p',job.unavailable));
    actions.append(approve,button('拒绝','reject',()=>decide('reject')));
  } else if (job.state==='completed') {
    detail.append(el('pre',job.output,'output'));
    actions.append(button('下载报告','download',()=>download(job)));
  } else if (job.state==='queued') {
    actions.append(button('取消排队','cancel',()=>decide('cancel')));
  } else {
    const message = {rejected:'本次未授权，未传递预算数据，也未触发重新规划。',cancelled:'未启动执行器。',
      expired:'审批已失效，请重新提交。',review:'请先核对执行记录，系统不会自动重试。'};
    detail.append(el('p',job.events.at(-1).reason || message[job.state] || '本地服务独立运行，可安全关闭这个窗口。'));
  }
  detail.append(actions);
}

async function request(path,body) {
  const res = await fetch('/api/'+path,body ? {
    method:'POST',headers:{'content-type':'application/json',
      'x-matrix-csrf':document.cookie.split(/;\s*/).find(s=>s.startsWith(profile+'_csrf='))?.split('=')[1] || ''},
    body:JSON.stringify(body)
  } : {});
  profile=res.headers.get('x-autos-profile') || profile;
  if (profile==='autos_system') $('header a').href='/autos.html';
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

async function refresh() {
  if (polling || sending) return;
  polling = true;
  const current = generation;
  try {
    const {jobs} = await request('tasks');
    if (generation!==current) return;
    $('#health').textContent = '本地服务在线';
    const signature = JSON.stringify(jobs);
    if (last !== signature) {
      render(jobs);
      last = signature;
    }
  } catch (error) {
    if (generation!==current) return;
    dismiss();
    $('#health').textContent = '连接中断';
    $('#message').textContent = error.message;
  } finally {
    polling = false;
    if (generation!==current) refresh();
  }
}

async function send(body) {
  if (sending) return;
  sending = true;
  generation++;
  $('#message').textContent = '';
  try {
    const result = await request('tasks',body);
    selected = result.id;
    last = null;
    if (body.action==='submit') key = crypto.randomUUID();
  } catch (error) {
    $('#message').textContent = error.message;
  } finally {
    sending = false;
    refresh();
  }
}
$('.compose form').onsubmit = e => {
  e.preventDefault();
  if (view) send({action:'submit',key,file:view.file,version:view.version,cap:$('#cap').valueAsNumber});
};
$('#cap').oninput = () => { key = crypto.randomUUID(); };
try {
  const current = await request('workspace');
  view = current.view;
  $('#file').textContent = view ? `${view.file} · V${view.version}` : '请先在工作空间打开一份资料';
  $('#submit').disabled = !view || !current.craft;
  if (current.notice) $('#message').textContent = current.notice;
  await refresh();
  setInterval(refresh,500);
} catch (error) { $('#message').textContent = error.message; }
