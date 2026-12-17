import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DesktopContext} from '../desktop/context.js';

const head='| 指标 | 数值 | 单位 | 优化方向 |\r\n| --- | ---: | --- | --- |\r\n';
const base=head+`| 首屏 | 120 | ms | 越低越好 |
| 带宽 | 500 | MB/s | 越高越好 |
| 精度 | 90 | % | 越高越好 |
| 旧指标 | 11 | 次 | 越低越好 |
| 精确 | 9007199254740992 | 次 | 越高越好 |`;
const now='# 复验\n'+head+`| 精确 | 9007199254740993 | 次 | 越高越好 |
| 首屏 | 130 | ms | 越低越好 |
| 精度 | 91 | % | 越低越好 |
| 带宽 | 1 | GB/s | 越高越好 |
| 新指标 | 0 | 次 | 越低越好 |`;

function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'autos-pair-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files=[base,now].map((text,i)=>{
    const parent=path.join(dir,String(i));
    fs.mkdirSync(parent);
    const file=path.join(parent,'report.md');
    fs.writeFileSync(file,text);
    return file;
  });
  return {ctx:new DesktopContext(),files};
}

test('pairs match by name, compare precisely, keep conflicts and both original lines',async t=>{
  const {ctx,files}=setup(t);
  ctx.selectPair(...files);
  fs.writeFileSync(files[1],'changed');
  const result=await ctx.run('对比指标');
  const rows=result.surface.rows;
  assert.deepEqual(rows.map(r=>r.status),['退化','单位不同','方向不同','缺失','改善','新增']);
  assert.equal(result.surface.unmatched,4);
  assert.deepEqual(rows[0].evidence.map(e=>[e.role,e.name,e.line]),[['基线','report.md',3],['当前','report.md',5]]);
  assert.equal(rows[0].evidence[1].raw,now.split('\n')[4]);
  assert.equal(rows[3].evidence.length,1);
  assert.equal(rows[5].evidence[0].role,'当前');
  assert.ok(!JSON.stringify(result).includes(path.dirname(files[0])));
  assert.equal((await ctx.run('只看退化项')).surface.rows.length,1);
  assert.equal((await ctx.run('只看待核对')).surface.rows.length,4);
  assert.deepEqual((await ctx.run('全部指标')).surface.rows,rows);
});

test('grants are all-or-nothing, incompatible capabilities cannot read a pair',async t=>{
  const {ctx,files}=setup(t);
  ctx.selectPair(...files);
  await assert.rejects(ctx.run('打开文件'),/单文件/);
  await assert.rejects(ctx.run('查找 首屏'),/单文件/);
  const pending=ctx.run('compare metrics');
  ctx.select(files[0]);
  await assert.rejects(pending,/授权/);
  await assert.rejects(ctx.run('只看退化项'),/先执行/);
  assert.throws(()=>ctx.selectPair(files[0],files[0]),/不同/);
  await assert.rejects(ctx.run('对比指标'),{code:'NO_GRANT'});
  ctx.selectPair(...files);
  assert.equal(ctx.selectPair(files[0],null),null);
  await assert.rejects(ctx.run('对比指标'),{code:'NO_GRANT'});
  ctx.selectPair(...files);
  await ctx.run('stop');
  await assert.rejects(ctx.run('对比指标'),{code:'NO_GRANT'});
});

test('ambiguous or malformed current table is never a partial comparison',async t=>{
  const {ctx,files}=setup(t);
  for (const bad of [now.replace('新指标','首屏'),now.replace('130','NaN'),now.replace('ms',''),now+`\n${now}`]) {
    fs.writeFileSync(files[1],bad);
    ctx.selectPair(...files);
    await assert.rejects(ctx.run('对比指标'),/当前/);
    await assert.rejects(ctx.run('只看退化项'),/先执行/);
  }
});
