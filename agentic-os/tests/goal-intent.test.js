import test from 'node:test';
import assert from 'node:assert/strict';
import {parseGoal,isGoal} from '../public/goal-intent.js';

const items=[
  {key:'a',project:'星舟',metric:'P95 延迟',unit:'ms'},
  {key:'b',project:'星舟',metric:'首条命中率',unit:'%'},
  {key:'c',project:'云帆',metric:'首条命中率',unit:'%'}
];
test('desk and home recognize the same bounded goal grammar',()=>{
  const text='持续关注星舟项目，P95 延迟超过 200 毫秒时准备复核报告。';
  assert.equal(isGoal(text),true);
  assert.equal(isGoal('分析星舟项目'),false);
  assert.deepEqual(parseGoal(text,items),{key:'a',op:'gt',limit:200});
  assert.deepEqual(parseGoal('监测星舟项目首条命中率低于90%',items),{key:'b',op:'lt',limit:90});
  assert.deepEqual(parseGoal('watch 星舟 P95 延迟 > 180.5 ms',items),{key:'a',op:'gt',limit:180.5});
});
test('ambiguous sources, mismatched units and unsupported actions require manual clarification',()=>{
  for (const text of ['关注首条命中率低于90%','关注星舟 P95 延迟超过 1 秒',
    '持续关注星舟 P95 延迟超过200ms并发送邮件','关注星舟 P95 延迟大于200ms且低于300ms',
    '关注星舟项目超过200ms','取消持续关注星舟项目 P95 延迟超过200ms'])
    assert.equal(parseGoal(text,items),null);
  assert.equal(parseGoal('监测星舟 P95 延迟超过 200 ms',[...items,{...items[0],key:'d'}]),null);
});
