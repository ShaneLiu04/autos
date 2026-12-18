import {route} from './workspace-entry.js';
const $=id=>document.getElementById(id);
let en=false, current=null, loading=false;
const labels=[...document.querySelectorAll('[data-en]')].map(node=>[node,node.textContent]);
const t=(cn,english)=>en?english:cn;

function openIntent(raw) {
  const href=route(raw,current||{});
  if (href) location.assign(href);
}

function render() {
  if (!current) return;
  const {indexed,media,folders,pending,view,craft,writer,drafts}=current;
  $('status').textContent=current.ready?t('本地服务在线','Local service online'):t('正在建立索引','Indexing');
  $('summary').textContent=t(`${indexed} 份本地资料 · ${folders} 个语义目录 · ${media?.cues||0} 条语音转写`,
    `${indexed} indexed sources · ${folders} saved searches · ${media?.cues||0} speech cues`);
  $('drafts').textContent=t(`${drafts} 份文稿 · 逐段审阅并导出`,`${drafts} documents · review and export`);
  $('tasks').hidden=!craft;
  $('resume').hidden=!view;
  $('resume').querySelector('b').textContent=view || '';
  $('waiting').hidden=!pending;
  const count=current.goals?.pending||0;
  $('inbox').hidden=!count;
  $('discoveries').hidden=!current.discoveries;
  $('changed-extensions').hidden=!current.extensionNotices;
  $('changed-extensions').querySelector('b').textContent=t(`${current.extensionNotices} 项能力需要重新核对资料`,`${current.extensionNotices} sources need review`);
  $('discoveries').querySelector('b').textContent=t(`${current.discoveries} 条媒体候选等待核对`,`${current.discoveries} media matches to review`);
  $('inbox').querySelector('b').textContent=t(`${count} 份复核草稿等待审核`,`${count} drafts awaiting review`);
  $('waiting').querySelector('b').textContent=t(`${pending} 个任务正在等待你的决定`,`${pending} awaiting a decision`);
  $('capabilities').textContent=[
    writer || t('手工编辑','Manual editor'),
    media?.degraded?t(`${media.degraded} 项媒体降级`,`${media.degraded} media items degraded`):null,
    craft?'AutOS Craft':t('未接入任务引擎','Task engine not configured'),
    current.exports?t('目录已授权','Export grant active'):t('批量写入已关闭','Batch writes blocked')
  ].filter(Boolean).join('  /  ');
  const options=[
    [t('复盘星舟项目','Review Xingzhou'),'分析星舟项目进展'],
    [t('打开工作画布','Open work board'),'工作画布'],
    [t('持续意图','Open goals'),'持续意图'],
    [t('找回草稿','Open Studio'),'找回草稿']
  ];
  if (!current.projects?.includes('星舟')) options.shift();
  if (media?.scenes) options.push([t('树林里的视频说了什么','Find the forest scene'),'树林里的视频说了什么']);
  for (const ext of (current.extensions||[]).filter(e=>e.status==='ready').slice(0,3))
    options.push([ext.title,'运行能力：'+ext.command]);
  const menu=$('suggestions');
  if (menu.dataset.version===JSON.stringify(options)) return;
  menu.dataset.version=JSON.stringify(options);
  menu.replaceChildren(...options.map(([label,command])=>{
    const button=document.createElement('button');
    button.textContent=label;
    if (command.startsWith('运行能力：')) {
      button.className='extension-action';
      button.title=command;
    }
    button.onclick=()=>openIntent(command);
    return button;
  }));
}

$('language').onclick=()=>{
  en=!en;
  sessionStorage.setItem('autos-language',en?'en':'zh-CN');
  document.documentElement.lang=en?'en':'zh-CN';
  for (const [node,cn] of labels) node.textContent=t(cn,node.dataset.en);
  $('language').textContent=t('EN','中文');
  $('intent').placeholder=t('输入目标，或按 Ctrl + K 查找操作','Describe a task, or press Ctrl + K to find an action');
  render();
};
document.querySelector('form').onsubmit=event=>{
  event.preventDefault();
  openIntent($('intent').value);
};
async function sync() {
  if (loading || document.hidden) return;
  loading=true;
  try {
    const response=await fetch('/api/system',{cache:'no-store',signal:AbortSignal.timeout(7000)});
    if (!response.ok) throw Error('unavailable');
    current=await response.json();
    document.body.classList.remove('offline');
    render();
  } catch {
    current=null;
    document.body.classList.add('offline');
    $('status').textContent=t('连接中断，正在重试','Reconnecting');
    $('resume').hidden=$('waiting').hidden=$('inbox').hidden=$('discoveries').hidden=true;
    $('changed-extensions').hidden=true;
    $('summary').textContent=$('capabilities').textContent='';
    $('suggestions').replaceChildren();
    delete $('suggestions').dataset.version;
  } finally { loading=false; }
}
if (sessionStorage.getItem('autos-language')==='en') $('language').click();
sync();
setInterval(sync,4500);
document.addEventListener('visibilitychange',sync);
