import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {TaskQueue} from '../server/tasks.js';
import {WorkBoard} from '../server/board.js';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'autos-queue-'));
  const db = new DatabaseSync(':memory:');
  const view = {id:'object',version:1,file:'trip.md',digest:'stamp',items:[{name:'住宿',amount:1200}]};
  const workspace = {db,root:'demo',current:()=>view,read:()=>view,source:()=>view};
  const launched = [];
  const create = () => new TaskQueue(workspace,dir,folder => { launched.push(folder); return process.pid; });
  t.after(() => {db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const q = create();
  const request = {action:'submit',key:randomUUID(),file:view.file,version:1,cap:1000};
  const craftId = randomUUID();
  function publish(name, fields) {
    fs.writeFileSync(path.join(launched[0],name+'.json'),JSON.stringify({craftId,...fields}));
  }
  function pause() {
    q.command(request);
    q.tick();
    publish('start',{mode:'COLLABORATIVE'});
    publish('plan',{status:'PAUSED',steps:['核对']});
    q.tick();
    return q.list()[0];
  }
  return {q,create,launched,request,view,publish,pause,craftId};
}

test('work board follows queue state without carrying the approval or budget details',async t=>{
  const {q,pause,view}=fixture(t);
  const job=pause();
  const doc={id:'trip',name:view.file,hash:view.digest,stamp:'v1',text:'secret',facts:[]};
  const space={db:q.db,root:q.root,serial:fn=>Promise.resolve().then(fn),clips:()=>[],
    docs:new Map([[doc.id,doc]]),inspect:()=>doc,catalog:new Map([[doc.id,{allowed:true}]])};
  const board=new WorkBoard(space,q);
  const ref=(await board.request()).choices.find(entry=>entry.type==='task');
  const result=await board.request({action:'add',key:ref.key,version:0});
  assert.equal(result.cards[0].state,'waiting');
  assert.doesNotMatch(JSON.stringify(result),/planRef|craftId|住宿|secret/);
  q.command({action:'reject',id:job.id,craftId:job.craftId});
  assert.equal((await board.request()).cards[0].state,'declined');
  space.catalog.clear();
  assert.equal((await board.request()).cards[0].type,'unavailable');
});

test('approval binds the displayed rows, limit and paused worker plan', t => {
  const {q,pause,view,publish,launched} = fixture(t);
  view.items.push({name:'交通',amount:350,start:123});
  const {id,craftId,items,planRef} = pause();
  assert.deepEqual(items,[{name:'住宿',amount:1200},{name:'交通',amount:350}]);
  assert.ok(planRef);
  const command = {action:'approve',id,craftId};
  assert.throws(()=>q.command(command));
  assert.throws(()=>q.command({...command,planRef:'stale'}));
  view.items[0].amount++;
  assert.throws(()=>q.command({...command,planRef}));
  view.items[0].amount--;
  q.db.exec("UPDATE autos_jobs SET data=json_set(data,'$.cap',999)");
  assert.throws(()=>q.command({...command,planRef}));
  q.db.exec("UPDATE autos_jobs SET data=json_set(data,'$.cap',1000)");
  publish('plan',{status:'PAUSED',steps:['不同计划']});
  assert.equal(q.list()[0].planRef,undefined);
  assert.throws(()=>q.command({...command,planRef}));
  q.tick();
  assert.ok(!fs.existsSync(path.join(launched[0],'decision.json')));
});

test('publish only the reviewed fields and keep the Java payload unchanged', t => {
  const {q,pause,launched} = fixture(t);
  const {id,craftId,planRef,items,cap} = pause();
  q.command({action:'approve',id,craftId,planRef,items:[],cap:1});
  q.tick();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(launched[0],'decision.json'))),
    {decision:'approve',craftId,items,cap});
});

test('idempotent submission, one decision, reconcile after service restart', t => {
  const {q,create,launched,request,publish,pause,craftId} = fixture(t);
  const {id,planRef} = pause();
  assert.equal(q.command(request).id,id);
  const restored = create();
  restored.tick();
  assert.equal(restored.list()[0].state,'waiting');
  assert.equal(launched.length,1);
  restored.command({id,action:'approve',craftId,planRef});
  assert.throws(()=>q.command({id,action:'approve',craftId,planRef}));
  publish('running',{status:'RUNNING'});
  publish('result',{status:'COMPLETED',output:'预算结果'});
  q.tick();
  const [job] = restored.list();
  assert.equal(job.craftId,craftId);
  assert.equal(job.output,'预算结果');
  assert.deepEqual(job.events.map(e=>e.state),['queued','planning','waiting','approved','running','completed']);
});

test('stale source prevents approval; refusal never transmits data', t => {
  const {q,view,pause,launched,craftId} = fixture(t);
  const {id,planRef} = pause();
  view.version++;
  assert.equal(q.list()[0].planRef,undefined);
  assert.throws(()=>q.command({action:'approve',id,craftId,planRef}),/修订/);
  q.command({action:'reject',id,craftId});
  q.tick(); // deliver only after the decision transaction commits
  const decision = JSON.parse(fs.readFileSync(path.join(launched[0],'decision.json')));
  assert.deepEqual(decision,{craftId,decision:'reject'});
});

test('foreign results are not accepted as success', t => {
  const {q,pause,publish,launched} = fixture(t);
  pause();
  publish('result',{craftId:randomUUID(),status:'COMPLETED',output:'错误'});
  q.tick();
  assert.equal(q.list()[0].state,'review');
  q.tick();
  assert.equal(launched.length,1);
});

test('worker loss enters review without replaying an approval', t => {
  const {q,pause,launched} = fixture(t);
  pause();
  q.db.exec("UPDATE autos_jobs SET data=json_set(data,'$.pid',0)");
  q.tick();
  q.tick();
  assert.equal(q.list()[0].state,'review');
  assert.equal(launched.length,1);
});

test('a changed source after approval cannot be sent to the worker', t => {
  const {q,view,pause,craftId,launched} = fixture(t);
  const {id,planRef} = pause();
  q.command({action:'approve',id,craftId,planRef});
  view.digest = 'external edit';
  q.tick();
  assert.equal(q.list()[0].state,'review');
  assert.equal(fs.existsSync(path.join(launched[0],'decision.json')),false);
});

test('do not accept missing approval evidence or a blank report', t => {
  const {q,pause,publish,craftId} = fixture(t);
  const {id,planRef} = pause();
  assert.throws(()=>q.command({action:'approve',id,craftId:randomUUID(),planRef}));
  q.command({action:'approve',id,craftId,planRef});
  q.tick();
  publish('running',{status:'RUNNING'});
  publish('result',{status:'COMPLETED',output:'  '});
  q.tick();
  assert.equal(q.list()[0].state,'review');
});

test('concurrency bound, queued cancellation and invalid input', t => {
  const {q,request,launched} = fixture(t);
  assert.throws(()=>q.command({...request,cap:-1}));
  for (let i=0;i<3;i++) q.command({...request,key:randomUUID(),cap:i+1});
  q.tick();
  assert.equal(launched.length,2);
  const pending = q.list().find(x=>x.state==='queued');
  q.command({id:pending.id,action:'cancel'});
  q.tick();
  assert.equal(q.list().find(x=>x.id===pending.id).state,'cancelled');
});
