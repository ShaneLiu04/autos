// A recognized phrase fills a preview only. It never creates a goal or grants access.
const prefix=/^(?:请|帮我)?(?:持续关注|持续监测|持续跟踪|关注|监测|跟踪|watch\s+)/i;
export const isGoal=text=>prefix.test(text.trim())||/^(?:持续意图|打开持续意图|待审草稿|open goals|goals)[。.!！]?$/i.test(text.trim());
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[\s，,。！!]/g,'');

export function parseGoal(text,items) {
  if (!prefix.test(text.trim())) return null;
  const body=text.trim().replace(prefix,'').normalize('NFKC').replace(/\s+/g,'')
    .replace(/[。.!！]$/,'').replace(/[,，]?(?:时|就)?(?:帮我)?(?:准备|生成)(?:一份)?(?:复核报告|复核草稿|报告|草稿)$/,'');
  const parts=/^(.+?)(超过|高于|大于|低于|小于|>|<)(-?\d+(?:\.\d+)?)([^0-9<>]*)$/.exec(body);
  if (!parts) return null;
  const [,target,operator,value,unit]=parts;
  const hits=items.filter(s=>{
    const metric=norm(s.metric);
    const names=[metric,norm(s.project)+metric,norm(s.project)+'项目'+metric,norm(s.project)+'项目的'+metric];
    return names.includes(norm(target)) && norm(unit).replace(/^毫秒$/,'ms')===norm(s.unit);
  });
  if (hits.length!==1 || Math.abs(Number(value))>1e12) return null;
  return {key:hits[0].key,op:['超过','高于','大于','>'].includes(operator)?'gt':'lt',limit:Number(value)};
}
