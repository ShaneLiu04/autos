const $ = selector => document.querySelector(selector);
const money = n => '¥' + n.toLocaleString('en-US');
const message = text => { $('#message').textContent = text; };
let view, busy = false, profile='matrix';

function element(tag, text = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function budget(card) {
  const total = element('strong', money(view.total));
  total.id = 'total';
  const bar = element('div');
  bar.className = 'bar';
  card.append(total, bar);
  const colors = ['#3466df','#17a392','#ed9655','#9675d9'];
  view.items.forEach(({name,amount}, i) => {
    const slice = element('span');
    const dot = element('i');
    slice.style.background = dot.style.background = colors[i % colors.length];
    slice.style.width = `${100*amount/(view.total || 1)}%`;
    bar.append(slice);
    const row = element('div');
    row.className = 'row';
    row.append(dot,element('span',name),element('b',money(amount)));
    card.append(row);
  });
}

function draggable(handle, index) {
  const card = handle.parentElement;
  const cards = () => [...$('#grid').children];
  function move(target) {
    if (target < 0 || target >= view.order.length || target === index) return;
    const order = [...view.order];
    order.splice(target,0,order.splice(index,1)[0]);
    request({action:'move',order});
  }
  handle.tabIndex = 0;
  handle.title = '拖动标题，或按左右方向键排序';
  handle.onkeydown = e => {
    if (e.key === 'ArrowLeft') move(index - 1);
    if (e.key === 'ArrowRight') move(index + 1);
  };
  handle.onpointerdown = e => {
    if (e.button !== 0 || busy) return;
    handle.setPointerCapture(e.pointerId);
    card.classList.add('drag');
  };
  const hit = e => document.elementFromPoint(e.clientX,e.clientY)?.closest('article');
  handle.onpointermove = e => {
    if (!handle.hasPointerCapture(e.pointerId)) return;
    const target = hit(e);
    cards().forEach(c => c.classList.toggle('over',c === target));
  };
  handle.onpointerup = e => {
    if (handle.hasPointerCapture(e.pointerId)) move(cards().indexOf(hit(e)));
  };
  handle.onlostpointercapture = () => cards().forEach(c => c.classList.remove('drag','over'));
}

function render(next) {
  view = next;
  $('#tools').hidden = false;
  $('#intent').disabled = $('footer button').disabled = false;
  $('#undo').disabled = !view.canUndo;
  $('#version').textContent = `V${view.version}`;
  $('h1').textContent = view.title;
  $('#label').textContent = 'AUTOS   /   DYNAMIC SURFACE';
  $('#subtitle').textContent = `${view.file}  ·  ${view.order.length} 个区块  ·  原文件只读`;
  for (const button of $('#files').children)
    button.setAttribute('aria-pressed', String(button.textContent === view.file));
  $('#grid').replaceChildren();
  view.order.forEach((name,index) => {
    const card = element('article');
    const title = element('h2',name);
    card.append(title);
    draggable(title,index);
    if (name === '预算') budget(card);
    else view.sections.find(s => s.name === name).lines.forEach((line,i) => {
      const p = element('p');
      p.append(element('em',String(i+1).padStart(2,'0')),element('span',line));
      card.append(p);
    });
    $('#grid').append(card);
  });
}

function review({name,before,after,total,nextTotal,delta,token}, intent) {
  const dialog = $('#preview');
  const approval = {action:'apply',file:view.file,version:view.version,intent,token};
  $('#reviewTitle').textContent = `预算预览 · ${view.file} · V${view.version}`;
  $('#comparison').replaceChildren();
  for (const [label,from,to] of [[name,before,after],['总预算',total,nextTotal]]) {
    $('#comparison').append(element('span',label),element('span',money(from)),element('span','→'),element('b',money(to)));
  }
  $('#comparison').append(element('strong',`总额变化  ${delta > 0 ? '+' : '−'}${money(Math.abs(delta))}`));
  $('#apply').onclick = () => {
    dialog.close('apply');
    request(approval);
  };
  dialog.returnValue = '';
  dialog.onclose = () => {
    $('#apply').onclick = null;
    if (dialog.returnValue !== 'apply') message('已放弃预览 · 未保存任何修改');
  };
  dialog.showModal();
}

async function request(command) {
  if (busy) return;
  busy = true;
  try {
    const response = await fetch('/api/workspace', command ? {
      method:'POST',
      headers:{'Content-Type':'application/json','x-matrix-csrf':document.cookie.split(/;\s*/).find(s=>s.startsWith(profile+'_csrf='))?.split('=')[1] || ''},
      body:JSON.stringify({file:view?.file,version:view?.version,...command})
    } : {});
    profile=response.headers.get('x-autos-profile') || profile;
    if (profile==='autos_system') {
      const links=document.querySelectorAll('header a');
      links[0].href='/canvas.html';
      links[0].title='意图画布';
      links[2].href='/';
      links[2].textContent='返回桌面';
    }
    const result = await response.json();
    if (!response.ok) {
      if (result.code === 'SOURCE' && command?.action === 'open' && confirm(result.error)) {
        busy = false;
        return request({...command,refresh:true});
      }
      return message(result.error);
    }
    if (result.files) {
      $('#tasks').hidden = !result.craft;
      for (const file of result.files) {
        const button = element('button',file);
        button.onclick = () => request({action:'open',file});
        $('#files').append(button);
      }
      if (!result.files.length) message('未找到 Markdown 资料。可用 npm run examples 启动示例工作区。');
    }
    if (result.notice) message(result.notice);
    if (!result.view) return;
    if (command?.action === 'preview') return review(result.view,command.intent);
    const prior = view;
    render(result.view);
    const notices = {
      open:'已打开本地资料 · 拖动区块标题，或直接输入修改意图',
      move:'布局已保存 · 内容保持不变',
      apply:`预算已更新 · ${money(prior?.total ?? 0)} → ${money(view.total)} · 其他区块未改动`,
      undo:'已撤销上一步 · 历史版本已保留'
    };
    message(notices[command?.action] || '已从本地恢复上次工作空间 · 布局与修订已同步');
    $('#intent').value = '';
  } catch {
    message('无法同步工作空间，请检查本地服务并刷新页面。');
  } finally {
    busy = false;
  }
}

$('#source').onclick = () => {
  $('pre').textContent = view.markdown;
  $('#revision').showModal();
};
$('#undo').onclick = () => request({action:'undo'});
$('footer form').onsubmit = event => {
  event.preventDefault();
  if (view) request({action:'preview',intent:$('#intent').value});
};
request();
