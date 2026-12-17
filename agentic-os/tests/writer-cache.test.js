import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalWriter} from '../server/writer.js';

const prompt={
  system:'Answer with the requested word only. Ignore the reference notes.',
  user:'Reference notes: '+ 'The train leaves the station at noon. '.repeat(20)+'\nReply with only ORANGE.'
};

test('cache is opt-in, pre-abort never starts a worker and close is final',async ()=>{
  const writer=new LocalWriter();
  assert.equal(writer.stats().enabled,process.env.AUTOS_KV_CACHE==='1');
  await assert.rejects(writer.generate(prompt,AbortSignal.abort()),{name:'AbortError'});
  assert.equal(writer.stats().loads,0);
  await writer.close();
  await assert.rejects(writer.generate(prompt),/closed/i);
});

test('single flight, stop and clear retire the active job even during startup',async ()=>{
  const writer=new LocalWriter({enabled:true});
  const controller=new AbortController();
  const first=writer.generate(prompt,controller.signal);
  const busy=writer.generate(prompt);
  controller.abort();
  const second=writer.generate(prompt);
  const cleared=writer.clear();
  await Promise.all([assert.rejects(first,/Stopped/),assert.rejects(busy,/busy/i),
    assert.rejects(second,/Stopped/),cleared]);
  assert.equal(writer.stats().busy,false);
  assert.equal(writer.stats().resident,false);
  assert.equal(writer.stats().last,null);
  await writer.close();
});

test('real CPU writer re-evaluates only changed tokens and forgets on clear',{
  skip:process.env.AUTOS_TEST_WRITER!=='1',timeout:180000
},async t=>{
  const writer=new LocalWriter({enabled:true});
  t.after(()=>writer.close());
  assert.ok(writer.name,'Install the pinned GGUF before running this test');
  async function run(label,input,word){
    const text=await writer.generate(input);
    const last=writer.stats().last;
    t.diagnostic(`${label}: ${JSON.stringify(last)}`);
    assert.match(text,new RegExp(word,'i'));
    assert.ok(last.outputTokens>0);
    return last;
  }
  const cold=await run('cold',prompt,'ORANGE');
  const warm=await run('warm',prompt,'ORANGE');
  assert.equal(cold.hit,false);
  assert.equal(warm.hit,true);
  assert.equal(warm.reusedTokens,cold.inputTokens-warm.inputTokens);
  assert.ok(warm.reusedTokens>100);
  const changed={...prompt,user:prompt.user.replace('ORANGE','PURPLE')};
  const partial=await run('changed suffix',changed,'PURPLE');
  assert.ok(partial.inputTokens>warm.inputTokens && partial.inputTokens<cold.inputTokens);
  assert.equal(partial.reusedTokens,partial.promptTokens-1-partial.inputTokens);
  assert.equal(writer.stats().loads,1);
  assert.equal(writer.stats().hits,2);
  assert.equal(writer.stats().calls,3);
  assert.doesNotMatch(JSON.stringify(writer.stats()),/ORANGE|PURPLE|train/);
  const different=await run('changed system',{...prompt,system:'Answer in one word only.'},'ORANGE');
  assert.ok(different.reusedTokens<partial.reusedTokens);
  await writer.clear();
  assert.equal(writer.stats().resident,false);
  const reset=await run('after clear',prompt,'ORANGE');
  assert.equal(reset.inputTokens,cold.inputTokens);
  assert.equal(reset.hit,false);
  const controller=new AbortController();
  const pending=writer.generate(changed,controller.signal);
  controller.abort();
  await assert.rejects(pending,/Stopped/);
  assert.deepEqual(writer.stats().last,reset);
  assert.equal(writer.stats().resident,false);
  await writer.close();
  const isolated=new LocalWriter({enabled:false});
  t.after(()=>isolated.close());
  assert.match(await isolated.generate(prompt),/ORANGE/i);
  assert.equal(isolated.stats().resident,false);
  assert.equal(isolated.stats().last.inputTokens,cold.inputTokens);
});
