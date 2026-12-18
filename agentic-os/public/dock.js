import {options,route} from './workspace-entry.js';
const native=new URL(import.meta.url).searchParams.has('desktop');
const en=()=>sessionStorage.getItem('autos-language')==='en';
const local=(zh,english)=>en()?english:zh;
// Shared by the native host and the Linux system session. Links carry no source text.
const pages=[
  ['/', '首页','M3 10 12 3l9 7v11H3Z M9 21v-7h6v7'],
  ['/canvas.html','检索','M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0 M16 16l6 6'],
  ['/board.html','画布','M3 3h8v18H3Z M15 3h6v7h-6Z M15 14h6v7h-6Z'],
  ['/history.html','证据','M4 7a9 9 0 1 1-1 9 M3 2v6h6 M12 7v6l4 2'],
  ['/goals.html','意图','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0'],
  ['/activity.html','发现','M2 13h5l3-9 4 16 3-7h5'],
  ['/studio.html','创作','M4 16 17 3l4 4-13 13-5 1Z M14 6l4 4'],
  ['/extensions.html','能力','M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M17 14v7 M14 17h7'],
  ['/control.html','控制','M3 7h18 M3 17h18 M9 4v6 M15 14v6']
];
const dock=document.createElement('div');
dock.id='autos-dock';
dock.setAttribute('role','navigation');
dock.setAttribute('aria-label','系统导航');
for (const [url,name,shape] of pages) {
  const a=document.createElement('a');
  a.href=url;
  a.title=name;
  if (location.pathname===url) a.setAttribute('aria-current','page');
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.setAttribute('viewBox','0 0 24 24');
  const path=document.createElementNS(icon.namespaceURI,'path');
  path.setAttribute('d',shape);
  icon.append(path);
  a.append(icon,name);
  dock.append(a);
}
if (native) document.body.append(dock);
const palette=document.createElement('dialog');
palette.id='autos-palette';
palette.setAttribute('aria-label','AutOS');
const field=document.createElement('input');
field.autocomplete='off';
field.maxLength=240;
const list=document.createElement('div');
const guide=document.createElement('p');
palette.append(field,list,guide);
document.body.append(palette);
const launcher=document.createElement('button');
launcher.type='button';
launcher.id='autos-commands';
launcher.textContent='Ctrl K';
launcher.onclick=show;
if (native) dock.prepend(launcher);
else document.querySelector('header')?.append(launcher);
function translate() {
  const catalog=options({craft:true},en());
  for (const a of dock.querySelectorAll('a')) {
    const name=catalog.find(item=>item.href===a.getAttribute('href'))?.title;
    if (name) {
      a.title=name;
      a.lastChild.textContent=name;
    }
  }
  launcher.title=local('查找操作或输入意图','Find actions or enter an intent');
  launcher.setAttribute('aria-label',launcher.title);
}
translate();
new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});

let scope={},cursor=-1,load;
function select(index) {
  cursor=index;
  for (const [i,b] of Array.from(list.children).entries()) b.setAttribute('aria-current',String(i===index));
  if (cursor>=0) list.children[cursor].scrollIntoView({block:'nearest'});
}
function go(url) {
  palette.close();
  if (url) location.assign(url);
}
function paint() {
  const q=field.value.trim().toLowerCase();
  const choices=options(scope,en()).filter(item=>item.search.toLowerCase().includes(q));
  if (q) choices.unshift({title:local('提交意图：','Submit: ')+field.value.trim(),href:route(field.value,scope),direct:true});
  list.replaceChildren(...choices.map(item=>{
    const button=document.createElement('button');
    button.type='button';
    const name=document.createElement('span');
    name.textContent=item.title;
    const hint=document.createElement('span');
    hint.textContent=item.direct?'Enter':item.command?local('已授权 · 预览','Granted · Preview'):
      item.count?local(`${item.count} 项待处理`,`${item.count} pending`):local('打开','Open');
    button.append(name,hint);
    button.onclick=()=>go(item.href);
    return button;
  }));
  select(q?0:-1);
}
async function show() {
  if (document.querySelector('dialog[open]')) return;
  scope={};
  field.value='';
  field.placeholder=local('切换工作空间、运行能力，或直接输入目标','Switch views, run an extension or describe your task');
  field.setAttribute('aria-label',field.placeholder);
  guide.textContent=local('方向键选择 · 回车打开 · Esc 返回','Arrows to select · Enter to open · Esc to return');
  paint();
  palette.showModal();
  field.focus();
  const controller=load=new AbortController();
  try {
    const res=await fetch('/api/system',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(6000)])});
    if (!res.ok) throw Error();
    const value=await res.json();
    if (load!==controller || !palette.open) return;
    scope=value;
    if (cursor<0 || field.value.trim() && cursor===0) paint();
  } catch {
    if (!controller.signal.aborted) guide.textContent=local('暂时无法核对扩展授权','Cannot verify extension grants');
  }
}
field.oninput=paint;
palette.onclose=()=>{load?.abort();field.value='';list.replaceChildren();scope={};};
document.addEventListener('keydown',event=>{
  if (event.isComposing) return;
  if (palette.open) {
    event.stopImmediatePropagation();
    if (event.key==='ArrowDown'||event.key==='ArrowUp') {
      event.preventDefault();
      field.focus();
      select(cursor<0?(event.key==='ArrowDown'?0:list.children.length-1):
        (cursor+(event.key==='ArrowDown'?1:-1)+list.children.length)%list.children.length);
    }
    if (event.key==='Enter' && event.target===field) {
      event.preventDefault();
      list.children[cursor]?.click();
    }
    return;
  }
  if ((event.ctrlKey||event.metaKey) && event.code==='KeyK' && !event.repeat &&
      !document.querySelector('dialog[open]') && !document.body.classList.contains('presenting')) {
    event.preventDefault();
    event.stopImmediatePropagation();
    show();
  }
},true);
