import {extensionView} from './extension-view.js';
const $=id=>document.getElementById(id);
const status={disabled:'未授权',ready:'已授权',changed:'版本变化'};
const el=(tag,text)=>{const n=document.createElement(tag);n.textContent=text||'';return n;};
let state,busy=false,pending,selected,preview;
function button(title,fn,id,primary=false) {
  const b=el('button',title);
  b.onclick=fn;
  if(id) b.id=id;
  if(primary) b.className='primary';
  return b;
}
function explain(m) {
  const f=m.filter;
  const rule=['lines','speech'].includes(m.input)?`包含「${f.contains}」`:`${f.column} ${{lt:'<',gt:'>',eq:'='}[f.operator]} ${f.value}`;
  return `指令：${m.command}\n输入：${m.input} · ${rule}\n视图：${m.view} · ${m.trigger==='manual'?'手动执行':'失效提醒'}\n权限：仅读取用户确认的一个文件版本`;
}
function confirmAction(title,scope,body) {
  pending=body;
  $('question').textContent=title;
  $('scope').textContent=scope;
  $('confirm').showModal();
}
function install(manifest) {
  confirmAction(`安装 ${manifest.title}？`,`${manifest.id} · v${manifest.version} · API ${manifest.api}\n${explain(manifest)}\n\n安装不授予资料访问权。运行时不执行扩展脚本。`,
    {action:'install',manifest,confirm:true});
}
function render() {
  const menu=$('catalog'),surface=$('surface');
  menu.replaceChildren();
  surface.replaceChildren();
  if (!state) return;
  const current=state.extensions.find(e=>e.id===selected)||state.extensions[0];
  if (!current) {
    menu.append(el('p','暂无已安装的能力。'));
    surface.append(el('small','LOCAL FIRST'),el('h2','用一份声明，接入一种工作能力'),
      el('p','导入本地 .autos.json，或选择「试用示例包」。检查检索质量的示例会找出首条命中率低于 75% 的记录，并标出来源行。'),
      el('pre','01　检查声明和版本\n02　选择一个已授权的本地文件\n03　预览结果，确认后加入工作画布'));
    return;
  }
  const {manifest:m,id,revision,source,pinned}=current;
  selected=id;
  for (const entry of state.extensions) {
    const item=button(`${entry.manifest.title} · ${status[entry.status]}`,()=>{selected=entry.id;preview=null;render();});
    item.setAttribute('aria-pressed',String(entry===current));
    menu.append(item);
  }
  const command=(action,extra)=>({action,id,revision,...extra});
  const top=el('div');
  top.className='row';
  top.append(el('h2',m.title),el('small',m.id+' · '+m.version),
    button('卸载',()=>confirmAction('卸载能力？','删除能力声明并撤销权限。已有画布引用将失效。',command('uninstall',{confirm:true})),'uninstall'));
  surface.append(top,el('pre',explain(m)));
  if (current.status!=='ready') {
    if (current.status==='changed') surface.append(el('p','资料已变化，原授权已失效。请重新核对版本。'));
    const picker=el('select');
    picker.id='source';
    picker.setAttribute('aria-label','选择资料');
    const options=state.sources.filter(s=>m.input==='lines'?s.ext!=='speech':s.ext===m.input);
    if (!options.length) surface.append(el('p',m.input==='speech'?'暂无本地转写。请配置语音模型，等待媒体索引完成。':'暂无匹配格式的资料。'));
    picker.append(new Option('选择一个已索引文件',''),...options.map(s=>new Option(s.name,s.id)));
    const grant=button('核对并授权',()=>{
      const doc=options.find(s=>s.id===picker.value);
      if(doc) confirmAction('确认单一版本授权',`${m.title}\n${doc.name}\nSHA-256  ${doc.hash}\n\n文件变化后必须重新授权。`,
        command('grant',{source:doc.id,hash:doc.hash,confirm:true}));
    },'grant',true);
    grant.disabled=true;
    picker.onchange=()=>{grant.disabled=!picker.value;};
    surface.append(picker,grant);
    return;
  }
  const actions=el('div');
  actions.className='row';
  actions.append(el('span',`${source.name} · ${source.hash.slice(0,10)}`),
    button('撤销授权',()=>sync(command('revoke')),'revoke'),
    button('运行能力',()=>sync(command('run')),'run',true));
  surface.append(actions);
  if (preview?.id===id) {
    const output=extensionView(preview);
    output.id='output';
    surface.append(output);
    if (!pinned) surface.append(button('加入工作画布',()=>confirmAction('确认加入画布？',
      `以来源引用保存 ${m.title}，共 ${preview.total} 行。\n撤销权限或卸载后不再展示结果。`,
      command('pin',{token:preview.token,confirm:true})),'pin',true));
  }
  if (pinned) {
    const link=el('a','打开工作画布 →');
    link.href='/board.html';
    surface.append(link);
  }
}
async function sync(body) {
  if (busy) return;
  busy=true;
  try {
    const csrf=document.cookie.split(/;\s*/).find(v=>v.startsWith('autos_system_csrf='))?.split('=')[1];
    const res=await fetch('/api/extensions',{cache:'no-store',signal:AbortSignal.timeout(8000),...(body?{
      method:'POST',headers:{'Content-Type':'application/json','x-matrix-csrf':csrf||''},body:JSON.stringify(body)}:{})});
    const {preview:result,...next}=await res.json();
    if (!res.ok) throw new Error(next.error);
    if (body || JSON.stringify(next)!==JSON.stringify(state)) {
      if (!body && pending && pending.action!=='install') $('confirm').close();
      if (body?.action==='install') selected=body.manifest.id;
      state=next;
      preview=result;
      $('message').textContent=body?({install:'已安装，尚未授权',grant:'已绑定当前版本',revoke:'已撤销授权',
        uninstall:'已卸载',run:'本地执行完成',pin:'已加入工作画布'})[body.action]:'';
      render();
    }
  } catch(error) {
    if (!body) state=null;
    preview=null;
    $('message').textContent=error.message;
    render();
  } finally {busy=false;}
}
$('example').onclick=async()=>{
  try {install(await (await fetch('/quality.autos.json')).json());}
  catch {$('message').textContent='示例包不可用';}
};
$('import').onclick=()=>$('file').click();
$('file').onchange=async()=>{
  const file=$('file').files[0];
  $('file').value='';
  if (!file) return;
  try {
    if (file.size>16384) throw Error();
    install(JSON.parse(await file.text()));
  } catch {$('message').textContent='请选择 16 KiB 内的有效 JSON 能力包';}
};
$('accept').onclick=()=>{
  const action=pending;
  $('confirm').close();
  if (action) sync(action);
};
$('cancel').onclick=()=>$('confirm').close();
$('confirm').onclose=()=>{pending=null;$('scope').textContent='';};
async function route() {
  const params=new URLSearchParams(location.hash.slice(1));
  const intent=params.get('intent')?.replace(/^(?:运行能力[：:]|run extension:)/i,'').trim().replace(/[。.!！]$/,'');
  selected=params.get('id');
  if(location.hash) history.replaceState(null,'',location.pathname);
  await sync();
  if (!state || !intent || /^(能力中心|extensions|open extensions)$/i.test(intent)) return;
  const entry=state.extensions.find(e=>e.manifest.command.toLowerCase()===intent.toLowerCase());
  if (!entry) { $('message').textContent='没有匹配的已安装指令';return; }
  selected=entry.id;
  preview=null;
  render();
  if (entry.status==='ready') await sync({action:'run',id:entry.id,revision:entry.revision});
}
window.addEventListener('hashchange',route);
route();
setInterval(()=>{if (!document.hidden) sync();},3000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden) sync();});
