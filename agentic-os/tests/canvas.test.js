import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Kernel} from '../server/kernel.js';
import {Canvas} from '../server/canvas.js';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'autos-content-'));
  const write = (file,text)=>fs.writeFileSync(path.join(root,file),text);
  const csv = value=>`项目,日期,命中率(%)\n苍耳,2026-05,25\n苍耳,2026-07,61\n苍耳,2026-12,${value}\n风铃,2026-12,91`;
  write('data.csv',csv(80));
  write('minutes.md','# 苍耳项目会议纪要\n2026-07-03 原型通过评审\n2026-12-10 完成交付');
  write('related.txt','项目：苍耳\n技术对标：采用分块压缩');
  write('duplicate.txt','风铃项目\n2026-10-03 扩大试点');
  fs.mkdirSync(path.join(root,'private'));
  write('private/notes.txt','苍耳项目：不能出现的内容');
  const kernel = new Kernel({workspaceDir:root,dbPath:':memory:',llmOptions:{offline:true}});
  const start = (opts={})=>new Canvas(kernel,{bridge:{available:false,close(){}},
    clock:()=>new Date('2026-12-16T00:00:00Z'),...opts});
  const c = start();
  t.after(()=>{c.close();kernel.db.close();fs.rmSync(root,{recursive:true,force:true});});
  return {c,root,write,csv,start,kernel};
}

const ask = (c,intent='分析苍耳项目过去半年的进展')=>c.command({action:'ask',intent});
const types = s=>s.surface.sections.map(x=>x.type);
const trend = s=>s.surface.sections.find(x=>x.type==='trend')?.items || [];

test('one intent assembles date-bounded evidence without mixing projects or inventing points',async t=>{
  const {c} = fixture(t);
  await c.scan();
  const state = await ask(c);
  assert.deepEqual(types(state),['trend','timeline','evidence']);
  assert.deepEqual(trend(state).map(x=>x.value),[61,80]);
  assert.equal(state.surface.sections[1].items.length,2);
  assert.equal(state.sources.length,4);
  assert.doesNotMatch(JSON.stringify(state.surface),/风铃|不能出现|扩大试点/);
  assert.deepEqual(types(await ask(c,'只看指标趋势')),['trend']);
  assert.deepEqual(trend(await ask(c,'分析风铃项目进展')).map(i=>i.value),[91]);
  assert.deepEqual(types(await ask(c,'分析不存在项目进展')),[]);
});

test('point drill-down binds current project to the month across documents, not just the clicked file',async t=>{
  const {c} = fixture(t);
  await c.scan();
  const point=trend(await ask(c)).at(-1);
  const scoped=await c.command({action:'month',id:point.id,hash:point.hash,line:point.line});
  assert.deepEqual(types(scoped),['timeline','trend','evidence']);
  assert.equal(scoped.surface.sections[0].items.length,1);
  assert.equal(scoped.surface.sections[0].items[0].label,'完成交付');
  assert.doesNotMatch(JSON.stringify(scoped.surface),/原型通过/);
  assert.equal(trend(await ask(c,'恢复全景')).length,2);
});

test('the same metric/date with conflicting values retains evidence but is not plotted',async t=>{
  const {c,write}=fixture(t);
  write('extra.csv','项目,日期,命中率(%)\n苍耳,2026-12,97');
  await c.scan();
  const state=await ask(c);
  assert.deepEqual(trend(state).map(x=>x.value),[61]);
  assert.match(state.surface.sections.at(-1).title,/冲突/);
});

test('live change invalidates only one object and old evidence; remove and revoke survive restart',async t=>{
  const {c,write,csv,start,root} = fixture(t);
  await c.scan();
  const first = await ask(c);
  const point = trend(first).at(-1);
  assert.equal((await c.evidence(point)).line,4);
  write('data.csv',csv(85));
  await assert.rejects(c.evidence(point),/变化/);
  await c.scan();
  const next = await c.state();
  assert.equal(next.stats.changed,1);
  assert.equal(trend(next).at(-1).value,85);
  assert.equal(first.surface.sections[1].items[0].hash,next.surface.sections[1].items[0].hash);
  await c.command({action:'access',id:point.id,allowed:false});
  await assert.rejects(c.evidence(trend(next).at(-1)),/授权/);
  const restored = start();
  await restored.scan();
  assert.equal(trend(await restored.state()).length,0);
  fs.unlinkSync(path.join(root,'minutes.md'));
  await restored.scan();
  assert.deepEqual(types(await restored.state()),['evidence']);
  assert.doesNotMatch(JSON.stringify(await restored.state()),/完成交付/);
  const back = await restored.command({action:'access',id:point.id,allowed:true});
  assert.equal(trend(back).at(-1).value,85);
  restored.close();
});

test('a saved intent follows new matching sources, supports recall by meaning and avoids false hits',async t=>{
  const {c,write} = fixture(t);
  await c.scan();
  assert.deepEqual(types(await ask(c,'退租前怎么通知房东')),[]);
  write('A17.txt','提前解除租约的承租人应提前三十日书面告知出租人。');
  await c.scan();
  const state = await c.state();
  assert.equal(state.surface.sections[0].items[0].source,'A17.txt');
  assert.deepEqual(types(await ask(c,'查找 火星矿石')),[]);
  assert.equal((await c.command({action:'reset'})).surface,null);
});

test('unavailable or deleted binary source does not leave stale derived data', async t=>{
  const {start,write,root} = fixture(t);
  let reads=0;
  write('memo.docx','bytes');
  const c=start({bridge:{available:true,async parse(){ reads++;return '苍耳项目\n知识：抽取证据'; },
    async rank(q,d){return d.map(x=>x.id);},close(){}}});
  await c.scan();
  await c.scan();
  assert.equal(reads,1);
  const item=(await ask(c)).surface.sections.at(-1).items.find(x=>x.source==='memo.docx');
  assert.ok(item);
  fs.unlinkSync(path.join(root,'memo.docx'));
  await assert.rejects(c.evidence(item));
  await c.scan();
  assert.doesNotMatch(JSON.stringify(await c.state()),/抽取证据/);
  c.close();
});

test('semantic folders store a query, not results; new files enter and revoked files leave',async t=>{
  const {c,start,write,kernel}=fixture(t);
  await c.scan();
  const original=await ask(c);
  const {folders:[folder]}=await c.command({action:'pin'});
  assert.ok(folder.id);
  assert.equal((await c.command({action:'pin'})).folders.length,1);
  await c.command({action:'access',id:trend(original)[0].id,allowed:false});
  await ask(c,'分析风铃项目进展');
  write('new.txt','苍耳项目\n2026-12-14 新版验证通过');
  const restored=start();
  await restored.scan();
  const opened=await restored.command({action:'recall',id:folder.id});
  assert.equal(trend(opened).length,0);
  assert.match(JSON.stringify(opened.surface),/新版验证通过/);
  assert.doesNotMatch(kernel.db.prepare('SELECT plan FROM canvas_folders').get().plan,/原型通过|新版验证通过/);
  assert.equal((await restored.command({action:'forget',id:folder.id})).folders.length,0);
  await assert.rejects(restored.command({action:'recall',id:folder.id}),/目录/);
  restored.close();
});

test('deictic queries keep the chosen project without hardcoded project names',async t=>{
  const {c}=fixture(t);
  await c.scan();
  await ask(c,'分析苍耳项目的进展');
  assert.equal((await ask(c,'分析这个项目过去半年的进展')).surface.project,'苍耳');
  assert.equal((await ask(c,'只看这个项目的里程碑')).surface.project,'苍耳');
  assert.equal((await ask(c,'只看指标趋势')).surface.months,6);
});

test('date and metric constrain results and long lines have anchored snippets',async t=>{
  const {c,write}=fixture(t);
  write('deep.txt','不相关\n'+'无'.repeat(310)+'液冷回路失效导致散热异常');
  write('now.md','苍耳项目\n2026-12-15 最终评审\n2026-12-14 旧结论');
  write('performance.csv','项目,日期,响应时间(ms),耗电量(Wh)\n苍耳,2026-12,45,120');
  await c.scan();
  const found=(await ask(c,'查找 液冷回路')).surface.sections[0].items[0];
  assert.match(found.label,/液冷回路/);
  assert.equal(found.line,2);
  const yesterday=await ask(c,'看一下昨天苍耳项目相关的所有资料');
  assert.equal(yesterday.surface.project,'苍耳');
  assert.match(JSON.stringify(yesterday.surface),/最终评审/);
  assert.doesNotMatch(JSON.stringify(yesterday.surface),/旧结论/);
  await ask(c);
  const one=await ask(c,'只看响应时间趋势');
  assert.deepEqual(types(one),['trend']);
  assert.equal(trend(one)[0].value,45);
});

test('a brief is bound to the visible revision and rechecks source bytes at export',async t=>{
  const {c,write,csv}=fixture(t);
  await c.scan();
  await ask(c);
  const brief=await ask(c,'生成汇报稿');
  assert.equal(brief.surface.mode,'brief');
  assert.equal(brief.surface.project,'苍耳');
  assert.deepEqual(types(brief),['trend','timeline','evidence']);
  assert.equal((await c.exportSurface(brief.version)).project,'苍耳');
  write('data.csv',csv(89));
  await assert.rejects(c.exportSurface(brief.version),/变化/);
  await c.scan();
  await assert.rejects(c.exportSurface(brief.version),/变化/);
});

test('a slow binary reader cannot block queries or restore a revoked document',async t=>{
  const {start,write}=fixture(t);
  let finish,started;
  const pending = new Promise(resolve=>{started=resolve;});
  const c=start({bridge:{available:true,parse(){started();return new Promise(resolve=>{finish=resolve;});},
    async rank(q,d){return d.map(x=>x.id);},close(){}}});
  await c.scan();
  write('slow.pdf','bytes');
  const scanning=c.scan();
  await pending;
  const timer = setTimeout(()=>finish('苍耳项目\n旧的引用'),800);
  const before=Date.now();
  const state=await ask(c);
  const source=state.sources.find(x=>x.name==='slow.pdf');
  await c.command({action:'access',id:source.id,allowed:false});
  clearTimeout(timer);
  finish('苍耳项目\n旧的引用');
  await scanning;
  assert.ok(Date.now()-before<700);
  assert.doesNotMatch(JSON.stringify((await c.state()).surface),/旧的引用/);
  c.close();
});

test('model may prioritize components but cannot inject code or values',async t=>{
  const {c,kernel}=fixture(t);
  await c.scan();
  kernel.llm.classifyIntent=async()=>({category:'doc',level:'L3'});
  Object.defineProperty(kernel.llm,'configured',{value:true});
  kernel.llm.chat=async()=>JSON.stringify({sections:['timeline','trend','evidence'],value:100});
  const reordered=await ask(c);
  assert.equal(types(reordered)[0],'timeline');
  assert.equal(trend(reordered).at(-1).value,80);
  let requests=0;
  kernel.llm.chat=async()=>{requests++;return JSON.stringify({sections:['script','trend','evidence']});};
  assert.equal(types(await ask(c))[0],'timeline');
  assert.equal(requests,0,'compatible cached order avoids a layout request');
  kernel.llm.models.small='different-layout-model';
  const fallback=await ask(c);
  assert.equal(requests,1,'after a model change the response must be revalidated');
  assert.deepEqual(types(fallback),['trend','timeline','evidence']);
  assert.equal(fallback.surface.layoutSource,'rules');
});

test('suggestions reflect actual indexed subjects and remove a withdrawn project',async t=>{
  const {c} = fixture(t);
  await c.scan();
  const state=await c.state();
  assert.ok(state.projects.includes('风铃'));
  assert.ok(!state.projects.includes('星舟'));
  for(const s of state.sources.filter(s=>['data.csv','duplicate.txt'].includes(s.name)))
    await c.command({action:'access',id:s.id,allowed:false});
  assert.deepEqual((await c.state()).projects,['苍耳']);
});

test('correcting a slow intent takes priority even when the provider ignores cancellation',async t=>{
  const {c,kernel}=fixture(t);
  await c.scan();
  await ask(c);
  const route=kernel.intent.route.bind(kernel.intent);
  let entered,finish;
  const waiting=new Promise(resolve=>{entered=resolve;});
  kernel.intent.route=parsed=>parsed.text.includes('迟到')?
    new Promise(resolve=>{finish=resolve;entered();}):route(parsed);
  const first=ask(c,'分析迟到项目进展');
  await waiting;
  const pending=assert.rejects(first,/中断/);
  const timeout=setTimeout(()=>finish({level:'L3'}),1200);
  const corrected=await ask(c,'分析风铃项目进展');
  clearTimeout(timeout);
  finish({level:'L3'});
  await pending;
  assert.equal(corrected.surface.project,'风铃');
  assert.equal((await c.state()).surface.project,'风铃');
  assert.equal(JSON.parse(kernel.db.prepare('SELECT plan FROM canvas_views').get().plan).project,'风铃');
});

test('a stop during composition preserves the last committed surface and plan',async t=>{
  const {c,kernel}=fixture(t);
  await c.scan();
  const original=await ask(c);
  let entered,finish;
  const waiting=new Promise(resolve=>{entered=resolve;});
  c.bridge={available:true,rank:()=>new Promise(resolve=>{finish=resolve;entered();}),close(){}};
  const next=ask(c,'分析风铃项目进展');
  await waiting;
  const stopped=c.command({action:'stop'});
  finish([]);
  await assert.rejects(next,/中断/);
  assert.deepEqual((await stopped).surface,original.surface);
  assert.equal(JSON.parse(kernel.db.prepare('SELECT plan FROM canvas_views').get().plan).project,'苍耳');
});

test('a rename keeps evidence identity, follows the current path and does not restore a revoked grant',async t=>{
  const {c,root,start}=fixture(t);
  await c.scan();
  const original=trend(await ask(c))[0];
  fs.renameSync(path.join(root,'data.csv'),path.join(root,'lookback.csv'));
  await c.scan();
  const moved=trend(await c.state())[0];
  assert.equal(moved.id,original.id);
  assert.equal(moved.hash,original.hash);
  assert.equal(moved.source,'lookback.csv');
  await c.command({action:'access',id:moved.id,allowed:false});
  fs.renameSync(path.join(root,'lookback.csv'),path.join(root,'again.csv'));
  const restored=start();
  await restored.scan();
  const state=await restored.state();
  assert.equal(state.sources.find(s=>s.name==='again.csv').allowed,false);
  assert.equal(trend(state).length,0);
  restored.close();
});
