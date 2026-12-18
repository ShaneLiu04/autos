import {WorkspaceError} from './workspace.js';

// Only renderer names, spans and order belong here. No source data or executable UI.
const layouts={
  review:['trend','document','note','media','task'],
  brief:['note','trend','media','document','task'],
  evidence:['document','media','trend','task','note'],
  follow:['task','note','trend','document','media']
};
const views={
  trend:['chart','table','metric'],document:['text','compact','timeline'],note:['text','compact'],
  task:['status'],media:['player'],extension:['bars','table','list']
};
function requireValid(ok) {
  if (!ok) throw new WorkspaceError('布局已变化或不支持此操作');
}

export function appearance(card,mode) {
  const type=card.type;
  const primary=layouts[mode][0]===type;
  return {
    width:card.width??(primary||type==='media'||(type==='trend' && mode!=='brief')?12:6),
    view:card.view??(type==='trend' && mode==='brief'?'metric':
      type==='document' && mode==='brief'?'timeline':views[type]?.[0]),
    locked:!!card.locked
  };
}

// Pinned slots stay put during automatic composition. Explicit moves are user overrides.
function arrange(cards,mode,template=[],priority=[]) {
  requireValid(Object.hasOwn(layouts,mode));
  const pending=cards.filter(c=>!c.locked);
  const ordered=[];
  for (const spec of template) {
    const index=pending.findIndex(c=>c.type===spec.type);
    if (index<0) continue;
    const [card]=pending.splice(index,1);
    card.width=spec.width;
    card.view=spec.view;
    ordered.push(card);
  }
  const order=[...priority,...layouts[mode],'extension'];
  const rank=c=>order.indexOf(c.type);
  ordered.push(...pending.sort((a,b)=>rank(a)-rank(b)));
  return cards.map(c=>c.locked?c:ordered.shift());
}

function snapshot({cards,mode}) {
  return {mode,items:cards.map(({id,width,view,locked})=>({id,width,view,locked}))};
}

export function changeLayout(board,command,priority) {
  const {action,mode,id,width,view,target,delta}=command;
  const {cards}=board;
  const index=cards.findIndex(c=>c.id===id);
  const card=cards[index];
  const prior=snapshot(board);
  switch (action) {
    case 'template':
      requireValid(cards.length);
      board.template={mode:board.mode,items:cards.map(c=>{
        const style=appearance(c,board.mode);
        return {type:c.type,width:style.width,view:style.view};
      })};
      return;
    case 'forget-template':
      delete board.template;
      return;
    case 'apply':
      requireValid(board.template);
      board.mode=board.template.mode;
      board.cards=arrange(cards,board.mode,board.template.items);
      break;
    case 'arrange':
      board.cards=arrange(cards,mode,[],priority);
      board.mode=mode;
      break;
    case 'undo': {
      const saved=board.undo;
      requireValid(saved && saved.items.length===cards.length);
      board.mode=saved.mode;
      board.cards=saved.items.map(item=>{
        const current=cards.find(c=>c.id===item.id);
        requireValid(current);
        return {...current,width:item.width,view:item.view,locked:item.locked};
      });
      delete board.undo;
      return;
    }
    case 'lock':
      requireValid(card);
      card.locked=!card.locked;
      break;
    case 'style':
      requireValid(card && views[card.type] && (width!==undefined || view!==undefined));
      if (width!==undefined) {
        requireValid([4,6,8,12,null].includes(width));
        card.width=width;
      }
      if (view!==undefined) {
        requireValid(view===null || views[card.type].includes(view));
        card.view=view;
      }
      break;
    case 'move':
    case 'place': {
      const dest=action==='move'?index+delta:cards.findIndex(c=>c.id===target);
      requireValid(card && cards[dest] && index!==dest && (action==='place'||[1,-1].includes(delta)));
      cards.splice(dest,0,cards.splice(index,1)[0]);
      break;
    }
    default: throw new WorkspaceError('不支持的画布操作');
  }
  board.undo=prior;
}
