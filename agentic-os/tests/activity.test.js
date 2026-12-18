import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {Kernel} from '../server/kernel.js';
import {Canvas} from '../server/canvas.js';
import {WorkBoard} from '../server/board.js';
import {Compute} from '../server/compute.js';
import {Activity} from '../server/activity.js';

test('low-memory admission and visual leases do not depend on the host running this test',()=>{
  let free=380;
  const cpu=new Compute(()=>free*1048576);
  assert.equal(cpu.canStart(),false);
  free=4096;
  assert.equal(cpu.canStart(),true);
  cpu.voice('photo',true,'vision');
  assert.deepEqual(cpu.stats().foreground,['vision']);
  assert.equal(cpu.canStart(),false);
  cpu.voice('photo',false,'vision');
  assert.equal(cpu.canStart(),true);
  cpu.close();
});

test('interactive turns pause batch admission and yield in-flight work until the last turn finishes',async()=>{
  const cpu=new Compute(()=>4096*1048576);
  const a=Promise.withResolvers(),b=Promise.withResolvers();
  const task=cpu.interactive('query',()=>a.promise);
  const second=cpu.interactive('writing',()=>b.promise);
  assert.equal(cpu.canStart(),false);
  let passed=false;
  const gate=cpu.checkpoint().then(()=>{passed=true;});
  a.resolve();
  await task;
  assert.equal(passed,false);
  assert.equal(cpu.stats().waiting,1);
  b.resolve();
  await second;
  await gate;
  assert.equal(cpu.stats().yields,1);
  assert.equal(cpu.canStart(),true);
  cpu.voice('turn',true);
  assert.equal(cpu.canStart(),false);
  cpu.voice('turn',false);
  assert.equal(cpu.canStart(),true);
  cpu.close();
});

test('low commit headroom reclaims the indexer before dictation and retries the file without caching a failed result',async t=>{
  const {space,worker,add}=await fixture(t);
  const cpu=space.compute=new Compute(()=>1024*1024*1024);
  const started=Promise.withResolvers();
  const pending=Promise.withResolvers();
  const normal=worker.index;
  worker.index=()=>{started.resolve();return pending.promise;};
  cpu.reclaim=()=>{pending.reject(Object.assign(new Error('yield'),{code:'MEDIA_YIELD'}));return true;};
  add();
  const scan=space.scan();
  await started.promise;
  cpu.voice('dictation',true);
  await scan;
  assert.equal(cpu.stats().reclaims,1);
  assert.equal(space.failed.size,0);
  assert.equal([...space.docs.values()].some(d=>d.name==='inbox/clip.mp4'),false);
  worker.index=normal;
  cpu.voice('dictation',false);
  await space.scan();
  assert.equal(space.activity.pending().length,1);
});

async function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autos-flow-'));
  const root=path.join(dir,'sources');
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(root,'inbox'));
  fs.mkdirSync(path.join(root,'empty'));
  fs.writeFileSync(path.join(root,'inbox','brief.md'),'# 星舟项目\n整理林间访谈。');
  const add=(name='inbox/clip.mp4',text='sample')=>fs.writeFileSync(path.join(root,name),text);
  add('inbox/old.mp4');
  const kernel=new Kernel({workspaceDir:root,dbPath:path.join(dir,'state.db'),llmOptions:{offline:true}});
  const worker={version:'test',close(){},encode:async()=>[1,0],index:async()=>({
    kind:'video',duration:12,warnings:[],scenes:[{start:2,end:6,label:'林间',vector:[1,0]}],
    speech:[{origin:'speech',start:3,end:4,text:'同期语句'},{origin:'speech',start:7,end:9,text:'无关语句'}]})};
  const space=new Canvas(kernel,{media:worker,bridge:{available:false,close(){}}});
  const board=new WorkBoard(space);
  const cpu=new Compute(()=>4096*1048576);
  space.compute=cpu;
  let now=100000;
  const flow=space.activity=new Activity(board,()=>now);
  t.after(()=>{space.close();kernel.db.close();fs.rmSync(dir,{recursive:true,force:true});});
  await space.scan();
  const {documents}=await flow.request();
  const doc=documents[0];
  const watch={action:'watch',id:doc.id,hash:doc.hash,folder:'inbox',query:'树林小路',confirm:true};
  await flow.request(watch);
  return {space,board,flow,worker,cpu,watch,add,expire:()=>{now+=8*86400000;}};
}

test('new scoped media, exact timing, restart deduplication, and atomic handoff to the board',async t=>{
  const {space,flow,board,cpu,add}=await fixture(t);
  cpu.defer(true);
  add('outside.mp4');
  add();
  await space.scan();
  assert.equal((await flow.request()).pending.length,0);
  cpu.defer(false);
  await space.scan();
  const {pending}=await flow.request();
  assert.equal(pending.length,1);
  assert.equal(pending[0].source,'inbox/clip.mp4');
  assert.match(pending[0].text,/同期语句/);
  assert.doesNotMatch(pending[0].text,/无关语句/);
  assert.equal((await board.request()).cards.length,0);
  const rebuilt=space.activity=new Activity(board,()=>100001);
  await space.scan();
  assert.equal((await rebuilt.request()).pending[0].id,pending[0].id);
  const approve={action:'approve',id:pending[0].id,confirm:true};
  await assert.rejects(rebuilt.request({...approve,confirm:false}));
  await rebuilt.request(approve);
  await assert.rejects(rebuilt.request(approve));
  const cards=(await board.request()).cards;
  assert.deepEqual(cards.map(c=>c.type),['document','media']);
  assert.deepEqual(cards.map(c=>c.width),[6,6]);
  assert.equal(cards[1].speech,'同期语句');
  assert.equal(cards[1].start,2);
  assert.equal(cards[1].end,6);
  await space.scan();
  assert.equal((await rebuilt.request()).pending.length,0);
  const source=[...space.docs.values()].find(d=>d.name==='inbox/clip.mp4');
  await space.command({action:'access',id:source.id,allowed:false});
  assert.equal((await board.request()).cards[1].type,'unavailable');
});

test('superseded sources, rejection, stopping and withdrawal do not publish',async t=>{
  const {space,board,flow,add,watch}=await fixture(t);
  add();
  await space.scan();
  const [first]=(await flow.request()).pending;
  add('inbox/clip.mp4','changed');
  await assert.rejects(flow.request({action:'approve',id:first.id,confirm:true}));
  await space.scan();
  const [next]=(await flow.request()).pending;
  assert.notEqual(next.id,first.id);
  await flow.request({action:'reject',id:next.id});
  await space.scan();
  assert.equal((await flow.request()).pending.length,0);
  await space.command({action:'access',id:watch.id,allowed:false});
  assert.equal((await flow.request()).rules.length,0);
  assert.equal((await board.request()).cards.length,0);
});

test('stop during model inference discards the late result',async t=>{
  const {space,flow,worker,add}=await fixture(t);
  const release=Promise.withResolvers(),started=Promise.withResolvers();
  worker.encode=()=>{started.resolve();return release.promise;};
  add();
  const scan=space.scan();
  await started.promise;
  const [rule]=(await flow.request()).rules;
  await flow.request({action:'stop',id:rule.id,confirm:true});
  release.resolve([1,0]);
  await scan;
  assert.equal((await flow.request()).pending.length,0);
});

test('empty incoming folders, a fresh review after pause, and expiry blocking publication',async t=>{
  const {flow,space,add,watch,expire}=await fixture(t);
  const initial=await flow.request();
  assert.ok(initial.folders.includes('empty'));
  await assert.rejects(flow.request({...watch,folder:'../external'}));
  const {rules}=await flow.request({...watch,folder:'empty'});
  const rule=rules.find(r=>r.folder==='empty');
  add('empty/clip.mp4');
  await space.scan();
  const [pending]=(await flow.request()).pending;
  await flow.request({action:'pause',id:rule.id,confirm:true});
  await assert.rejects(flow.request({action:'approve',id:pending.id,confirm:true}));
  await flow.request({action:'resume',id:rule.id,confirm:true});
  await space.scan();
  const [replacement]=(await flow.request()).pending;
  assert.notEqual(replacement.id,pending.id);
  expire();
  await assert.rejects(flow.request({action:'approve',id:replacement.id,confirm:true}));
  assert.equal((await flow.request()).pending.length,0);
});

test('a watch does not treat pre-existing files deferred before indexing as new arrivals',async t=>{
  const {flow,space,add,cpu,watch}=await fixture(t);
  cpu.defer(true);
  add('empty/older.mp4');
  await space.scan();
  await flow.request({...watch,folder:'empty'});
  cpu.defer(false);
  await space.scan();
  assert.equal((await flow.request()).pending.length,0);
  add('empty/older.mp4','updated');
  await space.scan();
  assert.equal((await flow.request()).pending.length,1);
});

test('if the board runs out of space, both reference additions and the citation roll back',async t=>{
  const {flow,board,space,add}=await fixture(t);
  for(let version=0;version<23;version++)
    await board.request({action:'note',version,text:`manual ${version}`,confirm:true});
  add();
  await space.scan();
  const [item]=(await flow.request()).pending;
  await assert.rejects(flow.request({action:'approve',id:item.id,confirm:true}),/24/);
  assert.equal((await board.request()).cards.length,23);
  assert.equal(space.clips().length,0);
  assert.equal((await flow.request()).pending[0].id,item.id);
});
