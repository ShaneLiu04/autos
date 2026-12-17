// A minimal Linux guest can export Markdown without installing the optional Office stack.
let AlignmentType, Document, Footer, Header, HeadingLevel, ImageRun, Packer, PageNumber, Paragraph, TextRun;

const english = {
  image: 'Image', video: 'Video', audio: 'Audio', subtitle: 'Subtitle',
  speech: 'Transcript', credits: 'Credits', page: 'Page', unit: 's',
};
const chinese = {
  image: '图片', video: '视频', audio: '音频', subtitle: '字幕',
  speech: '转写', credits: '鸣谢', page: '页码', unit: ' 秒',
};

const clean = text => String(text ?? '').replace(/[\p{Cc}\u2028\u2029]/gu, ' ').trim();
const plain = text => clean(text).replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');

function citations(asset, lang) {
  const range = item => `${item.start.toFixed(2)}–${item.end.toFixed(2)}${lang.unit}`;
  const parts = [lang[asset.kind], asset.source];
  if (asset.kind !== 'image') parts.push(range(asset));
  parts.push(`SHA-256 ${asset.hash.slice(0, 12)}`);
  if (asset.label && asset.label !== asset.source) parts.push(asset.label);
  return [
    parts.map(clean).join(' · '),
    ...(asset.speech ?? []).map(cue =>
      `${cue.origin === 'subtitle' ? lang.subtitle : lang.speech} · ${range(cue)} · ${clean(cue.text)}`),
  ];
}

function markdown(doc, lang) {
  let source = doc.markdown;
  const nl = source.includes('\r\n') ? '\r\n' : '\n';
  // Offsets refer to the unmodified JS string, not UTF-8 byte positions.
  const sections = doc.sections.filter(s => s.assets?.length).sort((a, b) => b.end - a.end);
  for (const { end, assets } of sections) {
    const quotes = assets.flatMap(asset => citations(asset, lang))
      .map(line => `> ${line.replace(/[\\`*_[\]<>!&:~|]/g, '\\$&')}`);
    const block = quotes.join(`${nl}>${nl}`);
    source = source.slice(0, end) + nl + nl + block + nl + nl + source.slice(end);
  }
  return Buffer.from(source);
}

const ink = '202B36', accent = '236361', muted = '536574';
const font = { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' };
const small = { font, size: 19, color: muted };

function heading(text, level) {
  return new Paragraph({
    heading: level, keepNext: true, spacing: { before: 280, after: 150 },
    children: [new TextRun({
      text: plain(text), font, bold: true,
      size: level === HeadingLevel.TITLE ? 50 : level === HeadingLevel.HEADING_1 ? 32 : 26,
      color: level === HeadingLevel.TITLE ? ink : accent,
    })],
  });
}

function paragraphs(section, title) {
  const result = [];
  const name = plain(section.title);
  if (name && name !== title) result.push(heading(name, HeadingLevel.HEADING_1));
  let first = true;
  for (const line of section.text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue;
    const match = line.trim().match(/^#{1,6}\s+(.+?)(?:\s+#+)?$/);
    const text = plain(match?.[1] ?? line);
    const duplicate = first && (text === name || text === title);
    first = false;
    if (duplicate) continue;
    if (match) {
      result.push(heading(text, HeadingLevel.HEADING_2));
      continue;
    }
    const bullet = /^[-*+]\s+/.test(text);
    const runs = text.replace(/^[-*+]\s+/, '').split(/(\*\*[^*]+\*\*)/g);
    result.push(new Paragraph({
      bullet: bullet ? { level: 0 } : undefined,
      children: runs.map((part, i) => new TextRun(i % 2
        ? { text: part.slice(2, -2), bold: true } : part)),
    }));
  }
  return result;
}

function media(asset, lang) {
  const blocks = [];
  const poster = asset.poster;
  if (poster?.jpeg && Number.isFinite(poster.ratio) && poster.ratio > 0) {
    // Fit the frame inside the text column without stretching portrait media.
    const width = Math.min(544, 360 * poster.ratio);
    blocks.push(new Paragraph({
      alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 180, after: 70 },
      children: [new ImageRun({
        type: 'jpg', data: Buffer.from(poster.jpeg, 'base64'),
        transformation: { width, height: width / poster.ratio },
      })],
    }));
  }
  for (const text of citations(asset, lang)) {
    blocks.push(new Paragraph({
      spacing: { after: 100, line: 265 },
      children: [new TextRun({ ...small, text })],
    }));
  }
  return blocks;
}

function word(doc, lang) {
  const title = plain(doc.title);
  const children = [heading(title, HeadingLevel.TITLE)];
  for (const section of doc.sections) {
    children.push(...paragraphs(section, title));
    for (const asset of section.assets ?? []) children.push(...media(asset, lang));
  }
  if (doc.credits?.length) {
    children.push(heading(lang.credits, HeadingLevel.HEADING_1));
    for (const credit of doc.credits) children.push(new Paragraph(plain(credit)));
  }
  const header = new Header({ children: [new Paragraph({
    children: [new TextRun({ ...small, color: accent, bold: true,
      text: `${clean(doc.name)}   /   v${doc.version}` })],
  })] });
  const footer = new Footer({ children: [new Paragraph({
    alignment: AlignmentType.RIGHT,
    children: [new TextRun({ ...small, children: [
      `SHA-256 ${doc.hash.slice(0, 12)}     /     ${lang.page} `, PageNumber.CURRENT,
    ] })],
  })] });
  return Packer.toBuffer(new Document({
    title, creator: 'AutOS',
    styles: { default: { document: {
      run: { font, size: 23, color: ink },
      paragraph: { spacing: { line: 340, after: 145 }, widowControl: true },
    } } },
    sections: [{
      headers: { default: header }, footers: { default: footer }, children,
    }],
  }));
}

export async function manuscript(doc, format) {
  const lang = /\p{Script=Han}/u.test(doc.title) ? chinese : english;
  if (format === 'md') return markdown(doc, lang);
  if (format === 'docx') {
    ({AlignmentType, Document, Footer, Header, HeadingLevel, ImageRun, Packer, PageNumber, Paragraph, TextRun}
      = await import('docx'));
    return word(doc, lang);
  }
  throw new RangeError('Unsupported manuscript format');
}
