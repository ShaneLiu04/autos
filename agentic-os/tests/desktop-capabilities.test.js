import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {DesktopContext} from '../desktop/context.js';
import {CapabilityRegistry} from '../desktop/capabilities.js';

const single=fileURLToPath(new URL('../examples/杭州.md',import.meta.url));
function pair(t,left,right) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'autos-sections-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const ctx=new DesktopContext();
  ctx.selectPair(...[left,right].map((text,i)=>{
    const file=path.join(root,`${i}.md`);
    fs.writeFileSync(file,text);
    return file;
  }));
  return ctx;
}

test('only granted commands are discoverable and UI metadata is detached',async t=>{
  const ctx=new DesktopContext();
  assert.deepEqual(ctx.commands(),[]);
  ctx.select(single);
  const menu=ctx.commands();
  assert.deepEqual(menu.map(c=>c.id),['file.open','file.find','budget.check']);
  menu[0].command='wrong';
  assert.equal(ctx.commands()[0].command,'打开文件');
  for(const item of ctx.commands()){
    assert.equal((await ctx.run(item.command)).capability,item.id);
    assert.equal(Object.values(item).some(v=>typeof v==='function'),false);
  }
  ctx.select(fileURLToPath(new URL('../../docs/metrics-example.md',import.meta.url)));
  assert.deepEqual(ctx.commands().map(c=>c.id),['file.open','file.find','metrics.compare']);
  ctx.clear();
  assert.deepEqual(ctx.commands(),[]);
  assert.deepEqual(pair(t,'old','new').commands().map(c=>c.id),['text.versions']);
});

test('section comparison follows headings across reorder and preserves fenced evidence',async t=>{
  const ctx=pair(t,'# 版本一\r\n## 计划\r\n旧方案\r\n## 范围\r\n不变\r\n## 已移除\r\nA',
    '# 版本二\n## 范围\n不变\n## 计划\n新方案\n```\n## 不是标题\n```\n## 新增\nB');
  const {surface}=await ctx.run('对比正文');
  assert.equal(surface.type,'section-comparison');
  assert.deepEqual(surface.rows.map(r=>[r.name,r.status]),[['计划','改写'],['已移除','删除'],['新增','新增']]);
  assert.deepEqual(surface.rows[0].evidence.map(e=>e.line),[3,5]);
  assert.match(surface.rows[0].evidence[1].raw,/不是标题/);
  assert.equal((await ctx.run('全部章节')).surface.rows.length,4);
  assert.equal((await ctx.run('只看变化')).surface.rows.length,3);
  await assert.rejects(ctx.run('全部指标'),/对比指标/);
  await assert.rejects(ctx.run('全部章节'),/对比正文/);
});

test('repeated titles are never paired by position; plain text compares as one body',async t=>{
  const ctx=pair(t,'## 进度\n甲\n## 进度\n乙','## 进度\n丙');
  const {surface}=await ctx.run('compare text');
  assert.equal(surface.rows.length,1);
  assert.equal(surface.rows[0].status,'重名待核对');
  assert.deepEqual(surface.rows[0].evidence.map(e=>e.raw),['甲','乙','丙']);
  assert.equal((await pair(t,'旧文','新文').run('对比正文')).surface.rows[0].status,'改写');
  assert.deepEqual((await pair(t,'相同','相同').run('对比正文')).surface.rows,[]);
});

test('registry rejects duplicate ids, duplicate shortcuts, writes and ambiguous matches',()=>{
  const spec={id:'test.read',scope:'single',level:'L1',effect:'read',key:1,label:'Read',command:'read',
    match:()=>true,execute:()=>{throw new Error('must not run');}};
  assert.throws(()=>new CapabilityRegistry([spec,spec]),/重复/);
  assert.throws(()=>new CapabilityRegistry([spec,{...spec,id:'test.other'}]),/重复/);
  assert.throws(()=>new CapabilityRegistry([{...spec,effect:'write'}]),/无效/);
  const registry=new CapabilityRegistry([spec,{...spec,id:'test.other',key:2}]);
  assert.throws(()=>registry.resolve('single','read'),/多个/);
});

test('the same command supports interchangeable local providers; replacement cancels a stalled read',{timeout:2000},async()=>{
  for (const label of ['A','B']) {
    const spec={id:'note.count',scope:'single',effect:'read',level:'L1',key:6,label,command:'count',
      match:text=>text==='count',
      execute:({text})=>({result:{summary:`${label}:${text.length}`,method:'length',lines:[]}})};
    const stalled={...spec,id:'note.wait',key:7,command:'wait',match:text=>text==='wait',
      execute:()=>new Promise(()=>{})};
    const ctx=new DesktopContext(undefined,new CapabilityRegistry([spec,stalled]));
    ctx.select(single);
    const pending=ctx.run('wait');
    const rejected=assert.rejects(pending,/取代/);
    assert.equal((await ctx.run('count')).summary,`${label}:${fs.readFileSync(single,'utf8').length}`);
    await rejected;
  }
});

test('superseded providers receive abort; uncooperative late completions cannot publish',async()=>{
  let signal,finish;
  const slow={id:'test.slow',scope:'single',level:'L1',effect:'read',key:1,label:'Slow',command:'slow',
    match:text=>text==='slow',
    execute(snapshot,mode,previous,abort){
      assert.equal(snapshot.identity,undefined);
      signal=abort;
      return new Promise(resolve=>{finish=()=>resolve({result:{summary:'late'}});});
    }};
  const ctx=new DesktopContext(undefined,new CapabilityRegistry([slow]));
  ctx.select(single);
  const pending=ctx.run('slow');
  await assert.rejects(ctx.run('unknown'),/不支持/);
  assert.equal(signal.aborted,true);
  finish();
  await assert.rejects(pending,/取代/);
  const second=ctx.run('slow');
  ctx.clear();
  assert.equal(signal.aborted,true);
  finish();
  await assert.rejects(second,/授权/);
});
