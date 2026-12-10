'use strict';

const path = require('path');
const JSZip = require('jszip');
const iconv = require('iconv-lite');
const jschardet = require('jschardet');
const mammoth = require('mammoth');
const pdfParse = require('pdf-parse');
const sanitizeHtml = require('sanitize-html');

const TEXT_EXTENSIONS = new Set(['.txt', '.text', '.md', '.markdown', '.html', '.htm', '.xhtml', '.rtf']);
const CONTAINER_EXTENSIONS = new Set(['.epub', '.edup', '.docx', '.pptx', '.pdf']);
const SUPPORTED_EXTENSIONS = new Set([...TEXT_EXTENSIONS, ...CONTAINER_EXTENSIONS]);

const CHAPTER_RE = /^[\s　]{0,6}(?:第[0-9０-９零〇一二三四五六七八九十百千万两]+[章节節回巻卷部篇集话話幕]|[卷巻][0-9０-９零〇一二三四五六七八九十百千万两]+|(?:chapter|part)\s+[0-9ivxlcdm]+|[序楔引]章?|楔子|序言|前言|后记|後記|尾声|終章|终章|番外編?|外传|外伝|あとがき|まえがき|プロローグ|エピローグ|幕間|prologue|epilogue).*$/i;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeEntities(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lsquo;|&rsquo;/gi, "'");
}

function safeCodePoint(code) {
  try {
    return Number.isFinite(code) ? String.fromCodePoint(code) : '';
  } catch {
    return '';
  }
}

function stripTags(value) {
  return decodeEntities(String(value).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function normalizeText(value) {
  return String(value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function textToHtml(text) {
  const paragraphs = normalizeText(text)
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!paragraphs.length) return '<p>（本页没有可提取的文字）</p>';
  return paragraphs.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n');
}

function cleanEpubHtml(html) {
  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'br', 'hr', 'div', 'em', 'i', 'strong', 'b', 'u', 's', 'span',
      'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li',
      'ruby', 'rt', 'rp', 'sub', 'sup', 'small', 'figure', 'figcaption',
    ],
    allowedAttributes: {},
    allowedSchemes: [],
    disallowedTagsMode: 'discard',
  })
    .replace(/<div\b[^>]*>/gi, '<p>')
    .replace(/<\/div>/gi, '</p>')
    .replace(/<p>\s*<\/p>/gi, '')
    .replace(/<p>(?:\s*<br\s*\/?>\s*)+<\/p>/gi, '');
}

function htmlToText(html) {
  return stripTags(
    String(html)
      .replace(/<head[\s\S]*?<\/head>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<(?:br|hr)\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|h[1-6]|li|blockquote|tr)>/gi, '\n'),
  );
}

function cleanTitle(value, fallback) {
  const title = stripTags(value || '')
    .replace(/^\s*#+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return title || fallback;
}

function detectEncoding(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'utf8';
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return 'utf16le';
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return 'utf16be';

  const utf8Text = buffer.toString('utf8');
  const bad = (utf8Text.match(/\ufffd/g) || []).length;
  if (bad === 0) return 'utf8';

  let guess = null;
  try {
    guess = jschardet.detect(buffer.subarray(0, Math.min(buffer.length, 200000)));
  } catch {
    guess = null;
  }
  const map = {
    'utf-8': 'utf8',
    utf8: 'utf8',
    ascii: 'utf8',
    gb2312: 'gbk',
    gbk: 'gbk',
    gb18030: 'gb18030',
    big5: 'big5',
    'big5-hkscs': 'big5',
    shift_jis: 'shift_jis',
    'shift-jis': 'shift_jis',
    sjis: 'shift_jis',
    'euc-jp': 'euc-jp',
    'iso-2022-jp': 'iso-2022-jp',
    'utf-16le': 'utf16le',
    'utf-16be': 'utf16be',
    'windows-1252': 'gbk',
  };
  const encoding = guess && map[String(guess.encoding || '').toLowerCase()];
  if (encoding && iconv.encodingExists(encoding)) {
    const decoded = iconv.decode(buffer, encoding);
    if (!decoded.includes('\ufffd')) return encoding;
  }
  for (const candidate of ['gb18030', 'shift_jis', 'big5', 'euc-jp']) {
    const decoded = iconv.decode(buffer, candidate);
    if (!decoded.includes('\ufffd')) return candidate;
  }
  return 'utf8';
}

function decodeBuffer(buffer) {
  const encoding = detectEncoding(buffer);
  let text;
  try {
    text = iconv.decode(buffer, encoding);
  } catch {
    text = buffer.toString('utf8');
  }
  return text.replace(/^\ufeff/, '');
}

function isHeadingLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 80) return false;
  if (/[。！？!?；;，,]$/.test(trimmed)) return false;
  if (/[.…·]{2,}\s*\d+\s*$/.test(trimmed)) return false;
  if (/^\s*#{1,6}\s+\S/.test(line)) return true;
  return CHAPTER_RE.test(trimmed);
}

function isTocLike(title, text) {
  const label = String(title || '').trim();
  const opening = String(text || '').slice(0, 160).trim();
  if (/^(目次|目录|目錄|contents|table of contents|目录页)$/i.test(label)) return true;
  if (/^(table of contents|contents|目次|目录|目錄)\b/i.test(opening)) return true;
  if (opening.length < 500 && !/[。！？!?]/.test(opening)) {
    const chapterMentions = (opening.match(/(?:第[0-9０-９零〇一二三四五六七八九十百千万两]+[章节節回巻卷部篇集话話幕]|chapter\s+\d+)/gi) || []).length;
    if (chapterMentions >= 4) return true;
  }
  return false;
}

function stripMarkdownLine(line) {
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*[-+*]\s+/, '· ')
    .replace(/^\s*>\s?/, '');
}

function markdownToText(text) {
  return normalizeText(text)
    .split('\n')
    .map((line) => stripMarkdownLine(line))
    .join('\n');
}

function splitIntoChapters(text, fallbackTitle = '正文', targetSize = 14000) {
  const normalized = normalizeText(text);
  if (!normalized) return [];

  const lines = normalized.split('\n');
  const headingIndexes = [];
  lines.forEach((line, index) => {
    if (isHeadingLine(line)) headingIndexes.push(index);
  });

  if (headingIndexes.length >= 2) {
    const chapters = [];
    const first = headingIndexes[0];
    const intro = lines.slice(0, first).join('\n').trim();
    if (stripTags(intro).length > 80) {
      chapters.push({ title: '卷首', html: textToHtml(intro) });
    }
    for (let i = 0; i < headingIndexes.length; i += 1) {
      const start = headingIndexes[i];
      const end = headingIndexes[i + 1] ?? lines.length;
      const title = cleanTitle(lines[start], `第 ${i + 1} 章`);
      const body = lines.slice(start + 1, end).join('\n').trim();
      if (stripTags(body).length < 2) continue;
      chapters.push({ title, html: textToHtml(body) });
    }
    if (chapters.length >= 2) return chapters;
  }

  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (!paragraphs.length) return [{ title: fallbackTitle, html: textToHtml(normalized) }];
  if (normalized.length <= targetSize) {
    return [{ title: fallbackTitle, html: textToHtml(normalized) }];
  }

  const chunks = [];
  let current = [];
  let size = 0;
  for (const paragraph of paragraphs) {
    if (size > 0 && size + paragraph.length > targetSize) {
      chunks.push(current.join('\n\n'));
      current = [];
      size = 0;
    }
    current.push(paragraph);
    size += paragraph.length + 2;
  }
  if (current.length) chunks.push(current.join('\n\n'));
  return chunks.map((chunk, index) => ({
    title: `第 ${index + 1} 部分`,
    html: textToHtml(chunk),
  }));
}

function countCharacters(chapters) {
  return chapters.reduce((sum, chapter) => sum + htmlToText(chapter.html).replace(/\s/g, '').length, 0);
}

function titleFromText(text, fallback) {
  const line = normalizeText(text).split('\n').map((l) => l.trim()).find(Boolean);
  if (!line) return fallback;
  const candidate = cleanTitle(stripMarkdownLine(line), '');
  if (!candidate || candidate.length > 42) return fallback;
  if (isHeadingLine(line)) return fallback;
  return candidate;
}

function extensionOf(fileName) {
  return path.extname(String(fileName || '')).toLowerCase();
}

function attr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? decodeEntities(match[2] ?? match[3] ?? '') : '';
}

function resolveZipPath(baseDir, href) {
  let clean = String(href || '').split('#')[0];
  try { clean = decodeURIComponent(clean); } catch { /* keep */ }
  if (!clean) return '';
  if (clean.startsWith('/')) return path.posix.normalize(clean.slice(1));
  return path.posix.normalize(path.posix.join(baseDir, clean));
}

async function readEpub(buffer, fileName) {
  const zip = await JSZip.loadAsync(buffer);
  const containerFile = zip.file('META-INF/container.xml');
  let opfPath = null;
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const match = /<rootfile\b[^>]*full-path\s*=\s*["']([^"']+)["']/i.exec(containerXml);
    if (match) opfPath = decodeURIComponent(match[1]);
  }
  if (!opfPath) {
    const candidate = Object.keys(zip.files).find((name) => name.toLowerCase().endsWith('.opf'));
    if (candidate) opfPath = candidate;
  }
  if (!opfPath) throw new Error('无法读取 EPUB 目录（缺少 OPF 文件）');

  const opfFile = zip.file(opfPath);
  if (!opfFile) throw new Error('EPUB 文件不完整：找不到 OPF 文件');
  const opf = await opfFile.async('string');
  const opfDir = path.posix.dirname(opfPath);

  const titleMatch = /<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i.exec(opf);
  const creatorMatch = /<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i.exec(opf);
  const bookTitle = titleMatch ? cleanTitle(titleMatch[1], '') : '';
  const author = creatorMatch ? cleanTitle(creatorMatch[1], '') : '';

  const manifest = new Map();
  const itemRe = /<item\b[^>]*>/gi;
  let itemMatch;
  while ((itemMatch = itemRe.exec(opf))) {
    const tag = itemMatch[0];
    const id = attr(tag, 'id');
    const href = attr(tag, 'href');
    if (!id || !href) continue;
    manifest.set(id, {
      href,
      mediaType: attr(tag, 'media-type'),
      properties: attr(tag, 'properties'),
    });
  }

  const spineIds = [];
  const itemrefRe = /<itemref\b[^>]*>/gi;
  let itemrefMatch;
  while ((itemrefMatch = itemrefRe.exec(opf))) {
    const idref = attr(itemrefMatch[0], 'idref');
    if (idref) spineIds.push(idref);
  }

  const navTitles = new Map();
  const navItem = [...manifest.values()].find((item) => item.properties.split(/\s+/).includes('nav'));
  if (navItem) {
    const navPath = resolveZipPath(opfDir, navItem.href);
    const navFile = zip.file(navPath);
    if (navFile) {
      const navHtml = await navFile.async('string');
      const anchorRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let anchor;
      while ((anchor = anchorRe.exec(navHtml))) {
        const target = resolveZipPath(path.posix.dirname(navPath), anchor[1]);
        const label = cleanTitle(anchor[2], '');
        if (target && label) navTitles.set(target, label);
      }
    }
  }

  if (!navTitles.size) {
    const ncxItem = [...manifest.values()].find((item) => item.mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(item.href));
    if (ncxItem) {
      const ncxPath = resolveZipPath(opfDir, ncxItem.href);
      const ncxFile = zip.file(ncxPath);
      if (ncxFile) {
        const ncx = await ncxFile.async('string');
        const navPointRe = /<navPoint\b[\s\S]*?<text>([\s\S]*?)<\/text>[\s\S]*?<content\b[^>]*src\s*=\s*["']([^"']+)["']/gi;
        let nav;
        while ((nav = navPointRe.exec(ncx))) {
          const target = resolveZipPath(opfDir, nav[2]);
          const label = cleanTitle(nav[1], '');
          if (target && label) navTitles.set(target, label);
        }
      }
    }
  }

  const candidates = [];
  for (let i = 0; i < spineIds.length; i += 1) {
    const item = manifest.get(spineIds[i]);
    if (!item) continue;
    if (item.mediaType && !/html|xml/.test(item.mediaType)) continue;
    const fullPath = resolveZipPath(opfDir, item.href);
    const file = zip.file(fullPath);
    if (!file) continue;
    const raw = await file.async('string');
    const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(raw);
    const body = bodyMatch ? bodyMatch[1] : raw;
    const bodyText = htmlToText(body);
    const cleaned = cleanEpubHtml(body);
    const text = stripTags(cleaned) || bodyText;
    if (text.length < 2) continue;

    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(body);
    const navTitle = cleanTitle(navTitles.get(fullPath), '');
    const heading = headingMatch ? cleanTitle(headingMatch[1], '') : '';
    if (isTocLike(navTitle || heading, bodyText)) continue;

    candidates.push({
      title: navTitle || heading,
      navTitle,
      heading,
      html: stripTags(cleaned).length >= 2 ? cleaned : textToHtml(bodyText),
      text,
    });
  }

  const firstNavIndex = candidates.findIndex((candidate) => candidate.navTitle);
  const cleanedCandidates = candidates.filter((candidate, index) => {
    if (firstNavIndex > -1 && index < firstNavIndex && !candidate.navTitle && !candidate.heading && candidate.text.length < 50) {
      return false;
    }
    return true;
  });

  const isTitlePage = (candidate) => {
    const title = String(candidate.navTitle || candidate.heading || '').replace(/\s+/g, ' ').trim();
    if (!title) return false;
    const text = String(candidate.text || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 80) return false;
    return text === title || text.includes(title) || title.includes(text) || text.length <= Math.max(20, title.length + 4);
  };

  const merged = [];
  for (let i = 0; i < cleanedCandidates.length; i += 1) {
    const current = cleanedCandidates[i];
    if (isTitlePage(current)) {
      const title = current.navTitle || current.heading;
      let html = current.html;
      let nextIndex = i + 1;
      let appended = false;
      while (nextIndex < cleanedCandidates.length) {
        const next = cleanedCandidates[nextIndex];
        if (next.navTitle && next.navTitle !== title) break;
        html += next.html;
        appended = true;
        nextIndex += 1;
        if (!isTitlePage(next)) break;
      }
      if (appended) {
        merged.push({ title, navTitle: current.navTitle, html });
        i = nextIndex - 1;
        continue;
      }
    }
    merged.push({
      title: current.title,
      navTitle: current.navTitle,
      html: current.html,
    });
  }

  const navPositions = merged
    .map((chapter, index) => (chapter.navTitle ? index : -1))
    .filter((index) => index >= 0);
  const firstNavChapter = navPositions.length ? navPositions[0] : -1;
  const lastNavChapter = navPositions.length ? navPositions[navPositions.length - 1] : -1;
  const chapters = merged.map((chapter, index) => {
    let chapterTitle = chapter.title;
    if (!chapterTitle) {
      if (firstNavChapter > 0 && index < firstNavChapter) chapterTitle = '卷首';
      else if (lastNavChapter >= 0 && index > lastNavChapter) chapterTitle = '附记';
      else chapterTitle = `第 ${index + 1} 章`;
    }
    return {
      title: cleanTitle(chapterTitle, `第 ${index + 1} 章`),
      html: chapter.html,
    };
  });

  if (!chapters.length) {
    const allText = await extractEpubFallbackText(zip);
    if (!allText) throw new Error('EPUB 中没有可提取的文字');
    return {
      title: bookTitle || titleFromText(allText, fileName) || cleanTitle(path.basename(fileName, path.extname(fileName))),
      author,
      format: 'EPUB',
      chapters: splitIntoChapters(allText),
      wordCount: 0,
    };
  }

  return {
    title: bookTitle || cleanTitle(path.basename(fileName, path.extname(fileName))),
    author,
    format: 'EPUB',
    chapters,
    wordCount: 0,
  };
}

async function extractEpubFallbackText(zip) {
  const names = Object.keys(zip.files).filter((name) => /\.(x?html?)$/i.test(name)).sort();
  const parts = [];
  for (const name of names) {
    try {
      const raw = await zip.file(name).async('string');
      const text = htmlToText(raw);
      if (text) parts.push(text);
    } catch { /* ignore */ }
  }
  return parts.join('\n\n');
}

async function readPptx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number((a.match(/slide(\d+)/) || [])[1] || 0);
      const nb = Number((b.match(/slide(\d+)/) || [])[1] || 0);
      return na - nb;
    });
  if (!slideFiles.length) throw new Error('PPTX 中没有找到幻灯片');

  const chapters = [];
  for (let i = 0; i < slideFiles.length; i += 1) {
    const xml = await zip.file(slideFiles[i]).async('string');
    const paragraphs = [];
    const pRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/gi;
    let pMatch;
    while ((pMatch = pRe.exec(xml))) {
      const runs = [];
      const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/gi;
      let tMatch;
      while ((tMatch = tRe.exec(pMatch[1]))) runs.push(decodeEntities(tMatch[1]));
      const text = runs.join('').trim();
      if (text) paragraphs.push(text);
    }
    if (!paragraphs.length) continue;
    const first = paragraphs[0].replace(/\s+/g, ' ').slice(0, 34);
    const title = paragraphs.length > 1 ? `第 ${i + 1} 页 · ${first}` : `第 ${i + 1} 页 · ${first}`;
    chapters.push({ title, html: paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n') });
  }
  if (!chapters.length) throw new Error('PPTX 中没有可提取的文字');
  return chapters;
}

function splitPdfPages(text) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const byPage = normalized.split('\f').map((page) => page.trim()).filter(Boolean);
  if (byPage.length <= 1) {
    return splitIntoChapters(normalized, '正文', 9000);
  }
  const groupSize = 5;
  const chapters = [];
  for (let i = 0; i < byPage.length; i += groupSize) {
    const group = byPage.slice(i, i + groupSize);
    const start = i + 1;
    const end = Math.min(i + group.length, byPage.length);
    const title = start === end ? `第 ${start} 页` : `第 ${start}–${end} 页`;
    chapters.push({ title, html: textToHtml(group.join('\n\n')) });
  }
  return chapters;
}

async function readPdf(buffer) {
  const data = await pdfParse(buffer);
  const chapters = splitPdfPages(data.text || '');
  if (!chapters.length) {
    throw new Error('PDF 中没有可提取的文字（可能是扫描版，需要先做 OCR）');
  }
  return chapters;
}

async function parseBook(input) {
  const { buffer, fileName } = input;
  if (!buffer || !buffer.length) throw new Error('文件是空的');
  const ext = extensionOf(fileName);
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(`暂不支持 ${ext || '该'} 格式。支持 EPUB、TXT、DOCX、PPTX、PDF、HTML、Markdown。旧版 DOC/PPT 请另存为 DOCX/PPTX。`);
  }

  const baseName = path.basename(String(fileName || '未命名'), ext);
  let title = baseName;
  let author = '';
  let format = ext.replace('.', '').toUpperCase() || 'TXT';
  let chapters = [];

  if (ext === '.epub' || ext === '.edup') {
    const epub = await readEpub(buffer, fileName);
    title = epub.title || baseName;
    author = epub.author || '';
    format = 'EPUB';
    chapters = epub.chapters;
  } else if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    const text = normalizeText(result.value || '');
    if (!text) throw new Error('DOCX 中没有可提取的文字');
    title = titleFromText(text, baseName);
    format = 'DOCX';
    chapters = splitIntoChapters(text);
  } else if (ext === '.pptx') {
    format = 'PPTX';
    chapters = await readPptx(buffer);
    title = baseName;
  } else if (ext === '.pdf') {
    format = 'PDF';
    chapters = await readPdf(buffer);
    title = baseName;
  } else if (ext === '.html' || ext === '.htm' || ext === '.xhtml') {
    const html = decodeBuffer(buffer);
    const text = htmlToText(html);
    if (!text) throw new Error('HTML 中没有可提取的文字');
    title = (() => {
      const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
      return match ? cleanTitle(match[1], baseName) : titleFromText(text, baseName);
    })();
    format = 'HTML';
    chapters = splitIntoChapters(text);
  } else if (ext === '.md' || ext === '.markdown') {
    const text = markdownToText(decodeBuffer(buffer));
    if (!text) throw new Error('Markdown 文件是空的');
    title = titleFromText(text, baseName);
    format = 'MARKDOWN';
    chapters = splitIntoChapters(text);
  } else if (ext === '.rtf') {
    const raw = decodeBuffer(buffer);
    if (!/^\{\\rtf/i.test(raw.trim())) throw new Error('不是有效的 RTF 文件');
    const text = normalizeText(
      raw
        .replace(/\\par[d]?/gi, '\n')
        .replace(/\\u(-?\d+)\??/g, (_, dec) => {
          const code = Number(dec);
          return safeCodePoint(code < 0 ? code + 65536 : code);
        })
        .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => {
          try { return Buffer.from([parseInt(hex, 16)]).toString('latin1'); } catch { return ''; }
        })
        .replace(/\{\\\*?[^{}]*\}/g, '')
        .replace(/\\[a-z]+-?\d* ?/gi, '')
        .replace(/[{}]/g, ''),
    );
    if (!text) throw new Error('RTF 中没有可提取的文字');
    title = titleFromText(text, baseName);
    format = 'RTF';
    chapters = splitIntoChapters(text);
  } else {
    const text = normalizeText(decodeBuffer(buffer));
    if (!text) throw new Error('TXT 文件是空的');
    title = titleFromText(text, baseName);
    format = 'TXT';
    chapters = splitIntoChapters(text);
  }

  const cleanedChapters = chapters.filter((chapter) => chapter && chapter.html && htmlToText(chapter.html).trim());
  if (!cleanedChapters.length) throw new Error('没有解析出可阅读的正文');

  const wordCount = countCharacters(cleanedChapters);
  return {
    title: cleanTitle(title, baseName),
    author: cleanTitle(author, ''),
    format,
    chapters: cleanedChapters,
    wordCount,
  };
}

function supportedFiles() {
  return [...SUPPORTED_EXTENSIONS].map((ext) => ext.slice(1));
}

module.exports = {
  parseBook,
  SUPPORTED_EXTENSIONS,
  supportedFiles,
  splitIntoChapters,
  detectEncoding,
  decodeBuffer,
  htmlToText,
  textToHtml,
};
