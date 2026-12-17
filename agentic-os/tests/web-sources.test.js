import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {WebSources} from '../server/web-sources.js';
import {assemble,planFor} from '../server/surface-plan.js';

const url='https://www.example.com/';
const other=url+'notes';
function fixture(t) {
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  return (fetch,urls=[url],root='workspace')=>new WebSources({db,root,urls,fetch});
}

test('only approved individual HTTPS pages can be fetched',async t=>{
  const open=fixture(t);
  for (const bad of ['http://www.example.com/', 'https://localhost/', 'https://127.0.0.1/',
    'file:///notes','https://user@example.com/',url+'?token=abc','https://*.example.com/']) {
    assert.throws(()=>open(null,[bad]),/HTTPS/);
  }
  const calls=[];
  const web=open(async target=>{
    calls.push(target);
    return {status:200,url:target,text:'<script>hidden</script><p>Example Domain</p><a href="/notes">Details</a>'};
  },[url,other,url]);
  const [first,second]=web.list();
  assert.equal(web.list().length,2);
  assert.equal(first.allowed,false);
  await assert.rejects(web.command({action:'refresh',id:first.id}),/授权/);
  await assert.rejects(web.command({action:'enable',id:url}),/来源/);
  await assert.rejects(web.command({action:'enable',id:first.id,url:other}),/参数/);
  await assert.rejects(web.command({action:'crawl',id:first.id}),/操作/);
  assert.deepEqual(calls,[]);
  const row=await web.command({action:'enable',id:first.id});
  assert.deepEqual(calls,[url]);
  assert.equal(row.allowed,true);
  assert.deepEqual(web.list()[1],second);
  const [doc]=web.docs();
  assert.equal(doc.embedded,false);
  assert.equal(doc.vector.length,128);
  assert.doesNotMatch(doc.text,/hidden|href/);
  const fact=assemble(planFor('Example'),[doc],new Date()).sections[0].items[0];
  assert.equal(fact.url,url);
  assert.equal(fact.lastSuccessfulAt,row.updatedAt);
  assert.ok(row.updatedAt);
  const evidence=web.evidence(fact);
  assert.equal(evidence.url,url);
  assert.equal(evidence.text.split('\n')[evidence.line-1],'Example Domain');
  assert.throws(()=>web.evidence({...fact,line:999}),/行号/);
});

test('failed fetches retain only an existing snapshot; updates invalidate old evidence',async t=>{
  const open=fixture(t);
  let result;
  let web=open(async ()=>{if (!result) throw new Error('offline'); return result;});
  const [{id}]=web.list();
  const failed=await web.command({id,action:'enable'});
  assert.ok(failed.error);
  assert.equal(failed.stale,false);
  assert.equal(failed.lastSuccessfulAt,null);
  assert.deepEqual(web.docs(),[]);
  result={status:200,url,text:'Version one'};
  const ok=await web.command({id,action:'refresh'});
  const ref={id,hash:web.docs()[0].hash,line:1};
  for (result of [null,{status:302,url},{status:404,url,text:'missing'},
    {status:200,url:other,text:'redirected'},{status:200,url,text:'partial',truncated:true}]) {
    const row=await web.command({id,action:'refresh'});
    assert.equal(row.stale,true);
    assert.equal(row.lastSuccessfulAt,ok.lastSuccessfulAt);
    assert.equal(web.evidence(ref).text,'Version one');
  }
  web.close();
  web=open(async ()=>({status:200,url,text:'Version two'}));
  assert.equal(web.docs()[0].facts[0].stale,true);
  assert.equal(web.evidence(ref).stale,true);
  const fresh=await web.command({id,action:'refresh'});
  assert.equal(fresh.stale,false);
  assert.equal(fresh.error,null);
  assert.throws(()=>web.evidence(ref),/变化/);
  assert.equal(web.docs()[0].text,'Version two');
});

test('workspace isolation, config removal and revoke purge persisted data',async t=>{
  const open=fixture(t);
  const fetch=async ()=>({status:200,url,text:'Original'});
  const web=open(fetch);
  const [{id}]=web.list();
  await web.command({action:'enable',id});
  const ref={id,hash:web.docs()[0].hash,line:1};
  const second=open(fetch,[url],'other');
  assert.equal(second.list()[0].allowed,false);
  await second.command({action:'enable',id:second.list()[0].id});
  web.close();
  open(fetch,[]).close();
  assert.equal(open(fetch).list()[0].allowed,false);
  assert.equal(second.docs().length,1);
  assert.throws(()=>open(fetch).evidence(ref),/授权/);
  await second.command({action:'revoke',id:second.list()[0].id});
  assert.deepEqual(open(fetch,[url],'other').docs(),[]);
});

test('revoke wins against in-flight refresh even after reapproval',async t=>{
  let finish;
  let body='First';
  const web=fixture(t)(()=>body?{status:200,url,text:body}:new Promise(resolve=>{finish=resolve;}));
  const [{id}]=web.list();
  await web.command({action:'enable',id});
  const ref={id,hash:web.docs()[0].hash,line:1};
  body=null;
  const pending=web.command({action:'refresh',id});
  await web.command({action:'revoke',id});
  assert.throws(()=>web.evidence(ref),/授权/);
  assert.deepEqual(web.docs(),[]);
  body='New grant';
  await web.command({action:'enable',id});
  finish({status:200,url,text:'Late'});
  await assert.rejects(pending,/授权|失效/);
  assert.equal(web.docs()[0].text,body);
});

test('approved public Example Domain via restricted adapter',{skip:process.env.AUTOS_TEST_LIVE_WEB!=='1'},async t=>{
  const web=fixture(t)();
  const [{id}]=web.list();
  const row=await web.command({action:'enable',id});
  assert.equal(row.error,null);
  assert.match(web.docs()[0].text,/Example Domain/);
  t.diagnostic(`${url} ${row.lastSuccessfulAt}`);
  await web.command({action:'revoke',id});
  assert.deepEqual(web.docs(),[]);
  web.close();
});
