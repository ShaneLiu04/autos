import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { manuscript } from '../server/manuscript.js';

const jpeg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z';

function draft() {
  const first = '# Field notes\r\n\r\nOpening 🌊  \r\n\r\n';
  const last = '## Return\r\n\r\n**Edited** & [notes](file:///private)';
  return {
    title: 'Field notes', name: 'draft.md', version: 3, hash: 'a'.repeat(64),
    markdown: first + last, credits: ['A. Chen'],
    sections: [
      { id: 'a', title: 'Field notes', text: first, start: 0, end: first.length, assets: [
        { kind: 'video', source: 'sea.mp4', hash: 'bc'.repeat(32), label: 'Tide',
          start: 1.25, end: 4, poster: { jpeg, ratio: 1 },
          speech: [{ text: 'Listen', start: 2, end: 3, origin: 'subtitle' }] },
      ] },
      { id: 'b', title: 'Return', text: last, start: first.length, end: first.length + last.length,
        assets: [{ kind: 'audio', source: 'waves.wav', hash: 'd'.repeat(64), label: 'Surf', start: 0, end: 8 }] },
    ],
  };
}

test('Markdown without media preserves every byte of current source, including whitespace', async () => {
  const doc = draft();
  for (const section of doc.sections) section.assets = [];
  doc.markdown = '\ufeff' + doc.markdown + '  ';
  assert.deepEqual(await manuscript(doc, 'md'), Buffer.from(doc.markdown));
  await assert.rejects(manuscript(doc, 'pdf'), /format/i);
});

test('Markdown cites media at original UTF-16 offsets, preserving source and input', async () => {
  const doc = draft();
  const original = structuredClone(doc);
  const md = (await manuscript(doc, 'md')).toString();
  assert.ok(md.startsWith(doc.sections[0].text));
  assert.match(md, /Video.*sea\.mp4.*1\.25.*4\.00.*bcbcbcbcbcbc/);
  assert.match(md, /Subtitle.*2\.00.*Listen[\s\S]*## Return/);
  assert.ok(md.indexOf(doc.sections[1].text) > md.indexOf('Listen'));
  assert.match(md, /private\)[\s\S]*Audio.*waves\.wav.*dddddddddddd/);
  assert.deepEqual(doc, original);
});

test('Chinese citations keep untrusted metadata literal', async () => {
  const doc = draft();
  doc.title = '潮汐记录';
  doc.sections[0].assets[0].label = '[go](https://example.org)\n# fake';
  const md = (await manuscript(doc, 'md')).toString();
  assert.match(md, /视频.*sea\.mp4/);
  assert.match(md, /字幕.*Listen/);
  assert.doesNotMatch(md, /\[go\]\(|\n# fake/);
});

test('Word contains editable structured text, local inline JPEG, citations and running furniture', async () => {
  const doc = draft();
  const bytes = await manuscript(doc, 'docx');
  assert.ok(Buffer.isBuffer(bytes));
  const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const xml = await zip.file('word/document.xml').async('string');
  const rels = await zip.file('word/_rels/document.xml.rels').async('string');
  assert.equal(xml.match(/Field notes/g)?.length, 1);
  assert.equal(xml.match(/Return/g)?.length, 1);
  assert.match(xml, /w:pStyle w:val="Heading[12]"/);
  assert.match(xml, /Opening[\s\S]*wp:inline[\s\S]*sea\.mp4.*1\.25.*bcbcbcbcbcbc.*Listen.*Return.*Edited.*waves\.wav.*A\. Chen/s);
  assert.doesNotMatch(xml, /file:|w:hyperlink|\*\*Edited/);
  assert.doesNotMatch(rels, /External/);
  const id = xml.match(/r:embed="([^"]+)"/)[1];
  const rel = rels.match(new RegExp(`<Relationship [^>]*Id="${id}"[^>]*>`))[0];
  assert.match(rel, /\/image"/);
  const target = rel.match(/Target="([^"]+)"/)[1];
  assert.deepEqual(await zip.file(`word/${target}`).async('nodebuffer'), Buffer.from(jpeg, 'base64'));
  assert.match(await zip.file('word/header1.xml').async('string'), /draft\.md/);
  assert.match(await zip.file('word/footer1.xml').async('string'), /PAGE/);
});
