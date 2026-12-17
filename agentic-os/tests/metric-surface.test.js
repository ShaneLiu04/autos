import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DesktopContext} from '../desktop/context.js';

const report = `# 实验

| 指标 | 前值 | 现值 | 优化方向 |
| --- | ---: | ---: | --- |
| 延迟 (ms) | 100 | 120 | 越低越好 |
| 命中率 (%) | 90 | 89 | 越高越好 |
| 错误数 | 0 | 0 | 越低越好 |
| 吞吐 | 0 | 9 | 越高越好 |`;

function fixture(t, text=report) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autos-report-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'metrics.md');
  fs.writeFileSync(file,text);
  let now=0;
  const ctx=new DesktopContext(()=>now);
  ctx.select(file);
  return {ctx,file,expire:()=>{now+=15001;}};
}

test('explicit direction, zero baseline, snapshot provenance and reversible filtering',async t=>{
  const {ctx,file}=fixture(t);
  fs.writeFileSync(file,'replaced');
  const all=await ctx.run('对比指标');
  assert.equal(all.surface.type,'metric-comparison');
  assert.equal(all.surface.source,'metrics.md');
  assert.deepEqual(all.surface.rows.map(r=>r.status),['退化','退化','持平','改善']);
  const filtered=await ctx.run(all.surface.action.command);
  assert.deepEqual(filtered.surface.rows.map(r=>r.line),[5,6]);
  assert.equal(filtered.surface.rows[0].raw,report.split('\n')[4]);
  assert.deepEqual((await ctx.run(filtered.surface.action.command)).surface.rows,all.surface.rows);
  assert.equal(fs.readFileSync(file,'utf8'),'replaced');
});

test('filters do not survive timeout, replacement, unrelated commands or revocation',async t=>{
  const {ctx,file,expire}=fixture(t);
  for (const change of [expire,()=>ctx.select(file),()=>ctx.run('打开文件'),()=>ctx.run('stop')]) {
    ctx.select(file);
    await ctx.run('compare metrics');
    await change();
    await assert.rejects(ctx.run('只看退化项'),/授权|对比指标/);
  }
  ctx.select(file);
  const pending=ctx.run('对比指标');
  ctx.clear();
  await assert.rejects(pending,/授权/);
});

test('invalid metrics fail closed; no regressions is a valid empty view',async t=>{
  for (const text of [report.replace('越低越好','猜测'),report.replace('100','100 ms'),report.replace('90',''),report.replace('吞吐','错误数'),'无表格']) {
    await assert.rejects(fixture(t,text).ctx.run('对比指标'),/指标|第 \d+ 行/);
  }
  const {ctx}=fixture(t,report.replace('120','80').replace('89','91'));
  await ctx.run('对比指标');
  const empty=await ctx.run('regressions only');
  assert.equal(empty.surface.rows.length,0);
  assert.match(empty.summary,/0 项退化/);
});
