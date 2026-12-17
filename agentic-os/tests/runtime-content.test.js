import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {crc32} from 'node:zlib';
import {RuntimeContent} from '../server/runtime-content.js';

const skip = !existsSync(new URL('../build/craft/java.args', import.meta.url)) && !process.env.AUTOS_REQUIRE_CRAFT;

test('content boundary accepts bytes and basenames only', async () => {
  const content = new RuntimeContent();
  for (const name of ['../a.pdf', 'a\\b.pdf', 'C:a.pdf', 'a.exe'])
    await assert.rejects(content.parse(name, Buffer.alloc(0)), /name|format/);
  await assert.rejects(content.parse('a.pdf', 'file.pdf'), /Buffer/);
  content.close();
  assert.equal(content.available, false);
  await assert.rejects(content.rank('x', []), /unavailable/);
});

test('Java runtime ranks Chinese and English without merging equal documents', {skip}, async t => {
  const content = new RuntimeContent();
  t.after(() => content.close());
  assert.ok(content.available, 'run scripts/prepare-craft.py first');
  const docs = ['budget', '项目交付风险', '项目交付风险'].map((text,i) => ({id:`${i}`, text}));
  const [a,b] = await Promise.all([content.rank('交付风险有哪些', docs), content.rank('BUDGET', docs)]);
  assert.deepEqual(a, ['1','2','0']);
  assert.deepEqual(b, ['0','1','2']);
});

// Minimal stored ZIP, so Office fixtures never need files, Office or network access.
function zip(entries) {
  const local = [], central = [];
  let offset = 0;
  for (const [path,xml] of Object.entries(entries)) {
    const name = Buffer.from(path), data = Buffer.from(xml);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20,4);
    h.writeUInt32LE(crc32(data),14);
    h.writeUInt32LE(data.length,18); h.writeUInt32LE(data.length,22);
    h.writeUInt16LE(name.length,26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50); h.copy(c,6,4); c.writeUInt32LE(offset,42);
    local.push(h,name,data); central.push(c,name);
    offset += h.length + name.length + data.length;
  }
  const end = Buffer.alloc(22), directory = Buffer.concat(central);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(local.length/3,8); end.writeUInt16LE(local.length/3,10);
  end.writeUInt32LE(directory.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,directory,end]);
}

test('Java runtime extracts documents and recovers after malformed input', {skip}, async t => {
  const content = new RuntimeContent();
  t.after(() => content.close());
  await assert.rejects(content.parse('oops.pdf', Buffer.from('invalid')));
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R
/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >> endobj
4 0 obj << >> stream
BT /F1 12 Tf 10 200 Td (Delivery) Tj ET
endstream
endobj
trailer << /Root 1 0 R /Size 5 >>
%%EOF`;
  assert.equal(await content.parse('report.pdf', Buffer.from(pdf)), 'Delivery');
  assert.equal(await content.parse('note.MD', Buffer.from('# 风险\r\n待确认')), '# 风险\n\n待确认');
  const ns = 'http://schemas.openxmlformats.org';
  const rel = `${ns}/officeDocument/2006/relationships`;
  const relationships = (type,target) => `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`;
  const office = (path,type,entries) => zip({
    '[Content_Types].xml': `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${type}.main+xml"/></Types>`,
    '_rels/.rels': relationships('officeDocument',path), ...entries
  });
  const doc = office('word/document.xml','wordprocessingml.document',{
    'word/document.xml': `<w:document xmlns:w="${ns}/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>交付报告</w:t></w:r></w:p></w:body></w:document>`
  });
  assert.match(await content.parse('报告.docx',doc), /交付报告/);
  const sheet = `${ns}/spreadsheetml/2006/main`;
  const book = office('xl/workbook.xml','spreadsheetml.sheet',{
    'xl/workbook.xml': `<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${sheet}"><sheetData><row r="1"><c r="A1"><v>456</v></c></row></sheetData></worksheet>`
  });
  assert.match(await content.parse('data.xlsx',book), /Sales[\s\S]*456/);
});
