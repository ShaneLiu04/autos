import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createAppServer} from '../server/index.js';

async function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autos-system-'));
  const [workspaceDir,dataDir,exportDir]=['source','state','out'].map(n=>path.join(dir,n));
  for (const d of [workspaceDir,dataDir,exportDir]) fs.mkdirSync(d);
  const write=n=>fs.writeFileSync(path.join(workspaceDir,'metrics.csv'),`项目,日期,速度(ms)\n蓝鲸,2025-04,${n}\n`);
  write(19);
  fs.writeFileSync(path.join(workspaceDir,'note.md'),'# 蓝鲸项目\n2025-04-01 验收\nTODO');
  let app;
  let offline=false, fetched=0;
  const page='https://www.example.com/';
  const stop=async()=>{
    if (!app) return;
    await new Promise(resolve=>app.server.close(resolve));
    app.kernel.db.close();
    app=null;
  };
  t.after(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true});});
  const open=async()=>{
    await stop();
    app=createAppServer({workspaceDir,dataDir,exportDir,canvas:true,llmOptions:{offline:true},
      webUrls:[page],webFetch:async url=>{
        fetched++;
        if (offline) throw Error('offline');
        return {status:200,url,text:'<h1>蓝鲸项目</h1><p>2025-04-03 已完成外部核验</p>'};
      }});
    await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
    const url=`http://127.0.0.1:${app.server.address().port}/`;
    const cookies=(await fetch(url)).headers.getSetCookie().map(c=>c.split(';')[0]);
    const cookie=cookies.join('; ');
    const csrf=cookies.find(c=>c.includes('_csrf=')).split('=')[1];
    const call=async(route,body,expected=200)=>{
      const resp=await fetch(`${url}api/${route}`,{method:body?'POST':'GET',
        headers:{cookie,'content-type':'application/json','x-matrix-csrf':csrf},body:body?JSON.stringify(body):undefined});
      const text=await resp.text();
      assert.equal(resp.status,expected,text.slice(0,180));
      return body?.action==='audit'?text:JSON.parse(text);
    };
    const canvas=body=>call('canvas',body);
    await app.space.scanning;
    return {call,canvas,control:body=>call('control',body),scan:()=>app.space.scan()};
  };
  return {open,write,exportDir,offline:()=>{offline=true;},fetched:()=>fetched};
}

const ask={action:'ask',intent:'分析蓝鲸项目进展'};
test('cold and warm workspace, persisted view order, partial change, explicit reset',async t=>{
  const f=await fixture(t);
  let api=await f.open();
  await api.canvas(ask);
  const cold=(await api.control()).cache;
  assert.equal(cold.content.misses,2);
  assert.equal(cold.last.viewerHit,false);
  await api.canvas({action:'pin'});
  await api.control({action:'preference',first:'timeline'});
  assert.equal((await api.canvas()).surface.sections[0].type,'timeline');
  await api.canvas(ask);
  api=await f.open();
  const warm=(await api.control()).cache;
  assert.equal(warm.content.hits,2);
  assert.ok(warm.viewer.hits>0);
  assert.equal(warm.preferences.first,'timeline');
  f.write(27);
  await api.scan();
  const latest=await api.canvas();
  assert.equal(latest.surface.sections.find(s=>s.type==='trend').items[0].value,27);
  assert.equal((await api.control()).cache.content.invalidations,1);
  await api.control({action:'clear-viewer'});
  assert.equal((await api.control()).cache.viewer.entries,0);
  await api.control({action:'forget-personalization'});
  assert.equal((await api.canvas()).surface,null);
  api=await f.open();
  const clean=(await api.control()).cache;
  assert.equal(clean.folders,0);
  assert.equal(clean.preferences.first,'auto');
  assert.equal(clean.content.entries,2);
});

test('no automatic web request, opt-in merge, offline evidence and immediate removal',async t=>{
  const f=await fixture(t);
  const {control,canvas,call}=await f.open();
  const [{id}]=(await control()).web;
  const change=operation=>control({action:'web',operation,id});
  await canvas(ask);
  assert.equal(f.fetched(),0);
  await change('enable');
  const item=(await canvas()).surface.sections.flatMap(s=>s.items).find(i=>i.id===id && i.line===2);
  assert.match(item.label,/外部核验/);
  const endpoint=`canvas/evidence?id=${id}&line=${item.line}&hash=${item.hash}`;
  assert.equal((await call(endpoint)).stale,false);
  const scoped=await canvas({action:'month',id,hash:item.hash,line:item.line});
  assert.equal(scoped.surface.month,'2025-04');
  assert.match(JSON.stringify(scoped.surface),/原型验收|验收/);
  f.offline();
  await change('refresh');
  assert.equal((await call(endpoint)).stale,true);
  await change('revoke');
  await call(endpoint,null,409);
  assert.doesNotMatch(JSON.stringify((await canvas()).surface),/外部核验/);
  assert.equal(f.fetched(),2);
});

test('batch control: deliberate grant, real markdown delivery and durable revoke',async t=>{
  const f=await fixture(t);
  const {control,call}=await f.open();
  const {documents}=await control();
  const preview=()=>control({action:'preview',ids:documents.map(d=>d.id),formats:['md']});
  const first=await preview();
  await control({action:'reject',token:first.token});
  assert.deepEqual(fs.readdirSync(f.exportDir),[]);
  await control({action:'grant'});
  const second=await preview();
  await control({action:'approve',token:second.token});
  assert.deepEqual(fs.readdirSync(f.exportDir),second.files);
  const third=await preview();
  await control({action:'revoke'});
  await call('control',{action:'approve',token:third.token},409);
  const events=(await control({action:'audit'})).trim().split('\n').map(s=>JSON.parse(s));
  assert.ok(events.some(e=>e.outcome==='written'));
  assert.ok(events.some(e=>e.outcome==='denied'));
  assert.equal((await (await f.open()).control()).granted,false);
});

test('one system origin shares a grant across canvas, editor, travel and exports',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'autos-hub-'));
  const workspaceDir=path.join(base,'ws');
  fs.mkdirSync(workspaceDir);
  fs.writeFileSync(path.join(workspaceDir,'trip.md'),'# Travel\n## 行程\n走路\n## 预算\n- 住宿：1800 元');
  const app=createAppServer({workspaceDir,dataDir:path.join(base,'db'),system:true,llmOptions:{offline:true}});
  t.after(async()=>{
    await new Promise(resolve=>app.server.close(resolve));
    app.kernel.db.close();
    fs.rmSync(base,{recursive:true,force:true});
  });
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${app.server.address().port}/`;
  const page=await fetch(url);
  assert.equal(page.headers.get('x-autos-profile'),'autos_system');
  const jar=page.headers.getSetCookie().map(s=>s.split(';')[0]);
  const headers={cookie:jar.join('; '),'x-matrix-csrf':jar.find(s=>s.startsWith('autos_system_csrf=')).split('=')[1],
    'content-type':'application/json'};
  const api=async(route,body)=>(await fetch(url+'api/'+route,{headers,method:body?'POST':'GET',body:JSON.stringify(body)})).json();
  await app.space.scanning;
  const item=(await api('canvas')).sources[0];
  assert.deepEqual((await api('workspace')).files,['trip.md']);
  assert.equal((await api('workspace',{action:'open',file:'trip.md'})).view.total,1800);
  assert.equal((await api('control')).documents.length,1);
  assert.equal((await api('studio')).drafts.length,1);
  await api('canvas',{action:'access',id:item.id,allowed:false});
  assert.deepEqual((await api('workspace')).files,[]);
  assert.ok((await api('workspace',{action:'open',file:'trip.md'})).error);
  assert.equal((await api('control')).documents.length,0);
  assert.equal((await api('studio')).drafts.length,0);
  assert.equal((await fetch(url+'api/state',{headers})).status,404);
});
