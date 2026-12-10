'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const iconv = require('iconv-lite');
const { parseBook, splitIntoChapters, decodeBuffer, detectEncoding } = require('../src/lib/parsers');

async function buildEpub() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
      <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
    <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:title>雪国测试</dc:title>
        <dc:creator>川端测试</dc:creator>
      </metadata>
      <manifest>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
      </manifest>
      <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
    </package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?>
    <html xmlns="http://www.w3.org/1999/xhtml"><body><nav>
      <a href="ch1.xhtml">第一章　雪</a>
      <a href="ch2.xhtml">第二章　夜</a>
    </nav></body></html>`);
  zip.file('OEBPS/ch1.xhtml', `<?xml version="1.0"?>
    <html xmlns="http://www.w3.org/1999/xhtml"><head><title>ch1</title><style>p{color:red}</style></head>
    <body><h1>第一章　雪</h1><p>国境の長いトンネルを抜けると雪国であった。</p><script>alert('x')</script>
    <p>夜の底が白くなった。</p></body></html>`);
  zip.file('OEBPS/ch2.xhtml', `<?xml version="1.0"?>
    <html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第二章　夜</h1><p>雪の降る夜、町は静まり返っていた。</p></body></html>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function buildSplitEpub() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file('META-INF/container.xml', `<?xml version="1.0"?>
    <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
      <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`);
  zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
    <package xmlns="http://www.idpf.org/2007/opf" version="3.0">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:title>拆分章节测试</dc:title>
        <dc:creator>测试作者</dc:creator>
      </metadata>
      <manifest>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        <item id="front" href="front.xhtml" media-type="application/xhtml+xml"/>
        <item id="toc" href="toc.xhtml" media-type="application/xhtml+xml"/>
        <item id="intro" href="intro.xhtml" media-type="application/xhtml+xml"/>
        <item id="t1" href="title1.xhtml" media-type="application/xhtml+xml"/>
        <item id="c1" href="content1.xhtml" media-type="application/xhtml+xml"/>
        <item id="t2" href="title2.xhtml" media-type="application/xhtml+xml"/>
        <item id="c2" href="content2.xhtml" media-type="application/xhtml+xml"/>
        <item id="toc2" href="toc2.xhtml" media-type="application/xhtml+xml"/>
      </manifest>
      <spine>
        <itemref idref="front"/><itemref idref="toc"/><itemref idref="intro"/>
        <itemref idref="t1"/><itemref idref="c1"/><itemref idref="t2"/><itemref idref="c2"/>
        <itemref idref="toc2"/>
      </spine>
    </package>`);
  zip.file('OEBPS/nav.xhtml', `<?xml version="1.0"?>
    <html xmlns="http://www.w3.org/1999/xhtml"><body><nav>
      <a href="title1.xhtml">第一章 起点</a>
      <a href="title2.xhtml">第二章 远方</a>
    </nav></body></html>`);
  zip.file('OEBPS/front.xhtml', '<html><body><p>书名与作者</p></body></html>');
  zip.file('OEBPS/toc.xhtml', '<html><body><p>目次</p><p>第一章 起点</p><p>第二章 远方</p></body></html>');
  zip.file('OEBPS/intro.xhtml', `<html><body><p>${'这是一段放在正文之前的简短引言。'.repeat(8)}</p></body></html>`);
  zip.file('OEBPS/title1.xhtml', '<html><body><p>第一章 起点</p></body></html>');
  zip.file('OEBPS/content1.xhtml', `<html><body><p>${'这是第一章真正的正文内容。'.repeat(12)}</p><p>第一章结束。</p></body></html>`);
  zip.file('OEBPS/title2.xhtml', '<html><body><p>第二章 远方</p></body></html>');
  zip.file('OEBPS/content2.xhtml', `<html><body><p>${'这是第二章真正的正文内容。'.repeat(12)}</p><p>第二章结束。</p></body></html>`);
  zip.file('OEBPS/toc2.xhtml', '<html><body><p>Table of Contents</p><p>第一章 起点</p><p>第二章 远方</p></body></html>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function buildDocx() {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一章 起点</w:t></w:r></w:p>
      <w:p><w:r><w:t>这是 DOCX 的第一段正文。</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第二章 远方</w:t></w:r></w:p>
      <w:p><w:r><w:t>这是 DOCX 的第二段正文。</w:t></w:r></w:p>
    </w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function buildPptx() {
  const zip = new JSZip();
  zip.file('ppt/slides/slide1.xml', `<?xml version="1.0"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody>
        <a:p><a:r><a:t>第一章 海</a:t></a:r></a:p>
        <a:p><a:r><a:t>海は青く、静かだった。</a:t></a:r></a:p>
      </p:txBody></p:sp></p:spTree></p:cSld>
    </p:sld>`);
  zip.file('ppt/slides/slide2.xml', `<?xml version="1.0"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree><p:sp><p:txBody>
        <a:p><a:r><a:t>第二章 风</a:t></a:r></a:p>
        <a:p><a:r><a:t>The wind moved across the water.</a:t></a:r></a:p>
      </p:txBody></p:sp></p:spTree></p:cSld>
    </p:sld>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('TXT: detects chapter headings and decodes UTF-8', async () => {
  const text = '雪夜\n\n第一章 起点\n这是第一段。\n\n第二章 远方\n这是第二段。';
  const result = await parseBook({ buffer: Buffer.from(text, 'utf8'), fileName: '雪夜.txt' });
  assert.equal(result.format, 'TXT');
  assert.equal(result.title, '雪夜');
  assert.equal(result.chapters.length, 2);
  assert.equal(result.chapters[0].title, '第一章 起点');
  assert.match(result.chapters[0].html, /这是第一段/);
});

test('TXT: decodes GBK Chinese novels', async () => {
  const text = '第一章 风起\n这是一个使用 GBK 编码保存的中文段落。\n\n第二章 云涌\n内容继续。';
  const buffer = iconv.encode(text, 'gbk');
  assert.ok(['gb18030', 'gbk'].includes(detectEncoding(buffer)));
  const result = await parseBook({ buffer, fileName: 'gbk-novel.txt' });
  assert.equal(result.chapters.length, 2);
  assert.match(result.chapters[0].html, /这是一个使用/);
  assert.equal(decodeBuffer(buffer).includes('\ufffd'), false);
});

test('TXT: splits a long book without headings into chunks', async () => {
  const paragraph = '这是一段没有章节标题的长篇正文。'.repeat(40);
  const text = Array.from({ length: 30 }, () => paragraph).join('\n\n');
  const chapters = splitIntoChapters(text, '正文', 3000);
  assert.ok(chapters.length > 1);
  assert.equal(chapters[0].title, '第 1 部分');
});

test('EPUB: reads metadata, nav titles, spine and removes scripts', async () => {
  const buffer = await buildEpub();
  const result = await parseBook({ buffer, fileName: '雪国.epub' });
  assert.equal(result.title, '雪国测试');
  assert.equal(result.author, '川端测试');
  assert.equal(result.format, 'EPUB');
  assert.equal(result.chapters.length, 2);
  assert.equal(result.chapters[0].title, '第一章 雪');
  assert.equal(result.chapters[1].title, '第二章 夜');
  assert.match(result.chapters[0].html, /国境の長いトンネル/);
  assert.doesNotMatch(result.chapters[0].html, /<script|alert|color:red/);
});

test('EPUB: merges title-only pages with following content and removes TOC pages', async () => {
  const buffer = await buildSplitEpub();
  const result = await parseBook({ buffer, fileName: 'split.epub' });
  assert.equal(result.chapters.length, 3);
  assert.equal(result.chapters[0].title, '卷首');
  assert.equal(result.chapters[1].title, '第一章 起点');
  assert.equal(result.chapters[2].title, '第二章 远方');
  assert.match(result.chapters[1].html, /第一章真正的正文内容|第一章真正的正文/);
  assert.match(result.chapters[2].html, /第二章真正的正文内容|第二章真正的正文/);
  assert.doesNotMatch(result.chapters.map((chapter) => chapter.title).join('|'), /目次|Table of Contents/);
  assert.equal(result.chapters.some((chapter) => /^第 \d+ 章$/.test(chapter.title)), false);
});

test('EPUB: .edup extension is treated as an EPUB', async () => {
  const buffer = await buildEpub();
  const result = await parseBook({ buffer, fileName: 'novel.edup' });
  assert.equal(result.format, 'EPUB');
  assert.equal(result.chapters.length, 2);
});

test('DOCX: extracts text and chapter headings', async () => {
  const buffer = await buildDocx();
  const result = await parseBook({ buffer, fileName: 'docx-novel.docx' });
  assert.equal(result.format, 'DOCX');
  assert.equal(result.chapters.length, 2);
  assert.equal(result.chapters[0].title, '第一章 起点');
  assert.match(result.chapters[1].html, /第二段正文/);
});

test('PPTX: each slide becomes a chapter with text', async () => {
  const buffer = await buildPptx();
  const result = await parseBook({ buffer, fileName: 'slides.pptx' });
  assert.equal(result.format, 'PPTX');
  assert.equal(result.chapters.length, 2);
  assert.match(result.chapters[0].title, /第一章 海/);
  assert.match(result.chapters[0].html, /海は青く/);
  assert.match(result.chapters[1].html, /The wind moved/);
});

test('TXT: recognises Japanese chapter markers and prologue/epilogue', async () => {
  const text = [
    'プロローグ',
    '这是序幕内容。',
    '第一話 相遇',
    '这是第一话的正文内容。',
    '第二節 离别',
    '这是第二节的正文内容。',
    'あとがき',
    '这是后记内容。',
  ].join('\n');
  const result = await parseBook({ buffer: Buffer.from(text, 'utf8'), fileName: 'japanese.txt' });
  assert.equal(result.chapters.length, 4);
  assert.deepEqual(result.chapters.map((chapter) => chapter.title), [
    'プロローグ',
    '第一話 相遇',
    '第二節 离别',
    'あとがき',
  ]);
  assert.match(result.chapters[1].html, /第一话的正文内容/);
});

test('TXT: ignores table-of-contents lines with dot leaders and page numbers', async () => {
  const text = [
    '第一章 起点 ............ 1',
    '第二章 远方 ............ 12',
    '第一章 起点',
    '正文从这里开始。',
    '第二章 远方',
    '另一段正文。',
  ].join('\n');
  const result = await parseBook({ buffer: Buffer.from(text, 'utf8'), fileName: 'toc.txt' });
  assert.equal(result.chapters.length, 2);
  assert.equal(result.chapters[0].title, '第一章 起点');
  assert.match(result.chapters[0].html, /正文从这里开始/);
});

test('HTML: extracts title and body text', async () => {
  const html = '<html><head><title>潮汐之书</title><style>p{}</style></head><body><h1>第一章</h1><p>海边的风。</p><h1>第二章</h1><p>远处的灯。</p></body></html>';
  const result = await parseBook({ buffer: Buffer.from(html), fileName: 'book.html' });
  assert.equal(result.title, '潮汐之书');
  assert.ok(result.chapters.length >= 2);
  assert.match(result.chapters[0].html, /海边的风/);
});

test('Markdown: strips syntax and keeps chapters', async () => {
  const md = '# 第一章 山林\n\n**清晨**的雾还没有散去。\n\n## 第二章 溪水\n\n`流水`绕过石头。';
  const result = await parseBook({ buffer: Buffer.from(md), fileName: 'book.md' });
  assert.equal(result.format, 'MARKDOWN');
  assert.ok(result.chapters.length >= 2);
  assert.doesNotMatch(result.chapters[0].html, /\*\*|`/);
  assert.match(result.chapters[0].html, /清晨/);
});

test('RTF: extracts basic text', async () => {
  const rtf = '{\\rtf1\\ansi{\\fonttbl{\\f0 SimSun;}}\\f0\\fs24 第一章 雨后\\par 院子里的青苔很绿。\\par}';
  const result = await parseBook({ buffer: Buffer.from(rtf), fileName: 'book.rtf' });
  assert.equal(result.format, 'RTF');
  assert.match(result.chapters[0].html, /院子里的青苔/);
});

test('PDF: extracts text from a real PDF when fixture is available', async (t) => {
  const fixture = path.join(__dirname, '..', 'node_modules', 'pdf-parse', 'test', 'data', '05-versions-space.pdf');
  if (!fs.existsSync(fixture)) {
    t.skip('pdf fixture not found');
    return;
  }
  const result = await parseBook({ buffer: fs.readFileSync(fixture), fileName: 'sample.pdf' });
  assert.equal(result.format, 'PDF');
  assert.ok(result.chapters.length > 0);
  assert.ok(result.wordCount > 0);
});

test('unsupported legacy formats return a friendly error', async () => {
  await assert.rejects(
    () => parseBook({ buffer: Buffer.from('old'), fileName: 'legacy.doc' }),
    /DOCX|不支持/,
  );
});
