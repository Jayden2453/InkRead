'use strict';

/* ============================================================
   InkRead — renderer
   ============================================================ */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const DEFAULT_SETTINGS = {
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  sourceLang: 'auto',
  customSourceLang: '',
  targetLang: '简体中文',
  autoTranslate: true,
  triggerMode: 'select',
  sendContext: true,
  theme: 'paper',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.85,
  contentWidth: 720,
  readMode: 'paged',
  pagePrevKey: 'ArrowLeft',
  pageNextKey: 'ArrowRight',
  backgroundImage: '',
  backgroundOpacity: 0.25,
  resumeLast: true,
  hasApiKey: false,
};

const LANG_LABELS = {
  auto: '自动检测',
  English: '英语',
  Japanese: '日语',
  Chinese: '中文',
  Korean: '韩语',
  French: '法语',
  German: '德语',
  Spanish: '西班牙语',
  Russian: '俄语',
  custom: '自定义',
};

const state = {
  settings: { ...DEFAULT_SETTINGS },
  books: [],
  currentBook: null,
  currentMeta: null,
  chapterIndex: 0,
  selection: null,
  popRect: null,
  popResult: null,
  popRequestId: 0,
  lastSelection: null,
  savedKeys: new Set(),
  vocabItems: [],
  vocabFilter: '',
  draftTheme: 'paper',
  draftReadMode: 'paged',
  draftPrevKey: 'ArrowLeft',
  draftNextKey: 'ArrowRight',
  draftBackgroundImage: '',
  draftBackgroundData: '',
  draftBackgroundOpacity: 0.25,
  backgroundData: '',
  backgroundPath: '',
  recordingShortcut: null,
  pageIndex: 0,
  pageCount: 1,
  pageStep: 0,
  pageLockUntil: 0,
  resizeTimer: null,
  testStatus: null,
  progressTimer: null,
  dropDepth: 0,
  importing: false,
  confirmResolver: null,
  maxIconState: false,
};

/* ---------- utilities ---------- */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatWordCount(count) {
  const value = Number(count) || 0;
  if (value >= 10000) return `${(value / 10000).toFixed(value >= 100000 ? 0 : 1)} 万字`;
  return `${value} 字`;
}

function guessLanguage(text) {
  const value = String(text || '');
  if (/[\u3040-\u30ff]/.test(value)) return '日语';
  if (/[\uac00-\ud7af]/.test(value)) return '韩语';
  if (/[\u0400-\u04ff]/.test(value)) return '俄语';
  if (/[\u4e00-\u9fff]/.test(value)) return '中文';
  if (/[A-Za-z]/.test(value)) return '英语';
  return '未知';
}

function sourceLabelFor(text) {
  const settings = state.settings;
  if (settings.sourceLang === 'custom') return (settings.customSourceLang || '').trim() || '自定义语言';
  if (!settings.sourceLang || settings.sourceLang === 'auto') return guessLanguage(text);
  return LANG_LABELS[settings.sourceLang] || settings.sourceLang;
}

function sourceCodeFor(text) {
  const settings = state.settings;
  if (settings.sourceLang === 'custom') return 'custom';
  if (!settings.sourceLang || settings.sourceLang === 'auto') {
    const label = guessLanguage(text);
    return label === '日语' ? 'ja' : label === '英语' ? 'en' : label === '韩语' ? 'ko' : 'zh';
  }
  return { English: 'en', Japanese: 'ja', Chinese: 'zh', Korean: 'ko', French: 'fr', German: 'de', Spanish: 'es', Russian: 'ru' }[settings.sourceLang] || 'en';
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'Dead', 'Unidentified']);
const SHORTCUT_KEY_LABELS = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  Escape: 'Esc',
  Space: 'Space',
  Backspace: 'Backspace',
  Enter: 'Enter',
  Home: 'Home',
  End: 'End',
  Tab: 'Tab',
};

function canonicalEventKey(key) {
  if (key === ' ') return 'Space';
  if (key.length === 1) return key.toUpperCase();
  return key;
}

function shortcutFromEvent(event) {
  if (!event || MODIFIER_KEYS.has(event.key)) return null;
  const key = canonicalEventKey(event.key);
  if (!key) return null;
  const parts = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Meta');
  parts.push(key);
  return parts.join('+');
}

function shortcutMatches(event, shortcut) {
  if (!shortcut) return false;
  const pressed = shortcutFromEvent(event);
  return Boolean(pressed && pressed.toLowerCase() === shortcut.toLowerCase());
}

function formatShortcut(shortcut) {
  if (!shortcut) return '未设置';
  return shortcut.split('+').map((part) => SHORTCUT_KEY_LABELS[part] || part).join(' + ');
}

function compactShortcut(shortcut) {
  if (!shortcut) return '未设置';
  return shortcut.split('+').map((part) => SHORTCUT_KEY_LABELS[part] || part).join('+');
}

function getReadMode() {
  return state.settings.readMode === 'scroll' ? 'scroll' : 'paged';
}

function isAnyOverlayOpen() {
  return ['#settingsOverlay', '#vocabOverlay', '#confirmOverlay'].some((selector) => !$(selector).classList.contains('hidden'));
}

function showToast(message, type = '', timeout = 3400) {
  const host = $('#toastHost');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`.trim();
  toast.textContent = message;
  host.appendChild(toast);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(() => {
    toast.classList.add('leaving');
    setTimeout(() => toast.remove(), 220);
  }, timeout);
}

function debounce(fn, wait) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/* ---------- theme / reading style ---------- */

const FONT_STACKS = {
  serif: '"Georgia", "Yu Mincho", "YuMincho", "Songti SC", "SimSun", "Noto Serif CJK SC", serif',
  kai: '"KaiTi", "STKaiti", "Kaiti SC", "Yu Mincho", serif',
  sans: '"Segoe UI", "Microsoft YaHei UI", "Yu Gothic UI", "Hiragino Sans GB", sans-serif',
};

function applyTheme(theme) {
  const value = ['paper', 'green', 'night'].includes(theme) ? theme : 'paper';
  document.documentElement.dataset.theme = value;
  const isNight = value === 'night';
  const use = $('#themeBtn use');
  if (use) use.setAttribute('href', isNight ? '#i-sun' : '#i-moon');
  const label = $('#themeLabel');
  if (label) label.textContent = isNight ? '日间模式' : '夜间模式';
}

function applyReaderStyle(settings) {
  const root = document.documentElement;
  root.style.setProperty('--reader-font', FONT_STACKS[settings.fontFamily] || FONT_STACKS.serif);
  root.style.setProperty('--reader-size', `${settings.fontSize || 18}px`);
  root.style.setProperty('--reader-line-height', String(settings.lineHeight || 1.85));
  root.style.setProperty('--content-width', `${settings.contentWidth || 720}px`);
  const preview = $('#readingPreview');
  if (preview) {
    preview.style.setProperty('--preview-size', `${settings.fontSize || 18}px`);
    preview.style.setProperty('--preview-line', String(settings.lineHeight || 1.85));
    const label = preview.querySelector('span');
    if (label) label.textContent = `阅读预览 · ${settings.fontSize || 18}px`;
  }
}

function applyCustomBackground(dataUrl, opacity) {
  const layer = $('#customBg');
  if (!layer) return;
  if (dataUrl) {
    layer.style.backgroundImage = `url("${dataUrl}")`;
    layer.classList.add('active');
  } else {
    layer.style.backgroundImage = 'none';
    layer.classList.remove('active');
  }
  const value = Math.max(0, Math.min(0.95, Number(opacity) || 0));
  layer.style.opacity = String(value);
}

async function loadBackgroundFromDisk() {
  try {
    const response = await window.ink.loadBackground();
    if (response.ok && response.image) {
      state.backgroundData = response.image.dataUrl;
      state.backgroundPath = response.image.path;
    } else {
      state.backgroundData = '';
      state.backgroundPath = '';
    }
  } catch {
    state.backgroundData = '';
    state.backgroundPath = '';
  }
  applyCustomBackground(state.backgroundData, state.settings.backgroundOpacity);
}

async function persistSettings(patch, options = {}) {
  const response = await window.ink.saveSettings(patch);
  if (!response.ok) {
    if (!options.silent) showToast(response.error.message, 'error');
    return false;
  }
  state.settings = { ...state.settings, ...response.settings };
  return true;
}

async function toggleTheme() {
  const next = state.settings.theme === 'night' ? 'paper' : 'night';
  state.settings.theme = next;
  applyTheme(next);
  await persistSettings({ theme: next }, { silent: true });
}

/* ---------- initialisation ---------- */

document.addEventListener('DOMContentLoaded', init);

async function init() {
  bindEvents();
  applyTheme('paper');
  applyReaderStyle(state.settings);
  applyReadingModeChrome();
  updateWindowMaxIcon();

  try {
    const [settingsRes, booksRes, vocabRes, infoRes] = await Promise.all([
      window.ink.getSettings(),
      window.ink.listBooks(),
      window.ink.listVocab(),
      window.ink.info(),
    ]);

    if (settingsRes.ok) {
      state.settings = { ...DEFAULT_SETTINGS, ...settingsRes.settings };
      applyTheme(state.settings.theme);
      applyReaderStyle(state.settings);
      applyReadingModeChrome();
    }
    await loadBackgroundFromDisk();

    state.vocabItems = vocabRes.ok ? vocabRes.items : [];
    updateVocabBadge();
    refreshSavedKeys();

    state.books = booksRes.ok ? booksRes.books : [];
    renderBooks();

    if (infoRes) {
      $('#aboutVersion').textContent = `版本 ${infoRes.version} · Electron ${infoRes.electron}`;
    }

    if (state.settings.resumeLast && state.books.length) {
      await openBook(state.books[0].id);
    } else {
      showEmptyState();
    }
  } catch (error) {
    showEmptyState();
    showToast(error.message || '初始化失败，请重启应用', 'error');
  }
}

/* ---------- bookshelf ---------- */

function renderBooks() {
  const query = ($('#searchInput').value || '').trim().toLowerCase();
  const list = state.books.filter((book) => {
    if (!query) return true;
    return `${book.title || ''} ${book.author || ''}`.toLowerCase().includes(query);
  });

  const container = $('#bookList');
  container.innerHTML = '';
  $('#bookCount').textContent = String(state.books.length);
  $('#libraryEmpty').classList.toggle('show', state.books.length === 0);

  if (!list.length && state.books.length) {
    const note = document.createElement('div');
    note.className = 'book-list-note';
    note.textContent = '没有找到匹配的书';
    container.appendChild(note);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const book of list) {
    const item = document.createElement('div');
    item.className = 'book-item';
    item.dataset.id = book.id;
    if (state.currentBook && state.currentBook.id === book.id) item.classList.add('active');
    item.title = `${book.title}${book.author ? ` · ${book.author}` : ''}`;

    const cover = document.createElement('div');
    cover.className = 'book-cover';
    cover.style.setProperty('--hue', String(book.hue ?? 22));
    cover.dataset.letter = String(book.title || '书').trim().slice(0, 1);
    item.appendChild(cover);

    const info = document.createElement('div');
    info.className = 'book-info';
    const name = document.createElement('div');
    name.className = 'book-name';
    name.textContent = book.title || '未命名';
    info.appendChild(name);

    const meta = document.createElement('div');
    meta.className = 'book-meta';
    const percent = Math.round((book.progress?.percent || 0) * 100);
    const label = percent > 0 ? `${percent}%` : '未读';
    meta.textContent = `${book.format || 'TXT'} · ${label}`;
    info.appendChild(meta);
    item.appendChild(info);

    const progress = document.createElement('div');
    progress.className = 'book-progress';
    const bar = document.createElement('i');
    bar.style.width = `${percent}%`;
    progress.appendChild(bar);
    item.appendChild(progress);

    const del = document.createElement('button');
    del.className = 'book-delete';
    del.title = '从书架删除';
    del.innerHTML = '<svg><use href="#i-trash"/></svg>';
    del.addEventListener('click', (event) => {
      event.stopPropagation();
      deleteBook(book);
    });
    item.appendChild(del);

    item.addEventListener('click', () => openBook(book.id));
    fragment.appendChild(item);
  }
  container.appendChild(fragment);
}

async function refreshBooks() {
  const response = await window.ink.listBooks();
  if (response.ok) {
    state.books = response.books;
    renderBooks();
  }
}

function showEmptyState() {
  $('#emptyState').classList.remove('hidden');
  $('#readerScroll').classList.add('hidden');
  $('#pageBar').classList.add('hidden');
  $('#readerTools').classList.add('disabled-tools');
  $('#readerTitle').textContent = 'InkRead';
  $('#readerSub').textContent = '选中文字，即得释义';
  $('#chapterSelect').innerHTML = '';
  state.pageIndex = 0;
  state.pageCount = 1;
  hidePopover();
}

function showReader() {
  $('#emptyState').classList.add('hidden');
  $('#readerScroll').classList.remove('hidden');
  $('#readerTools').classList.remove('disabled-tools');
  applyReadingModeChrome();
}

async function openBook(id, options = {}) {
  const response = await window.ink.getBook(id);
  if (!response.ok) {
    showToast(response.error.message, 'error');
    await refreshBooks();
    return;
  }
  const book = response.book;
  const meta = response.meta || state.books.find((item) => item.id === id) || null;
  state.currentBook = book;
  state.currentMeta = meta;

  let chapter = Number(meta?.progress?.chapter) || 0;
  if (!Number.isInteger(chapter) || chapter < 0 || chapter >= book.chapters.length) chapter = 0;
  state.chapterIndex = chapter;

  $('#readerTitle').textContent = book.title || '未命名';
  const parts = [];
  if (book.author) parts.push(book.author);
  parts.push(`${book.chapters.length} 章`);
  if (book.wordCount) parts.push(formatWordCount(book.wordCount));
  parts.push(book.format || 'TXT');
  $('#readerSub').textContent = parts.join(' · ');

  buildChapterSelect(book);
  showReader();

  const saved = meta?.progress || null;
  const sameChapter = saved?.chapter === chapter;
  if (getReadMode() === 'paged') {
    const savedPage = sameChapter ? Number(saved?.page) : 0;
    const fraction = sameChapter && !Number.isFinite(savedPage) && saved?.percent
      ? Math.max(0, Math.min(1, (saved.percent * book.chapters.length) - chapter))
      : 0;
    renderChapter(chapter, {
      page: Number.isFinite(savedPage) ? savedPage : undefined,
      fraction,
      animate: !options.silent,
      persist: false,
    });
  } else {
    renderChapter(chapter, {
      scroll: sameChapter ? saved?.scroll || 0 : 0,
      animate: !options.silent,
      persist: false,
    });
  }
  renderBooks();
  hidePopover();
  if (meta) {
    meta.lastOpenedAt = Date.now();
  }
}

function buildChapterSelect(book) {
  const select = $('#chapterSelect');
  select.innerHTML = '';
  book.chapters.forEach((chapter, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    const title = chapter.title || `第 ${index + 1} 章`;
    option.textContent = title.length > 34 ? `${index + 1}. ${title.slice(0, 34)}…` : `${index + 1}. ${title}`;
    select.appendChild(option);
  });
}

function stripDuplicateHeading(html, title) {
  const match = /^\s*<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>\s*/i.exec(html || '');
  if (!match) return html;
  const headingText = match[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  const target = String(title || '').replace(/\s+/g, ' ').trim();
  if (headingText && target && headingText === target) return html.slice(match[0].length);
  return html;
}

function renderChapter(index, options = {}) {
  const book = state.currentBook;
  if (!book || !book.chapters.length) return;
  const safeIndex = Math.max(0, Math.min(book.chapters.length - 1, Number(index) || 0));
  state.chapterIndex = safeIndex;
  const chapter = book.chapters[safeIndex];
  const reader = $('#reader');
  const isPaged = getReadMode() === 'paged';
  const bodyHtml = isPaged ? chapter.html : stripDuplicateHeading(chapter.html, chapter.title);

  const header = isPaged ? '' : `
    <header class="chapter-header">
      <div class="chapter-eyebrow">${escapeHtml(book.format || 'TXT')} · ${String(safeIndex + 1).padStart(2, '0')}</div>
      <h1 class="chapter-heading">${escapeHtml(chapter.title || `第 ${safeIndex + 1} 章`)}</h1>
      <div class="chapter-rule"></div>
    </header>`;

  state.pageIndex = 0;
  state.pageCount = 1;
  state.pageStep = 0;
  reader.style.transform = 'translate3d(0, 0, 0)';
  reader.classList.remove('latin');
  reader.innerHTML = `${header}<div class="chapter-body">${bodyHtml}</div>`;

  const plain = reader.textContent || '';
  const cjk = (plain.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length;
  const latin = (plain.match(/[A-Za-z]/g) || []).length;
  if (latin > cjk * 2 && cjk < 60) reader.classList.add('latin');

  if (!options.animate) {
    reader.style.animation = 'none';
    requestAnimationFrame(() => { reader.style.animation = ''; });
  }

  $('#chapterSelect').value = String(safeIndex);
  $('#prevChapterBtn').disabled = safeIndex <= 0;
  $('#nextChapterBtn').disabled = safeIndex >= book.chapters.length - 1;
  $('#chapterIndicator').textContent = `${safeIndex + 1} / ${book.chapters.length}`;
  $('#pageBar').classList.toggle('hidden', !isPaged);
  updatePageBar();

  const scroll = $('#readerScroll');
  requestAnimationFrame(() => {
    if (isPaged) {
      paginateChapter({
        targetPage: options.page,
        fraction: options.fraction,
      });
    } else {
      const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
      let target = Math.max(0, Number(options.scroll) || 0);
      if (options.scroll === 'end') target = scroll.scrollHeight;
      else if (Number.isFinite(Number(options.fraction))) target = Number(options.fraction) * max;
      scroll.scrollTop = target;
      updateReadingProgress();
      updatePageBar();
    }
    if (options.persist) saveReadingProgress();
  });

  hidePopover();
}

function paginateChapter(options = {}) {
  const book = state.currentBook;
  if (!book || getReadMode() !== 'paged') return;
  const reader = $('#reader');
  const clip = $('#pageClip');
  if (!reader || !clip || !clip.clientWidth) return;

  const previous = state.pageIndex;
  const pageWidth = Math.max(1, clip.clientWidth);
  reader.style.setProperty('--page-width', `${pageWidth}px`);
  reader.style.width = `${pageWidth}px`;
  reader.classList.add('measuring');
  reader.style.transform = 'translate3d(0, 0, 0)';
  void reader.offsetWidth;

  const width = reader.clientWidth;
  const styles = getComputedStyle(reader);
  const gap = Number.parseFloat(styles.columnGap) || 0;
  const step = Math.max(1, width + gap);
  const total = reader.scrollWidth;
  let count = 1;
  if (total > width + 2) count = Math.max(1, Math.round((total + gap) / step));
  count = Math.min(count, 4000);

  state.pageStep = step;
  state.pageCount = count;

  let target = previous;
  if (options.targetPage === 'last') target = count - 1;
  else if (Number.isFinite(Number(options.targetPage))) target = Number(options.targetPage);
  else if (Number.isFinite(Number(options.fraction))) target = Math.round(Number(options.fraction) * (count - 1));
  target = Math.max(0, Math.min(count - 1, target));
  state.pageIndex = target;

  reader.style.transform = `translate3d(${-target * step}px, 0, 0)`;
  void reader.offsetWidth;
  requestAnimationFrame(() => reader.classList.remove('measuring'));

  updatePageBar();
  updateReadingProgress();
}

function applyPageTransform(animate = true) {
  const reader = $('#reader');
  if (!reader || state.pageStep <= 0) return;
  if (!animate) reader.classList.add('measuring');
  reader.style.transform = `translate3d(${-state.pageIndex * state.pageStep}px, 0, 0)`;
  if (!animate) {
    void reader.offsetWidth;
    requestAnimationFrame(() => reader.classList.remove('measuring'));
  }
}

function setPage(index, options = {}) {
  const book = state.currentBook;
  if (!book || getReadMode() !== 'paged') return;
  const target = Math.max(0, Math.min(state.pageCount - 1, Number(index) || 0));
  if (target === state.pageIndex && !options.force) return;
  state.pageIndex = target;
  applyPageTransform(options.animate !== false);
  updatePageBar();
  updateReadingProgress();
  if (options.persist !== false) saveReadingProgress();
}

function updatePageBar() {
  const book = state.currentBook;
  const paged = getReadMode() === 'paged';
  const bar = $('#pageBar');
  bar.classList.toggle('hidden', !paged || !book);
  $('#pageShortcutHint').textContent = `${compactShortcut(state.settings.pagePrevKey)}  ${compactShortcut(state.settings.pageNextKey)}`;
  $('#pageShortcutHint').title = `上一页 ${formatShortcut(state.settings.pagePrevKey)} · 下一页 ${formatShortcut(state.settings.pageNextKey)} · 可在设置中修改`;

  if (!book) {
    $('#pagePrevBtn').disabled = true;
    $('#pageNextBtn').disabled = true;
    return;
  }

  const chapter = book.chapters[state.chapterIndex] || {};
  $('#pageChapterLabel').textContent = chapter.title || `第 ${state.chapterIndex + 1} 章`;
  $('#pageCurrent').textContent = String(state.pageIndex + 1);
  $('#pageTotal').textContent = String(Math.max(1, state.pageCount));

  const scroll = $('#readerScroll');
  const atScrollTop = scroll.scrollTop <= 4;
  const atScrollBottom = scroll.scrollTop >= scroll.scrollHeight - scroll.clientHeight - 4;
  const atStart = state.chapterIndex <= 0 && (paged ? state.pageIndex <= 0 : atScrollTop);
  const atEnd = state.chapterIndex >= book.chapters.length - 1
    && (paged ? state.pageIndex >= state.pageCount - 1 : atScrollBottom);

  $('#pagePrevBtn').disabled = atStart;
  $('#pageNextBtn').disabled = atEnd;
  if (paged) {
    $('#prevBtn').disabled = atStart;
    $('#nextBtn').disabled = atEnd;
  } else {
    $('#prevBtn').disabled = false;
    $('#nextBtn').disabled = false;
  }
}

function updateReadingProgress() {
  const progress = currentProgress();
  if (!progress) return;
  $('#progressLine').style.width = `${(progress.percent * 100).toFixed(1)}%`;
}

function readingFraction() {
  const book = state.currentBook;
  if (!book) return 0;
  if (getReadMode() === 'paged') {
    return state.pageCount > 1 ? state.pageIndex / (state.pageCount - 1) : 0;
  }
  const scroll = $('#readerScroll');
  const max = Math.max(1, scroll.scrollHeight - scroll.clientHeight);
  return Math.max(0, Math.min(1, scroll.scrollTop / max));
}

function currentProgress() {
  const book = state.currentBook;
  if (!book) return null;
  if (getReadMode() === 'paged') {
    const pageCount = Math.max(1, state.pageCount);
    const page = Math.max(0, Math.min(pageCount - 1, state.pageIndex));
    const fraction = pageCount > 1 ? page / (pageCount - 1) : 0;
    return {
      chapter: state.chapterIndex,
      scroll: 0,
      page,
      pageCount,
      percent: Math.max(0, Math.min(1, (state.chapterIndex + fraction) / book.chapters.length)),
    };
  }
  const scroll = $('#readerScroll');
  const max = Math.max(1, scroll.scrollHeight - scroll.clientHeight);
  const ratio = Math.max(0, Math.min(1, scroll.scrollTop / max));
  return {
    chapter: state.chapterIndex,
    scroll: Math.round(scroll.scrollTop),
    page: 0,
    pageCount: 1,
    percent: Math.max(0, Math.min(1, (state.chapterIndex + ratio) / book.chapters.length)),
  };
}

function saveReadingProgress() {
  clearTimeout(state.progressTimer);
  const book = state.currentBook;
  const progress = currentProgress();
  if (!book || !progress) return;
  if (state.currentMeta) state.currentMeta.progress = progress;
  const local = state.books.find((item) => item.id === book.id);
  if (local) local.progress = progress;
  const item = document.querySelector(`.book-item[data-id="${book.id}"]`);
  if (item) {
    const bar = $('.book-progress i', item);
    if (bar) bar.style.width = `${(progress.percent * 100).toFixed(1)}%`;
    const meta = $('.book-meta', item);
    if (meta) {
      const percent = Math.round(progress.percent * 100);
      meta.textContent = `${book.format || 'TXT'} · ${percent > 0 ? `${percent}%` : '未读'}`;
    }
  }
  window.ink.saveProgress({ id: book.id, progress });
}

const scheduleProgressSave = debounce(() => saveReadingProgress(), 500);

function turnPage(delta) {
  const book = state.currentBook;
  if (!book) return;
  hidePopover();
  const selection = window.getSelection();
  if (selection) selection.removeAllRanges();

  if (getReadMode() === 'scroll') {
    const scroll = $('#readerScroll');
    const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    if (delta > 0 && scroll.scrollTop >= max - 8) {
      if (state.chapterIndex < book.chapters.length - 1) {
        renderChapter(state.chapterIndex + 1, { scroll: 0, animate: true, persist: true });
      }
      return;
    }
    if (delta < 0 && scroll.scrollTop <= 8) {
      if (state.chapterIndex > 0) {
        renderChapter(state.chapterIndex - 1, { scroll: 'end', animate: true, persist: true });
      }
      return;
    }
    scroll.scrollBy({ top: Math.round(scroll.clientHeight * 0.86 * delta), behavior: 'smooth' });
    return;
  }

  if (delta > 0) {
    if (state.pageIndex < state.pageCount - 1) {
      setPage(state.pageIndex + 1);
    } else if (state.chapterIndex < book.chapters.length - 1) {
      renderChapter(state.chapterIndex + 1, { page: 0, animate: true, persist: true });
    }
  } else if (state.pageIndex > 0) {
    setPage(state.pageIndex - 1);
  } else if (state.chapterIndex > 0) {
    renderChapter(state.chapterIndex - 1, { page: 'last', animate: true, persist: true });
  }
}

function gotoChapter(index, options = {}) {
  const book = state.currentBook;
  if (!book) return;
  if (index < 0 || index >= book.chapters.length) return;
  if (getReadMode() === 'paged') {
    renderChapter(index, { page: options.page ?? 0, animate: true, persist: true });
  } else {
    renderChapter(index, { scroll: options.scroll ?? 0, animate: true, persist: true });
  }
}

function updateModeUI() {
  const paged = getReadMode() === 'paged';
  const use = $('#modeToggle use');
  if (use) use.setAttribute('href', paged ? '#i-scroll' : '#i-pages');
  const button = $('#modeToggle');
  button.title = paged ? '切换为滚动模式' : '切换为翻页模式';
  button.setAttribute('aria-label', button.title);
  $('#pageShortcutHint').textContent = `${compactShortcut(state.settings.pagePrevKey)}  ${compactShortcut(state.settings.pageNextKey)}`;
  $('#pageShortcutHint').title = `上一页 ${formatShortcut(state.settings.pagePrevKey)} · 下一页 ${formatShortcut(state.settings.pageNextKey)} · 可在设置中修改`;
}

function applyReadingModeChrome() {
  const paged = getReadMode() === 'paged';
  $('#readerScroll').classList.toggle('paged', paged);
  $('#pageBar').classList.toggle('hidden', !paged || !state.currentBook);
  updateModeUI();
}

function applyReadingMode(fraction) {
  applyReadingModeChrome();
  if (!state.currentBook) return;
  const target = Number.isFinite(Number(fraction)) ? Number(fraction) : readingFraction();
  renderChapter(state.chapterIndex, {
    fraction: target,
    scroll: getReadMode() === 'paged' ? 0 : undefined,
    animate: false,
    persist: true,
  });
}

function repaginatePreserving(fraction) {
  if (!state.currentBook || getReadMode() !== 'paged') return;
  const target = Number.isFinite(Number(fraction)) ? Number(fraction) : readingFraction();
  paginateChapter({ fraction: target });
}

async function toggleReadMode() {
  const fraction = readingFraction();
  const next = getReadMode() === 'paged' ? 'scroll' : 'paged';
  state.settings.readMode = next;
  applyReadingMode(fraction);
  await persistSettings({ readMode: next }, { silent: true });
  showToast(next === 'paged' ? '已切换为翻页模式' : '已切换为滚动模式', '', 1600);
}

/* ---------- delete / confirm ---------- */

function askConfirm(text, { title = '确认操作', okLabel = '删除' } = {}) {
  return new Promise((resolve) => {
    state.confirmResolver = resolve;
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    $('#confirmOk').textContent = okLabel;
    $('#confirmOverlay').classList.remove('hidden');
  });
}

function closeConfirm(result) {
  const resolver = state.confirmResolver;
  state.confirmResolver = null;
  $('#confirmOverlay').classList.add('hidden');
  if (resolver) resolver(result);
}

async function deleteBook(book) {
  const confirmed = await askConfirm(`确定从书架删除《${book.title}》吗？\n本地导入的正文数据也会一并删除，生词本不受影响。`);
  if (!confirmed) return;
  const response = await window.ink.deleteBook(book.id);
  if (!response.ok) {
    showToast(response.error.message, 'error');
    return;
  }
  if (state.currentBook && state.currentBook.id === book.id) {
    state.currentBook = null;
    state.currentMeta = null;
    showEmptyState();
  }
  await refreshBooks();
  showToast('已从书架删除', 'success');
}

/* ---------- import ---------- */

async function pickAndImport() {
  if (state.importing) return;
  const response = await window.ink.pickBooks();
  if (!response.ok) {
    showToast(response.error.message, 'error');
    return;
  }
  if (response.canceled) return;
  await handleImportResult(response);
}

async function handleImportResult(response) {
  hideImportBanner();
  if (!response.ok) {
    showToast(response.error?.message || '导入失败', 'error');
    return;
  }
  const imported = response.imported || [];
  const errors = response.errors || [];
  if (imported.length) {
    await refreshBooks();
    await openBook(imported[0].id);
    showToast(`已导入 ${imported.length} 本书${imported.length > 1 ? '，已打开第一本' : ''}`, 'success');
  }
  if (errors.length) {
    const message = errors.slice(0, 2).map((item) => `${item.name}：${item.message}`).join('\n');
    const suffix = errors.length > 2 ? `\n另有 ${errors.length - 2} 个文件失败` : '';
    showToast(`${message}${suffix}`, 'error', 6000);
  }
  if (!imported.length && !errors.length) showToast('没有可导入的文件', '');
}

async function importDroppedFiles(fileList) {
  if (state.importing) return;
  const files = [...fileList];
  if (!files.length) return;
  state.importing = true;
  showImportBanner('正在读取文件…');
  const payload = [];
  const errors = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const name = file.name || `文件 ${i + 1}`;
    showImportBanner(`正在读取「${name}」 ${i + 1}/${files.length}`);
    if (file.size > 200 * 1024 * 1024) {
      errors.push({ name, message: '文件超过 200 MB' });
      continue;
    }
    try {
      const buffer = new Uint8Array(await file.arrayBuffer());
      payload.push({ fileName: name, buffer });
    } catch (error) {
      errors.push({ name, message: `读取失败：${error.message}` });
    }
  }
  try {
    if (payload.length) {
      showImportBanner(`正在解析 ${payload.length} 个文件…`);
      const response = await window.ink.importBuffers(payload);
      if (response.ok) {
        response.errors = [...(response.errors || []), ...errors];
        await handleImportResult(response);
      } else {
        showToast(response.error?.message || '导入失败', 'error');
      }
    } else if (errors.length) {
      showToast(`${errors[0].name}：${errors[0].message}`, 'error');
    }
  } catch (error) {
    showToast(error.message || '导入失败', 'error');
  } finally {
    state.importing = false;
    hideImportBanner();
  }
}

function showImportBanner(text) {
  $('#importBannerText').textContent = text;
  $('#importBanner').classList.remove('hidden');
}

function hideImportBanner() {
  $('#importBanner').classList.add('hidden');
}

function onImportProgress(payload) {
  if (!payload) return;
  if (payload.phase === 'start') {
    showImportBanner(`正在解析「${payload.name}」 ${payload.index}/${payload.total}`);
  } else if (payload.phase === 'done') {
    showImportBanner(`已导入「${payload.name}」`);
  } else if (payload.phase === 'error') {
    showImportBanner(`「${payload.name}」解析失败`);
  }
}

/* ---------- selection & translation ---------- */

function bindSelectionEvents() {
  const scroll = $('#readerScroll');
  scroll.addEventListener('mouseup', (event) => {
    if (event.button !== 0) return;
    if (state.settings.triggerMode === 'dblclick') return;
    setTimeout(() => handleSelection(false), 10);
  });

  scroll.addEventListener('dblclick', () => {
    if (state.settings.triggerMode !== 'dblclick') return;
    setTimeout(() => handleSelection(true), 10);
  });

  scroll.addEventListener('scroll', () => {
    if (!popoverVisible()) return;
    hidePopover();
  }, { passive: true });
}

function selectionInsideReader(selection) {
  if (!selection || !selection.rangeCount) return false;
  const node = selection.anchorNode;
  if (!node) return false;
  const element = node.nodeType === 1 ? node : node.parentElement;
  return Boolean(element && element.closest('#reader'));
}

function getContextForSelection(node, text) {
  try {
    let element = node.nodeType === 1 ? node : node.parentElement;
    const block = element.closest('p, li, blockquote, h1, h2, h3, h4, div');
    if (!block) return String(text);
    const pieces = [];
    const prev = block.previousElementSibling;
    const next = block.nextElementSibling;
    if (prev && prev.textContent) pieces.push(prev.textContent);
    pieces.push(block.textContent || '');
    if (next && next.textContent) pieces.push(next.textContent);
    const combined = pieces.join(' ').replace(/\s+/g, ' ').trim();
    const index = combined.indexOf(text);
    if (index === -1) return combined.slice(0, 420);
    const start = Math.max(0, index - 160);
    const end = Math.min(combined.length, index + text.length + 200);
    return combined.slice(start, end);
  } catch {
    return String(text);
  }
}

function handleSelection(force) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selectionInsideReader(selection)) {
    if (!force && popoverVisible()) hidePopover();
    return;
  }
  let text = selection.toString().replace(/\s+/g, ' ').trim();
  text = text.replace(/^[\s"'“”‘’「」『』()（）\[\]【】<>《》.,!?;:，。！？；：、…·—–-]+|[\s"'“”‘’「」『』()（）\[\]【】<>《》.,!?;:，。！？；：、…·—–-]+$/g, '').trim();
  if (!text) return;
  if (text.length > 300) {
    showToast('选中内容太长，请只选择一个单词、短语或短句（300 字以内）', 'error');
    return;
  }

  const range = selection.getRangeAt(0);
  let rect = range.getBoundingClientRect();
  if ((!rect || (!rect.width && !rect.height)) && range.getClientRects().length) {
    rect = range.getClientRects()[0];
  }
  if (!rect) return;

  const context = getContextForSelection(selection.anchorNode, text);
  state.lastSelection = { text, context, rect: { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height } };
  showPopover(text, rect);
  if (state.settings.autoTranslate) {
    requestTranslation();
  } else {
    renderPopoverIdle();
  }
}

function popoverVisible() {
  return !$('#popover').classList.contains('hidden');
}

function showPopover(text, rect) {
  const popover = $('#popover');
  state.popRect = { left: rect.left, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
  state.popResult = null;
  popover.classList.remove('hidden', 'above');
  $('#popWord').textContent = text;
  $('#popReading').textContent = '';
  $('#popLang').textContent = sourceLabelFor(text);
  $('#popPos').classList.add('hidden');
  $('#popBody').innerHTML = '';
  $('#popFooter').classList.remove('hidden');
  $('#popSave').classList.remove('hidden', 'saved');
  $('#popSave').innerHTML = '<svg><use href="#i-bookmark"/></svg>收藏';
  $('#popRetry').disabled = false;
  $('#popRetry').textContent = '重译';
  $('#popHint').textContent = '选中文字即可翻译';
  positionPopover();
}

function positionPopover() {
  const popover = $('#popover');
  if (!state.popRect) return;
  const rect = state.popRect;
  const width = popover.offsetWidth || 372;
  const height = popover.offsetHeight || 200;
  const margin = 12;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(margin, Math.min(window.innerWidth - width - margin, left));
  let top = rect.bottom + 10;
  let above = false;
  if (top + height > window.innerHeight - margin) {
    top = rect.top - height - 10;
    above = true;
    if (top < margin) top = Math.max(margin, window.innerHeight - height - margin);
  }
  popover.classList.toggle('above', above);
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
  const arrow = $('#popArrow');
  const arrowX = Math.max(16, Math.min(width - 26, rect.left + rect.width / 2 - left - 5));
  arrow.style.left = `${Math.round(arrowX)}px`;
}

function renderPopoverIdle() {
  const body = $('#popBody');
  body.innerHTML = '';
  const note = document.createElement('div');
  note.className = 'pop-idle';
  note.textContent = '点击「翻译」，让 DeepSeek 结合上下文解释这个词。';
  body.appendChild(note);
  $('#popRetry').textContent = '翻译';
  $('#popRetry').disabled = false;
  $('#popSave').classList.add('hidden');
  $('#popHint').textContent = 'Alt + T 也可翻译选中内容';
  positionPopover();
}

function renderPopoverLoading() {
  const body = $('#popBody');
  body.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'pop-loading';
  const dots = document.createElement('span');
  dots.className = 'dots';
  dots.innerHTML = '<i></i><i></i><i></i>';
  const label = document.createElement('span');
  label.textContent = 'DeepSeek 正在结合上下文释义…';
  wrap.append(dots, label);
  body.appendChild(wrap);
  $('#popRetry').disabled = true;
  $('#popRetry').textContent = '翻译中';
  $('#popSave').classList.add('hidden');
  $('#popHint').textContent = '通常只需要一两秒';
  positionPopover();
}

function renderPopoverError(message, code) {
  const body = $('#popBody');
  body.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'pop-error';
  const text = document.createElement('div');
  text.className = 'pop-error-message';
  text.textContent = message;
  wrap.appendChild(text);
  const actions = document.createElement('div');
  actions.className = 'pop-error-actions';
  if (['NO_KEY', 'INVALID_KEY', 'NO_BALANCE'].includes(code)) {
    const settingsBtn = document.createElement('button');
    settingsBtn.className = 'outline-btn small';
    settingsBtn.textContent = code === 'NO_BALANCE' ? '查看余额' : '打开设置';
    settingsBtn.addEventListener('click', () => {
      if (code === 'NO_BALANCE') window.ink.openExternal('https://platform.deepseek.com/top_up');
      else openSettings('translate');
    });
    actions.appendChild(settingsBtn);
  }
  const retry = document.createElement('button');
  retry.className = 'text-btn primary';
  retry.textContent = '重试';
  retry.addEventListener('click', requestTranslation);
  actions.appendChild(retry);
  wrap.appendChild(actions);
  body.appendChild(wrap);
  $('#popRetry').disabled = false;
  $('#popRetry').textContent = '重译';
  $('#popHint').textContent = '检查网络与 API 设置';
  $('#popSave').classList.add('hidden');
  positionPopover();
}

function translationErrorMessage(code, message) {
  const map = {
    NO_KEY: '还没有填写 DeepSeek API Key。请打开设置，填入密钥后再翻译。',
    INVALID_KEY: 'API Key 无效或已过期，请检查后重试。',
    NO_BALANCE: 'DeepSeek 账户余额不足，请前往开放平台充值。',
    RATE_LIMIT: '请求有点频繁，请稍等片刻再试。',
    TIMEOUT: '请求超时了，请检查网络后重试。',
    NETWORK: '无法连接 DeepSeek，请检查网络或 Base URL。',
    SERVER_ERROR: 'DeepSeek 服务暂时不可用，请稍后重试。',
  };
  return map[code] || message || '翻译失败，请稍后重试';
}

async function requestTranslation() {
  if (!state.lastSelection) return;
  const requestId = ++state.popRequestId;
  renderPopoverLoading();
  const { text, context } = state.lastSelection;
  let response;
  try {
    response = await window.ink.translate({ text, context });
  } catch (error) {
    if (requestId !== state.popRequestId) return;
    renderPopoverError(translationErrorMessage('UNKNOWN', error.message));
    return;
  }
  if (requestId !== state.popRequestId) return;
  if (!response.ok) {
    renderPopoverError(translationErrorMessage(response.error?.code, response.error?.message), response.error?.code);
    return;
  }
  renderPopoverResult(response.result);
}

function renderPopoverResult(data) {
  state.popResult = data;
  const word = data.word || state.lastSelection?.text || '';
  $('#popWord').textContent = word;
  $('#popReading').textContent = data.reading || '';
  $('#popLang').textContent = data.sourceLang || data.language || sourceLabelFor(word);
  const posTag = $('#popPos');
  if (data.partOfSpeech) {
    posTag.textContent = data.partOfSpeech;
    posTag.classList.remove('hidden');
  } else {
    posTag.classList.add('hidden');
  }

  const body = $('#popBody');
  body.innerHTML = '';

  const meaning = document.createElement('div');
  meaning.className = 'pop-meaning';
  meaning.textContent = data.meaning || '';
  body.appendChild(meaning);

  if (data.nuance) {
    const nuance = document.createElement('div');
    nuance.className = 'pop-nuance';
    const label = document.createElement('b');
    label.textContent = '语感 · ';
    const span = document.createElement('span');
    span.textContent = data.nuance;
    nuance.append(label, span);
    body.appendChild(nuance);
  }

  if (Array.isArray(data.examples) && data.examples.length) {
    const examples = document.createElement('div');
    examples.className = 'pop-examples';
    for (const ex of data.examples.slice(0, 2)) {
      if (!ex || (!ex.source && !ex.translation)) continue;
      const row = document.createElement('div');
      row.className = 'pop-example';
      const source = document.createElement('div');
      source.className = 'ex-source';
      source.textContent = ex.source || '';
      const trans = document.createElement('div');
      trans.className = 'ex-translation';
      trans.textContent = ex.translation || '';
      row.append(source, trans);
      examples.appendChild(row);
    }
    if (examples.children.length) body.appendChild(examples);
  }

  const key = `${state.currentBook?.id || ''}::${word}`;
  const saved = state.savedKeys.has(key);
  const saveBtn = $('#popSave');
  saveBtn.classList.remove('hidden');
  saveBtn.classList.toggle('saved', saved);
  saveBtn.innerHTML = saved
    ? '<svg><use href="#i-check"/></svg>已收藏'
    : '<svg><use href="#i-bookmark"/></svg>收藏';
  $('#popRetry').disabled = false;
  $('#popRetry').textContent = '重译';
  $('#popHint').textContent = data.cached ? '来自本地翻译缓存 · 不消耗额度' : 'AI 释义 · 仅供参考';
  positionPopover();
}

function hidePopover() {
  state.popRequestId += 1;
  state.popResult = null;
  $('#popover').classList.add('hidden');
}

function copyResult() {
  if (!state.popResult) return;
  const data = state.popResult;
  const lines = [data.word, data.reading, data.partOfSpeech, data.meaning];
  if (data.nuance) lines.push(`语感：${data.nuance}`);
  if (data.examples?.length) {
    for (const ex of data.examples) lines.push(`${ex.source}\n${ex.translation}`);
  }
  const text = lines.filter(Boolean).join('\n');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(
      () => showToast('释义已复制', 'success'),
      () => fallbackCopy(text),
    );
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand('copy');
    showToast('释义已复制', 'success');
  } catch {
    showToast('复制失败，请手动选择文字', 'error');
  }
  area.remove();
}

function speakSelection() {
  const word = state.popResult?.word || state.lastSelection?.text;
  if (!word) return;
  if (!('speechSynthesis' in window)) {
    showToast('当前系统不支持语音朗读', 'error');
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    const code = sourceCodeFor(word);
    utterance.lang = { ja: 'ja-JP', en: 'en-US', zh: 'zh-CN', ko: 'ko-KR' }[code] || 'en-US';
    utterance.rate = 0.88;
    utterance.pitch = 1;
    const voices = window.speechSynthesis.getVoices();
    const matched = voices.find((voice) => voice.lang && voice.lang.toLowerCase().startsWith(code === 'ja' ? 'ja' : code === 'en' ? 'en' : code));
    if (matched) utterance.voice = matched;
    window.speechSynthesis.speak(utterance);
  } catch {
    showToast('朗读失败', 'error');
  }
}

async function saveCurrentWord() {
  const data = state.popResult;
  if (!data) return;
  const key = `${state.currentBook?.id || ''}::${data.word}`;
  if (state.savedKeys.has(key)) {
    showToast('这个词已经在生词本里了', '');
    return;
  }
  const response = await window.ink.addVocab({
    word: data.word,
    reading: data.reading,
    meaning: data.meaning,
    partOfSpeech: data.partOfSpeech,
    nuance: data.nuance,
    sourceLang: data.sourceLang || data.language,
    bookId: state.currentBook?.id || '',
    bookTitle: state.currentBook?.title || '',
    context: state.lastSelection?.context || '',
    examples: data.examples,
  });
  if (!response.ok) {
    showToast(response.error.message, 'error');
    return;
  }
  state.savedKeys.add(key);
  state.vocabItems = await loadVocabItems();
  updateVocabBadge();
  const saveBtn = $('#popSave');
  saveBtn.classList.add('saved');
  saveBtn.innerHTML = '<svg><use href="#i-check"/></svg>已收藏';
  showToast('已加入生词本', 'success');
}

/* ---------- vocabulary ---------- */

async function loadVocabItems() {
  const response = await window.ink.listVocab();
  if (!response.ok) return state.vocabItems;
  return response.items;
}

function refreshSavedKeys() {
  state.savedKeys = new Set(state.vocabItems.map((item) => `${item.bookId || ''}::${item.word}`));
}

function updateVocabBadge() {
  const count = state.vocabItems.length;
  $('#vocabBadge').textContent = String(count);
  $('#vocabCountLabel').textContent = String(count);
}

async function openVocab() {
  hidePopover();
  state.vocabItems = await loadVocabItems();
  refreshSavedKeys();
  updateVocabBadge();
  $('#vocabSearch').value = '';
  state.vocabFilter = '';
  renderVocab();
  $('#vocabOverlay').classList.remove('hidden');
  setTimeout(() => $('#vocabSearch').focus(), 80);
}

function closeVocab() {
  $('#vocabOverlay').classList.add('hidden');
}

function renderVocab() {
  const container = $('#vocabList');
  container.innerHTML = '';
  const query = state.vocabFilter.trim().toLowerCase();
  const items = state.vocabItems.filter((item) => {
    if (!query) return true;
    return `${item.word || ''} ${item.reading || ''} ${item.meaning || ''} ${item.bookTitle || ''}`.toLowerCase().includes(query);
  });

  const empty = $('#vocabEmpty');
  empty.classList.toggle('show', items.length === 0);
  empty.querySelector('h3').textContent = state.vocabItems.length ? '没有找到匹配的生词' : '还没有收藏的生词';
  empty.querySelector('p').innerHTML = state.vocabItems.length
    ? '换个关键词试试，或清空搜索框。'
    : '选中单词翻译后，点击弹窗里的「收藏」，<br>它就会安静地待在这里。';

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'vocab-item';

    const main = document.createElement('div');
    main.className = 'vocab-main';
    const wordRow = document.createElement('div');
    wordRow.className = 'vocab-word-row';
    const word = document.createElement('span');
    word.className = 'vocab-word';
    word.textContent = item.word || '';
    wordRow.appendChild(word);
    if (item.reading) {
      const reading = document.createElement('span');
      reading.className = 'vocab-reading';
      reading.textContent = item.reading;
      wordRow.appendChild(reading);
    }
    if (item.partOfSpeech) {
      const pos = document.createElement('span');
      pos.className = 'vocab-pos';
      pos.textContent = item.partOfSpeech;
      wordRow.appendChild(pos);
    }
    main.appendChild(wordRow);

    const meaning = document.createElement('div');
    meaning.className = 'vocab-meaning';
    meaning.textContent = item.meaning || '';
    main.appendChild(meaning);

    if (item.context) {
      const context = document.createElement('div');
      context.className = 'vocab-context';
      context.textContent = item.context;
      main.appendChild(context);
    }
    row.appendChild(main);

    const side = document.createElement('div');
    side.className = 'vocab-side';
    const source = document.createElement('span');
    source.className = 'vocab-source';
    source.textContent = item.bookTitle || item.sourceLang || '';
    source.title = item.bookTitle || '';
    side.appendChild(source);
    const del = document.createElement('button');
    del.className = 'vocab-del';
    del.title = '删除生词';
    del.innerHTML = '<svg><use href="#i-trash"/></svg>';
    del.addEventListener('click', () => removeVocabItem(item));
    side.appendChild(del);
    row.appendChild(side);
    container.appendChild(row);
  }
}

async function removeVocabItem(item) {
  const confirmed = await askConfirm(`从生词本删除「${item.word}」？`, { title: '删除生词', okLabel: '删除' });
  if (!confirmed) return;
  const response = await window.ink.removeVocab(item.id);
  if (!response.ok) {
    showToast(response.error.message, 'error');
    return;
  }
  state.vocabItems = response.items || [];
  refreshSavedKeys();
  updateVocabBadge();
  renderVocab();
  if (popoverVisible() && state.popResult) {
    const saveBtn = $('#popSave');
    saveBtn.classList.remove('saved');
    saveBtn.innerHTML = '<svg><use href="#i-bookmark"/></svg>收藏';
  }
  showToast('已删除', 'success');
}

async function exportVocab() {
  const button = $('#exportVocabBtn');
  button.disabled = true;
  const response = await window.ink.exportVocab();
  button.disabled = false;
  if (!response.ok) {
    showToast(response.error.message, 'error');
    return;
  }
  if (response.canceled) return;
  showToast('生词本已导出为 CSV', 'success');
}

/* ---------- settings ---------- */

function openSettings(tab = 'translate') {
  hidePopover();
  stopShortcutRecording();
  fillSettingsForm();
  switchSettingsTab(tab);
  $('#settingsOverlay').classList.remove('hidden');
  $('#testStatus').textContent = '';
  $('#testStatus').className = 'test-status';
  setTimeout(() => {
    if (tab === 'translate') $('#setApiKey').focus();
  }, 100);
}

function fillSettingsForm() {
  const s = state.settings;
  $('#setApiKey').value = '';
  $('#setApiKey').type = 'password';
  $('#toggleKey').textContent = '显示';
  $('#setApiKey').placeholder = s.hasApiKey ? '已保存密钥 · 留空保持不变' : 'sk-...';
  $('#keyHint').textContent = s.hasApiKey
    ? '已保存 API Key。留空保持不变，输入新的 Key 可覆盖。'
    : '在 platform.deepseek.com 创建 API Key。密钥只保存在本机。';
  $('#setBaseUrl').value = s.baseUrl || 'https://api.deepseek.com';
  $('#setModel').value = s.model || 'deepseek-chat';
  $('#setSourceLang').value = s.sourceLang || 'auto';
  $('#setCustomSource').value = s.customSourceLang || '';
  $('#setTargetLang').value = s.targetLang || '简体中文';
  $('#customSourceRow').classList.toggle('hidden', s.sourceLang !== 'custom');
  const trigger = $(`input[name="triggerMode"][value="${s.triggerMode || 'select'}"]`);
  if (trigger) trigger.checked = true;
  $('#setAutoTranslate').checked = s.autoTranslate !== false;
  $('#setSendContext').checked = s.sendContext !== false;
  $('#setFontFamily').value = s.fontFamily || 'serif';
  $('#setFontSize').value = String(s.fontSize || 19);
  $('#setLineHeight').value = String(s.lineHeight || 2);
  $('#setContentWidth').value = String(s.contentWidth || 720);
  $('#setResumeLast').checked = s.resumeLast !== false;
  state.draftTheme = s.theme || 'paper';
  state.draftReadMode = s.readMode === 'scroll' ? 'scroll' : 'paged';
  state.draftPrevKey = s.pagePrevKey || 'ArrowLeft';
  state.draftNextKey = s.pageNextKey || 'ArrowRight';
  state.draftBackgroundImage = s.backgroundImage || '';
  state.draftBackgroundData = state.backgroundData || '';
  state.draftBackgroundOpacity = Number.isFinite(Number(s.backgroundOpacity)) ? Number(s.backgroundOpacity) : 0.25;
  const modeRadio = $(`input[name="readMode"][value="${state.draftReadMode}"]`);
  if (modeRadio) modeRadio.checked = true;
  updateThemeCards();
  updateRangeOutputs();
  updateBackgroundPreview();
  applyCustomBackground(state.draftBackgroundData, state.draftBackgroundOpacity);
  refreshShortcutButtons();
  applyReaderStyle({ ...s });
}

function updateBackgroundPreview() {
  const hasImage = Boolean(state.draftBackgroundData);
  const preview = $('#backgroundPreview');
  preview.classList.toggle('has-image', hasImage);
  preview.style.backgroundImage = hasImage ? `url("${state.draftBackgroundData}")` : 'none';
  $('#backgroundName').textContent = hasImage ? '自定义背景图片' : '未选择图片';
  $('#clearBackgroundBtn').disabled = !hasImage;
  const percent = Math.round(state.draftBackgroundOpacity * 100);
  $('#setBackgroundOpacity').value = String(percent);
  $('#backgroundOpacityValue').textContent = `${percent}%`;
  $('#backgroundOpacityRow').classList.toggle('disabled', !hasImage);
}

async function pickBackgroundImage() {
  const response = await window.ink.pickBackground();
  if (!response.ok) {
    showToast(response.error?.message || '选择图片失败', 'error');
    return;
  }
  if (response.canceled) return;
  state.draftBackgroundImage = response.path;
  state.draftBackgroundData = response.dataUrl;
  updateBackgroundPreview();
  applyCustomBackground(state.draftBackgroundData, state.draftBackgroundOpacity);
  showToast('背景图片已选择，保存设置后生效', 'success');
}

function clearBackgroundImage() {
  state.draftBackgroundImage = '';
  state.draftBackgroundData = '';
  updateBackgroundPreview();
  applyCustomBackground('', state.draftBackgroundOpacity);
}

function previewBackgroundSettings() {
  state.draftBackgroundOpacity = Math.max(0, Math.min(0.9, Number($('#setBackgroundOpacity').value) / 100));
  $('#backgroundOpacityValue').textContent = `${Math.round(state.draftBackgroundOpacity * 100)}%`;
  applyCustomBackground(state.draftBackgroundData, state.draftBackgroundOpacity);
}

function setShortcutButton(which, text, recording) {
  const button = which === 'prev' ? $('#prevKeyBtn') : $('#nextKeyBtn');
  button.textContent = text;
  button.classList.toggle('recording', Boolean(recording));
}

function refreshShortcutButtons() {
  if (state.recordingShortcut) return;
  setShortcutButton('prev', formatShortcut(state.draftPrevKey));
  setShortcutButton('next', formatShortcut(state.draftNextKey));
}

function stopShortcutRecording() {
  if (!state.recordingShortcut) return;
  state.recordingShortcut = null;
  refreshShortcutButtons();
}

function startShortcutRecording(which) {
  state.recordingShortcut = which;
  setShortcutButton(which, '请按组合键…', true);
  const other = which === 'prev' ? 'next' : 'prev';
  setShortcutButton(other, formatShortcut(other === 'prev' ? state.draftPrevKey : state.draftNextKey), false);
  showToast('请按下新的组合键，Esc 取消', '', 1800);
}

function handleShortcutRecording(event) {
  if (!state.recordingShortcut) return false;
  if (event.key === 'Tab') return false;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') {
    stopShortcutRecording();
    return true;
  }
  const shortcut = shortcutFromEvent(event);
  if (!shortcut) return true;
  if (state.recordingShortcut === 'prev') state.draftPrevKey = shortcut;
  else state.draftNextKey = shortcut;
  state.recordingShortcut = null;
  refreshShortcutButtons();
  return true;
}

function updateThemeCards() {
  $$('#themeOptions .theme-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.themeValue === state.draftTheme);
  });
}

function updateRangeOutputs() {
  $('#fontSizeValue').textContent = $('#setFontSize').value;
  $('#lineHeightValue').textContent = Number($('#setLineHeight').value).toFixed(1);
  $('#contentWidthValue').textContent = $('#setContentWidth').value;
}

function readingDraftFromForm() {
  return {
    theme: state.draftTheme,
    readMode: state.draftReadMode,
    fontFamily: $('#setFontFamily').value,
    fontSize: Number($('#setFontSize').value),
    lineHeight: Number($('#setLineHeight').value),
    contentWidth: Number($('#setContentWidth').value),
  };
}

function previewReadingSettings() {
  const draft = readingDraftFromForm();
  applyTheme(draft.theme);
  applyReaderStyle(draft);
  updateRangeOutputs();
}

function switchSettingsTab(tab) {
  $$('.settings-tab').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab));
  $$('.settings-panel').forEach((panel) => panel.classList.toggle('active', panel.dataset.panel === tab));
  if (tab === 'about') refreshAboutInfo();
}

function closeSettingsModal() {
  stopShortcutRecording();
  $('#settingsOverlay').classList.add('hidden');
  applyTheme(state.settings.theme);
  applyReaderStyle(state.settings);
  applyCustomBackground(state.backgroundData, state.settings.backgroundOpacity);
  updateThemeButtonOnly();
  applyReadingModeChrome();
  if (state.currentBook && getReadMode() === 'paged') repaginatePreserving(readingFraction());
}

function updateThemeButtonOnly() {
  const isNight = state.settings.theme === 'night';
  const use = $('#themeBtn use');
  if (use) use.setAttribute('href', isNight ? '#i-sun' : '#i-moon');
  $('#themeLabel').textContent = isNight ? '日间模式' : '夜间模式';
}

async function saveSettingsForm() {
  const sourceLang = $('#setSourceLang').value;
  const trigger = $('input[name="triggerMode"]:checked');
  const readModeInput = $('input[name="readMode"]:checked');
  if (state.draftPrevKey && state.draftNextKey
    && state.draftPrevKey.toLowerCase() === state.draftNextKey.toLowerCase()) {
    showToast('上一页和下一页不能使用同一个快捷键，请重新设置', 'error');
    return;
  }
  const patch = {
    baseUrl: $('#setBaseUrl').value.trim() || 'https://api.deepseek.com',
    model: $('#setModel').value.trim() || 'deepseek-chat',
    sourceLang,
    customSourceLang: $('#setCustomSource').value.trim(),
    targetLang: $('#setTargetLang').value.trim() || '简体中文',
    triggerMode: trigger ? trigger.value : 'select',
    autoTranslate: $('#setAutoTranslate').checked,
    sendContext: $('#setSendContext').checked,
    fontFamily: $('#setFontFamily').value,
    fontSize: Number($('#setFontSize').value),
    lineHeight: Number($('#setLineHeight').value),
    contentWidth: Number($('#setContentWidth').value),
    readMode: readModeInput ? readModeInput.value : state.draftReadMode,
    pagePrevKey: state.draftPrevKey || 'ArrowLeft',
    pageNextKey: state.draftNextKey || 'ArrowRight',
    backgroundImage: state.draftBackgroundImage || '',
    backgroundOpacity: state.draftBackgroundOpacity,
    resumeLast: $('#setResumeLast').checked,
    theme: state.draftTheme,
  };
  const apiKey = $('#setApiKey').value.trim();
  if (apiKey) patch.apiKey = apiKey;

  const beforeMode = getReadMode();
  const fraction = readingFraction();
  stopShortcutRecording();
  const saved = await persistSettings(patch);
  if (!saved) return;
  applyTheme(state.settings.theme);
  applyReaderStyle(state.settings);
  state.backgroundData = state.draftBackgroundData;
  state.backgroundPath = state.draftBackgroundImage;
  applyCustomBackground(state.backgroundData, state.settings.backgroundOpacity);
  updateThemeButtonOnly();
  $('#settingsOverlay').classList.add('hidden');
  if (beforeMode !== getReadMode()) {
    applyReadingMode(fraction);
  } else {
    applyReadingModeChrome();
    if (getReadMode() === 'paged') repaginatePreserving(fraction);
    else updateReadingProgress();
  }
  showToast('设置已保存', 'success');
}

async function testConnection() {
  const button = $('#testBtn');
  const status = $('#testStatus');
  button.disabled = true;
  status.className = 'test-status';
  status.textContent = '正在连接 DeepSeek…';
  const response = await window.ink.testConnection({
    apiKey: $('#setApiKey').value.trim(),
    baseUrl: $('#setBaseUrl').value.trim(),
    model: $('#setModel').value.trim(),
  });
  button.disabled = false;
  if (response.ok) {
    status.className = 'test-status ok';
    const model = $('#setModel').value.trim() || state.settings.model;
    status.textContent = `连接成功 · ${model}${response.models?.length ? ` · 可用模型 ${response.models.length} 个` : ''}`;
  } else {
    status.className = 'test-status err';
    status.textContent = response.error?.message || '连接失败';
  }
}

async function refreshAboutInfo() {
  try {
    const response = await window.ink.dataInfo();
    if (response.ok) {
      $('#dataDirText').textContent = response.info.dataDir;
      $('#dataDirText').title = response.info.dataDir;
      $('#cacheCount').textContent = `${response.info.cacheCount} 条`;
    }
  } catch { /* ignore */ }
}

/* ---------- window controls ---------- */

async function updateWindowMaxIcon() {
  const isMax = await window.ink.isMaximized();
  state.maxIconState = Boolean(isMax);
  const use = $('#winMax use');
  if (use) use.setAttribute('href', isMax ? '#i-restore' : '#i-max');
}

/* ---------- event binding ---------- */

function bindEvents() {
  $('#importBtn').addEventListener('click', pickAndImport);
  $('#welcomeImport').addEventListener('click', pickAndImport);
  $('#settingsBtn').addEventListener('click', () => openSettings('translate'));
  $('#quickSettings').addEventListener('click', () => openSettings('reading'));
  $('#vocabBtn').addEventListener('click', openVocab);
  $('#themeBtn').addEventListener('click', toggleTheme);
  $('#sidebarToggle').addEventListener('click', () => {
    document.body.classList.toggle('sidebar-collapsed');
    hidePopover();
    setTimeout(() => {
      if (state.currentBook && getReadMode() === 'paged') repaginatePreserving(readingFraction());
    }, 320);
  });

  $('#searchInput').addEventListener('input', renderBooks);

  $('#prevBtn').addEventListener('click', () => turnPage(-1));
  $('#nextBtn').addEventListener('click', () => turnPage(1));
  $('#pagePrevBtn').addEventListener('click', () => turnPage(-1));
  $('#pageNextBtn').addEventListener('click', () => turnPage(1));
  $('#prevChapterBtn').addEventListener('click', () => gotoChapter(state.chapterIndex - 1));
  $('#nextChapterBtn').addEventListener('click', () => gotoChapter(state.chapterIndex + 1));
  $('#chapterSelect').addEventListener('change', (event) => gotoChapter(Number(event.target.value)));
  $('#modeToggle').addEventListener('click', toggleReadMode);

  $('#fontUp').addEventListener('click', () => changeFontSize(1));
  $('#fontDown').addEventListener('click', () => changeFontSize(-1));

  $('#readerScroll').addEventListener('scroll', () => {
    if (getReadMode() !== 'scroll') return;
    updateReadingProgress();
    updatePageBar();
    scheduleProgressSave();
  }, { passive: true });

  $('#readerScroll').addEventListener('wheel', (event) => {
    if (getReadMode() !== 'paged') return;
    event.preventDefault();
    if (event.ctrlKey) return;
    const now = performance.now();
    if (now < state.pageLockUntil) return;
    if (Math.abs(event.deltaY) < 18) return;
    state.pageLockUntil = now + 520;
    turnPage(event.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  bindSelectionEvents();

  $('#popover').addEventListener('click', (event) => {
    const button = event.target.closest('[data-pop]');
    if (!button) return;
    const action = button.dataset.pop;
    if (action === 'close') hidePopover();
    else if (action === 'copy') copyResult();
    else if (action === 'speak') speakSelection();
    else if (action === 'retry') requestTranslation();
    else if (action === 'save') saveCurrentWord();
  });

  document.addEventListener('mousedown', (event) => {
    if (!popoverVisible()) return;
    if ($('#popover').contains(event.target)) return;
    if (event.target.closest('#reader')) return;
    hidePopover();
  });

  document.addEventListener('keydown', (event) => {
    if (state.recordingShortcut) {
      if (handleShortcutRecording(event)) return;
    }
    const tag = (event.target.tagName || '').toLowerCase();
    const typing = ['input', 'select', 'textarea'].includes(tag) || event.target.isContentEditable;
    if (event.key === 'Escape') {
      if (!$('#confirmOverlay').classList.contains('hidden')) {
        closeConfirm(false);
        return;
      }
      if (!$('#vocabOverlay').classList.contains('hidden')) {
        closeVocab();
        return;
      }
      if (!$('#settingsOverlay').classList.contains('hidden')) {
        closeSettingsModal();
        return;
      }
      if (popoverVisible()) hidePopover();
      return;
    }
    if (typing) return;
    if (isAnyOverlayOpen()) return;

    if (shortcutMatches(event, state.settings.pagePrevKey)) {
      event.preventDefault();
      turnPage(-1);
      return;
    }
    if (shortcutMatches(event, state.settings.pageNextKey)) {
      event.preventDefault();
      turnPage(1);
      return;
    }
    if (event.altKey && (event.key === 't' || event.key === 'T')) {
      event.preventDefault();
      handleSelection(true);
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'o') {
      event.preventDefault();
      pickAndImport();
    }
    if ((event.ctrlKey || event.metaKey) && (event.key === '+' || event.key === '=')) {
      event.preventDefault();
      changeFontSize(1);
    }
    if ((event.ctrlKey || event.metaKey) && event.key === '-') {
      event.preventDefault();
      changeFontSize(-1);
    }
  });

  window.addEventListener('resize', () => {
    hidePopover();
    clearTimeout(state.resizeTimer);
    state.resizeTimer = setTimeout(() => {
      if (!state.currentBook) return;
      if (getReadMode() === 'paged') repaginatePreserving(readingFraction());
      else updateReadingProgress();
    }, 160);
  });

  /* settings */
  $('#closeSettings').addEventListener('click', closeSettingsModal);
  $('#cancelSettings').addEventListener('click', closeSettingsModal);
  $('#saveSettings').addEventListener('click', saveSettingsForm);
  $('#settingsOverlay').addEventListener('mousedown', (event) => {
    if (state.recordingShortcut && !event.target.closest('.key-capture')) stopShortcutRecording();
    if (event.target === $('#settingsOverlay')) closeSettingsModal();
  });
  $$('.settings-tab').forEach((button) => {
    button.addEventListener('click', () => switchSettingsTab(button.dataset.tab));
  });
  $$('input[name="readMode"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (input.checked) state.draftReadMode = input.value;
    });
  });
  $('#prevKeyBtn').addEventListener('click', () => startShortcutRecording('prev'));
  $('#nextKeyBtn').addEventListener('click', () => startShortcutRecording('next'));
  $('#resetKeysBtn').addEventListener('click', () => {
    state.recordingShortcut = null;
    state.draftPrevKey = 'ArrowLeft';
    state.draftNextKey = 'ArrowRight';
    refreshShortcutButtons();
  });

  $('#setSourceLang').addEventListener('change', (event) => {
    $('#customSourceRow').classList.toggle('hidden', event.target.value !== 'custom');
    if (event.target.value === 'custom') setTimeout(() => $('#setCustomSource').focus(), 30);
  });
  $('#toggleKey').addEventListener('click', () => {
    const input = $('#setApiKey');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#toggleKey').textContent = show ? '隐藏' : '显示';
  });
  $('#testBtn').addEventListener('click', testConnection);

  $$('#themeOptions .theme-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.draftTheme = card.dataset.themeValue;
      updateThemeCards();
      previewReadingSettings();
    });
  });
  $('#pickBackgroundBtn').addEventListener('click', pickBackgroundImage);
  $('#clearBackgroundBtn').addEventListener('click', clearBackgroundImage);
  $('#setBackgroundOpacity').addEventListener('input', previewBackgroundSettings);
  ['#setFontFamily', '#setFontSize', '#setLineHeight', '#setContentWidth'].forEach((selector) => {
    $(selector).addEventListener('input', previewReadingSettings);
    $(selector).addEventListener('change', previewReadingSettings);
  });
  $('#openDataBtn').addEventListener('click', () => window.ink.openDataDir());
  $('#clearCacheBtn').addEventListener('click', async () => {
    const confirmed = await askConfirm('确定清空本地翻译缓存吗？已收藏的生词不会受影响。', { title: '清空翻译缓存', okLabel: '清空' });
    if (!confirmed) return;
    await window.ink.clearCache();
    refreshAboutInfo();
    showToast('翻译缓存已清空', 'success');
  });
  $('#deepseekLink').addEventListener('click', () => window.ink.openExternal('https://platform.deepseek.com'));

  /* vocabulary */
  $('#closeVocab').addEventListener('click', closeVocab);
  $('#vocabOverlay').addEventListener('mousedown', (event) => {
    if (event.target === $('#vocabOverlay')) closeVocab();
  });
  $('#vocabSearch').addEventListener('input', (event) => {
    state.vocabFilter = event.target.value;
    renderVocab();
  });
  $('#exportVocabBtn').addEventListener('click', exportVocab);

  /* confirm */
  $('#confirmCancel').addEventListener('click', () => closeConfirm(false));
  $('#confirmOk').addEventListener('click', () => closeConfirm(true));
  $('#confirmOverlay').addEventListener('mousedown', (event) => {
    if (event.target === $('#confirmOverlay')) closeConfirm(false);
  });

  /* window */
  $('#winMin').addEventListener('click', () => window.ink.minimize());
  $('#winMax').addEventListener('click', async () => {
    await window.ink.toggleMaximize();
    updateWindowMaxIcon();
  });
  $('#winClose').addEventListener('click', () => window.ink.close());
  $('#titlebar').addEventListener('dblclick', (event) => {
    if (event.target.closest('.window-controls')) return;
    window.ink.toggleMaximize().then(updateWindowMaxIcon);
  });
  window.ink.onWindowState((payload) => {
    state.maxIconState = Boolean(payload.maximized);
    const use = $('#winMax use');
    if (use) use.setAttribute('href', payload.maximized ? '#i-restore' : '#i-max');
  });
  window.ink.onImportProgress(onImportProgress);

  /* drag & drop */
  window.addEventListener('dragenter', (event) => {
    if (![...event.dataTransfer.types].includes('Files')) return;
    event.preventDefault();
    state.dropDepth += 1;
    $('#dropOverlay').classList.add('show');
  });
  window.addEventListener('dragover', (event) => {
    if (![...event.dataTransfer.types].includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', () => {
    state.dropDepth = Math.max(0, state.dropDepth - 1);
    if (state.dropDepth === 0) $('#dropOverlay').classList.remove('show');
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    state.dropDepth = 0;
    $('#dropOverlay').classList.remove('show');
    if (event.dataTransfer.files?.length) importDroppedFiles(event.dataTransfer.files);
  });

  window.addEventListener('beforeunload', () => {
    if (state.currentBook) {
      const progress = currentProgress();
      if (progress) window.ink.saveProgress({ id: state.currentBook.id, progress });
    }
  });
}

async function changeFontSize(delta) {
  const fraction = readingFraction();
  const next = Math.max(15, Math.min(28, (Number(state.settings.fontSize) || 19) + delta));
  state.settings.fontSize = next;
  applyReaderStyle(state.settings);
  await persistSettings({ fontSize: next }, { silent: true });
  if (state.currentBook && getReadMode() === 'paged') repaginatePreserving(fraction);
  showToast(`字号 ${next}px`, '', 1000);
}
