const $=id=>document.getElementById(id);
let en=false, current=null, loading=false;
const labels=[...document.querySelectorAll('[data-en]')].map(node=>[node,node.textContent]);
const t=(cn,english)=>en?english:cn;

function openIntent(raw) {
  const value=raw.trim();
  if (!value) return;
  const local=[
    [/^(?:找回草稿|继续写作|咔哒一下|打开创作室|open studio|resume writing)$/i,'studio'],
    [/^(?:核对预算|修改预算|open budget|check budget)$/i,'autos'],
    [/^(?:控制中心|设置|open controls|settings)$/i,'control'],
    [/^(?:后台任务|查看审批|open tasks)$/i,current?.craft?'tasks':'control']
  ].find(([match])=>match.test(value));
  if (local) return location.assign(`/${local[1]}.html`);
  if (/^(?:画布|open canvas)$/i.test(value)) return location.assign('/canvas.html');
  location.assign('/canvas.html#'+new URLSearchParams({intent:value}));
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
  $('waiting').querySelector('b').textContent=t(`${pending} 个任务正在等待你的决定`,`${pending} awaiting a decision`);
  $('capabilities').textContent=[
    writer || t('手工编辑','Manual editor'),
    media?.degraded?t(`${media.degraded} 项媒体降级`,`${media.degraded} media items degraded`):null,
    craft?'AutOS Craft':t('未接入任务引擎','Task engine not configured'),
    current.exports?t('目录已授权','Export grant active'):t('批量写入已关闭','Batch writes blocked')
  ].filter(Boolean).join('  /  ');
  const options=[t('找回草稿','Open Studio'),t('核对预算','Check budget'),t('控制中心','Open controls')];
  if (media?.scenes) options.push(t('树林里的视频说了什么','Find the forest scene'));
  const menu=$('suggestions');
  if (menu.dataset.version===JSON.stringify(options)) return;
  menu.dataset.version=JSON.stringify(options);
  menu.replaceChildren(...options.map(label=>{
    const button=document.createElement('button');
    button.textContent=label;
    button.onclick=()=>openIntent(label==='Find the forest scene'?'树林里的视频说了什么':label);
    return button;
  }));
}

$('language').onclick=()=>{
  en=!en;
  document.documentElement.lang=en?'en':'zh-CN';
  for (const [node,cn] of labels) node.textContent=t(cn,node.dataset.en);
  $('language').textContent=t('EN','中文');
  $('intent').placeholder=t('搜索项目、找一个片段，或输入「找回草稿」','Search your workspace or type “Open Studio”');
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
    $('resume').hidden=$('waiting').hidden=true;
    $('summary').textContent=$('capabilities').textContent='';
  } finally { loading=false; }
}
sync();
setInterval(sync,4500);
document.addEventListener('visibilitychange',sync);
