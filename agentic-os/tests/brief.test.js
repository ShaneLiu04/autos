import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {assemble, interpret} from '../server/surface-plan.js';

// Read both Office packages using the generator's own ZIP dependency.
const Zip = createRequire(import.meta.resolve('pptxgenjs'))('jszip');
const xml = (zip, path) => zip.file(path).async('string');
async function deck(surface) {
  const {createBrief} = await import('../server/brief.js');
  const bytes = await createBrief(surface);
  assert.ok(Buffer.isBuffer(bytes));
  const zip = await Zip.loadAsync(bytes, {checkCRC32:true});
  const slides = await Promise.all(zip.file(/^ppt\/slides\/slide\d+\.xml$/).map(f=>f.async('string')));
  return {zip, slides};
}

test('Surface yields widescreen native Office chart, workbook and cited editable text', async () => {
  const docs = ['日期,时延(ms)\n2026-01,0\n\n2026-02,12.5','2026-02-14 完成联调\n结果待复核'].map((text,i)=>{
    const name = ['指标.csv','记录.md'][i];
    return {id:String(i), name, text, hash:'abcdef1234567890'.repeat(4), facts:interpret(text,name)};
  });
  const {zip,slides} = await deck(assemble({mode:'overview',query:''},docs,new Date()));
  assert.match(await xml(zip,'ppt/presentation.xml'), /<p:sldSz cx="12192000" cy="6858000"/);
  assert.equal(slides.length,3);
  const trend = slides.find(s=>s.includes('<c:chart '));
  for (const line of [2,4]) assert.ok(trend.includes(`指标.csv · L${line} · abcdef123456`));
  assert.match(trend,/时延趋势/);
  assert.match(trend,/ms/);
  const chart = await xml(zip,'ppt/charts/chart1.xml');
  assert.match(chart,/<c:lineChart>[\s\S]*2026-01[\s\S]*2026-02[\s\S]*<c:v>0<\/c:v>[\s\S]*<c:v>12.5<\/c:v>/);
  assert.match(chart,/<c:externalData /);
  const book = zip.file(/^ppt\/embeddings\/.*\.xlsx$/)[0];
  assert.ok((await xml(zip,'ppt/charts/_rels/chart1.xml.rels')).includes(book.name.slice(4)));
  const workbook = await Zip.loadAsync(await book.async('nodebuffer'),{checkCRC32:true});
  assert.match(await xml(workbook,'xl/worksheets/sheet1.xml'),/<v>12\.5<\/v>/);
  assert.match(slides.find(s=>s.includes('项目里程碑')),/2026-02-14.*<a:t>完成联调<\/a:t>.*记录.md · L1 · abcdef123456/s);
  assert.match(slides.find(s=>s.includes('成果与原始证据')),/结果待复核.*记录.md · L2 · abcdef123456/s);
});

test('brief mode bounds pages and text, never creates external links or paths', async () => {
  const item = {label:'<报告>&\0'+'字'.repeat(500),source:'../记录.md',line:7,hash:'a'.repeat(64),
    hyperlink:{url:'https://example.invalid/'}};
  const section = {type:'evidence',title:'摘录',items:Array(100).fill(item)};
  const {zip,slides} = await deck({mode:'brief',title:'报告',sections:Array(100).fill(section)});
  assert.ok(slides.length>1 && slides.length<=24);
  assert.match(slides[0],/&lt;报告&gt;&amp;/);
  assert.doesNotMatch(slides.join(''),/\0|字{181}|hlinkClick/);
  assert.ok(Object.keys(zip.files).every(path=>!path.includes('记录')));
  for (const f of zip.file(/\.rels$/)) assert.doesNotMatch(await f.async('string'),/TargetMode="External"/);
});

test('no data or uncited values produce no invented chart', async () => {
  const {slides,zip} = await deck({sections:[{type:'timeline',items:[]},{type:'trend',items:[{value:42}]}]});
  assert.equal(slides.length,1);
  assert.match(slides[0],/暂无可引用内容/);
  assert.equal(zip.file(/chart\d+\.xml$/).length,0);
});
