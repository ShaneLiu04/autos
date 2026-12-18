import {isGoal} from './goal-intent.js';

// One catalog for typed navigation, suggestions and the desktop switcher.
const destinations=[
  ['board','工作画布','Work board',/^(?:工作画布|打开工作画布|(?:open )?work board)$/i],
  ['canvas','检索资料','Search sources',/^(?:画布|意图画布|检索资料|(?:open )?canvas|search sources)$/i],
  ['history','证据与时间','Evidence history',/^(?:证据与时间|决策时间线|查看决策依据|(?:open )?evidence history)$/i],
  ['goals','持续意图','Standing goals',/^(?:持续意图|打开持续意图|待审草稿|standing goals|open goals|goals)$/i],
  ['activity','主动发现','Discovery',/^(?:主动发现|打开主动发现|open activity|discovery)$/i],
  ['studio','创作室','Studio',/^(?:创作室|找回草稿|继续写作|咔哒一下|打开创作室|(?:open )?studio|resume writing)$/i],
  ['extensions','能力中心','Extensions',/^(?:能力中心|(?:open )?extensions)$/i],
  ['autos','核对预算','Check budget',/^(?:核对预算|修改预算|open budget|check budget)$/i],
  ['tasks','后台任务','Background tasks',/^(?:后台任务|查看审批|open tasks|background tasks)$/i],
  ['control','控制中心','Control center',/^(?:控制中心|设置|open controls|settings|control center)$/i],
  ['home','统一桌面','Home',/^(?:统一桌面|打开桌面|home|open desktop)$/i]
];
const page=id=>id==='home'?'/':`/${id}.html`;
export function route(raw,state={}) {
  const value=raw.trim();
  if (!value) return null;
  const direct=destinations.find(([, , ,pattern])=>pattern.test(value.replace(/[。.!！]$/,'')));
  if (direct) return page(direct[0]==='tasks'&&!state.craft?'control':direct[0]);
  const id=/^(?:运行能力[：:]|run extension:)/i.test(value)?'extensions':
    /^(?:算力调度|订阅画面[：:]|发现画面[：:])/i.test(value)?'activity':
    isGoal(value)?'goals':'canvas';
  return page(id)+'#'+new URLSearchParams({intent:value});
}

export function options(state={},en=false) {
  const counts={goals:state.goals?.pending,activity:state.discoveries,tasks:state.pending,extensions:state.extensionNotices};
  const result=destinations.filter(([id])=>id!=='tasks'||state.craft).map(([id,zh,english])=>({
    title:en?english:zh,search:`${zh} ${english}`,href:page(id),count:counts[id]||0
  })).sort((a,b)=>b.count-a.count);
  for (const ext of state.extensions||[]) if (ext.status==='ready') {
    result.push({title:ext.title,search:`${ext.title} ${ext.command}`,command:ext.command,
      href:route('运行能力：'+ext.command),count:0});
  }
  return result;
}
