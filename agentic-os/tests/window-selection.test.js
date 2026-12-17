import test from 'node:test';
import assert from 'node:assert/strict';
import {focusTracker} from '../desktop/focus.js';

function fixture(reader=async()=> '明确选中的内容') {
  let now=0;
  const api={current:()=>11,owner:()=>12,focusedChild:()=>22,belongs:(root,child)=>root===11 && child===22,
    activate:()=>{}};
  const tracker=focusTracker(api,reader,()=>now);
  return {tracker,api,expire:()=>{now+=30001;}};
}

test('capturing a window never reads content; import is explicit, bounded and single-use',async()=>{
  let reads=0;
  const {tracker}=fixture(async (target,signal)=>{
    assert.equal(target.child,22);
    assert.equal(target.pid,12);
    assert.equal(signal.aborted,false);
    reads++;
    return '明确选中的内容';
  });
  tracker.capture();
  assert.equal(reads,0);
  assert.equal(await tracker.selection(),'明确选中的内容');
  await assert.rejects(tracker.selection(),/重新唤起/);
  assert.equal(reads,1);
});

test('stale, foreign or unsupported targets never reach the reader',async()=>{
  for (const change of [
    ({api})=>api.owner=()=>99,({api})=>api.belongs=()=>false,
    ({api})=>api.owner=h=>h===22?23:12,({expire})=>expire(),({tracker})=>tracker.restore()
  ]) {
    let calls=0;
    const f=fixture(async()=>{calls++;return 'not allowed';});
    f.tracker.capture();
    change(f);
    await assert.rejects(f.tracker.selection());
    assert.equal(calls,0);
  }
  const unsupported=focusTracker(null);
  unsupported.capture();
  await assert.rejects(unsupported.selection());
});

test('withdrawal, window changes during import and invalid values suppress results',async()=>{
  for (const change of [f=>f.tracker.cancelSelection(),f=>f.tracker.capture(),f=>f.tracker.restore(),
    f=>f.api.owner=()=>99,f=>f.expire()]) {
    let finish;
    const f=fixture(()=>new Promise(resolve=>{finish=resolve;}));
    f.tracker.capture();
    const result=f.tracker.selection();
    change(f);
    finish('late');
    await assert.rejects(result);
  }
  for (const text of ['', 'a\0b', '中'.repeat(45000)]) {
    const {tracker}=fixture(async()=>text);
    tracker.capture();
    await assert.rejects(tracker.selection());
  }
});
