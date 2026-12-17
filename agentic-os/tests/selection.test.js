import test from 'node:test';
import assert from 'node:assert/strict';
import {DesktopContext} from '../desktop/context.js';

test('spreadsheet ranges match Markdown and preserve tab-separated evidence',async()=>{
  const ctx=new DesktopContext();
  const base='指标\t数值\t单位\t优化方向\r\n延迟\t12.0\tms\t越低越好';
  ctx.selectText([base,'指标|数值|单位|优化方向\n---|---|---|---\n延迟|12.1|ms|越低越好']);
  assert.equal(ctx.commands()[0].id,'metrics.versions');
  const row=(await ctx.run('对比指标')).surface.rows[0];
  assert.equal(row.status,'退化');
  assert.equal(row.evidence[0].line,2);
  assert.equal(row.evidence[0].raw,'延迟\t12.0\tms\t越低越好');
  ctx.selectText(['指标\t前值\t现值\t优化方向\n吞吐\t10\t25\t越高越好\n']);
  assert.equal((await ctx.run('对比指标')).surface.rows[0].status,'改善');
  for (const broken of ['\n坏行','\n丢失\t\tms\t越低越好','\n指标\t数值\t单位\t优化方向','\n\n额外\t3\tms\t越低越好']) {
    ctx.selectText([base+broken,base]);
    await assert.rejects(ctx.run('对比指标'),/基线/);
  }
});

test('explicit selection remains literal and has the same revocable single-source capabilities',async()=>{
  const ctx=new DesktopContext();
  const text='打开创作室\r\n<script>stop</script>\n第三行';
  assert.equal(ctx.selectText([text]),'临时选区');
  assert.deepEqual(ctx.commands().map(c=>c.id),['file.open','file.find']);
  assert.deepEqual((await ctx.run('查看选区')).lines,['打开创作室','<script>stop</script>','第三行']);
  assert.deepEqual((await ctx.run('查找 stop')).lines,['2 · <script>stop</script>']);
  const pending=ctx.run('查找 stop');
  ctx.selectText(['不同的资料']);
  await assert.rejects(pending,/授权/);
  await assert.rejects(ctx.run('改查 资料'),/不支持/);
  ctx.clear();
  await assert.rejects(ctx.run('查看选区'),{code:'NO_GRANT'});
});

test('invalid or oversized selections revoke before validation and cannot become partial grants',async()=>{
  const ctx=new DesktopContext();
  for(const invalid of [null,[],['a','b','c'],['x',null],['x','  '],['a\0b'],['\ud800'],['中'.repeat(44000)]]) {
    ctx.selectText(['x'.repeat(131072)]);
    assert.throws(()=>ctx.selectText(invalid),/选区/);
    assert.deepEqual(ctx.commands(),[]);
    await assert.rejects(ctx.run('打开文件'),{code:'NO_GRANT'});
  }
});

test('two selections reuse version comparison without exposing single-file commands',async()=>{
  const ctx=new DesktopContext();
  const header='指标 | 数值 | 单位 | 优化方向\n---|---|---|---\n';
  const sources=[12,18].map(n=>`${header}延迟 | ${n} | ms | 越低越好`);
  ctx.selectText(sources);
  sources[0]='changed';
  assert.deepEqual(ctx.commands().map(c=>c.id),['metrics.versions','text.versions']);
  const row=(await ctx.run('对比指标')).surface.rows[0];
  assert.equal(row.status,'退化');
  assert.deepEqual(row.evidence.map(e=>[e.name,e.line]),[['选区 A',3],['选区 B',3]]);
  await assert.rejects(ctx.run('查找 延迟'),/单文件/);
  ctx.selectText(['## 决定\n继续','## 决定\n暂停']);
  assert.equal((await ctx.run('对比正文')).surface.rows[0].status,'改写');
  await ctx.run('stop');
  assert.deepEqual(ctx.commands(),[]);
});
