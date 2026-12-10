'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, screen, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const crypto = require('crypto');

const { Store } = require('./src/lib/store');
const { parseBook, SUPPORTED_EXTENSIONS } = require('./src/lib/parsers');
const deepseek = require('./src/lib/deepseek');

const IS_SCREENSHOT = process.argv.includes('--screenshot');
const IS_DEV = process.argv.includes('--dev');

if (process.env.INKREAD_DATA_DIR) {
  app.setPath('userData', path.resolve(process.env.INKREAD_DATA_DIR));
} else if (IS_SCREENSHOT) {
  const shotData = path.join(os.tmpdir(), 'inkread-screenshot-data');
  try { fs.rmSync(shotData, { recursive: true, force: true }); } catch { /* ignore */ }
  app.setPath('userData', shotData);
} else {
  app.setPath('userData', path.join(app.getPath('appData'), 'InkRead'));
}

let win = null;
let store = null;
let cacheFlushBound = false;
let screenshotServer = null;

app.setName('InkRead');
app.setAppUserModelId('com.inkread.app');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}

function publicAppInfo() {
  return {
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    dataDir: store ? store.baseDir : '',
    supported: [...SUPPORTED_EXTENSIONS].map((ext) => ext.slice(1)),
  };
}

function errorPayload(error) {
  return {
    ok: false,
    error: {
      message: (error && error.message) || '操作失败，请稍后重试',
      code: (error && error.code) || 'UNKNOWN',
    },
  };
}

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

function backgroundsDir() {
  return path.join(store.baseDir, 'backgrounds');
}

function isInsideBackgrounds(filePath) {
  const dir = path.resolve(backgroundsDir());
  const resolved = path.resolve(String(filePath || ''));
  return resolved === dir || resolved.startsWith(`${dir}${path.sep}`);
}

async function imageFileToDataUrl(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) throw new Error('不支持这种图片格式，请选择 PNG、JPG、WEBP、GIF、BMP 或 AVIF');
  const stat = await fs.promises.stat(filePath);
  if (stat.size > 25 * 1024 * 1024) throw new Error('背景图片不能超过 25 MB');
  const buffer = await fs.promises.readFile(filePath);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

async function cleanupBackgroundFiles(keepPath) {
  const dir = backgroundsDir();
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(dir, entry.name);
      if (path.resolve(full) === path.resolve(keepPath || '')) continue;
      if (path.resolve(full) === path.resolve(store.getConfig().backgroundImage || '')) continue;
      try { await fs.promises.unlink(full); } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

function safeBounds(saved) {
  const fallback = { width: 1280, height: 840 };
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') return fallback;
  const bounds = {
    width: Math.max(980, Math.min(2000, Math.round(saved.width))),
    height: Math.max(640, Math.min(1400, Math.round(saved.height))),
    x: Number.isFinite(saved.x) ? Math.round(saved.x) : undefined,
    y: Number.isFinite(saved.y) ? Math.round(saved.y) : undefined,
  };
  if (bounds.x !== undefined && bounds.y !== undefined) {
    const visible = screen.getAllDisplays().some((display) => {
      const area = display.workArea;
      return bounds.x < area.x + area.width && bounds.x + bounds.width > area.x
        && bounds.y < area.y + area.height && bounds.y + bounds.height > area.y;
    });
    if (!visible) {
      delete bounds.x;
      delete bounds.y;
    }
  }
  return bounds;
}

function createWindow() {
  const config = store.getConfig();
  const bounds = safeBounds(config.windowBounds);
  const iconPath = path.join(__dirname, 'build', 'icon.png');

  win = new BrowserWindow({
    ...bounds,
    minWidth: 980,
    minHeight: 640,
    show: false,
    frame: false,
    backgroundColor: config.theme === 'night' ? '#141312' : '#f2eee6',
    title: 'InkRead',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webSecurity: true,
    },
  });

  win.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    win.show();
    if (config.windowBounds && config.windowBounds.maximized) win.maximize();
    if (IS_DEV) win.webContents.openDevTools({ mode: 'detach' });
    if (IS_SCREENSHOT) runScreenshotMode();
  });

  win.on('maximize', () => win.webContents.send('win:state', { maximized: true }));
  win.on('unmaximize', () => win.webContents.send('win:state', { maximized: false }));

  win.on('close', () => {
    try {
      const isMax = win.isMaximized();
      const current = isMax ? win.getNormalBounds() : win.getBounds();
      store.saveConfig({ windowBounds: { ...current, maximized: isMax } });
      store.flushCache();
    } catch { /* ignore */ }
  });

  win.on('closed', () => { win = null; });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && IS_DEV) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });
}

async function importBuffers(files, sourceLabel = '文件') {
  const imported = [];
  const errors = [];
  const total = files.length;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const name = String(file.fileName || file.name || `${sourceLabel} ${index + 1}`);
    try {
      if (win && !win.isDestroyed()) {
        win.webContents.send('import:progress', { phase: 'start', name, index: index + 1, total });
      }
      const buffer = Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer);
      if (buffer.length > 200 * 1024 * 1024) throw new Error('文件超过 200 MB，暂不支持导入');
      const parsed = await parseBook({ buffer, fileName: name });
      const id = crypto.randomUUID();
      const now = Date.now();
      const book = {
        id,
        title: parsed.title,
        author: parsed.author,
        format: parsed.format,
        chapters: parsed.chapters,
        wordCount: parsed.wordCount,
        createdAt: now,
      };
      const meta = {
        id,
        title: parsed.title,
        author: parsed.author,
        format: parsed.format,
        chapterCount: parsed.chapters.length,
        wordCount: parsed.wordCount,
        createdAt: now,
        lastOpenedAt: now,
        sourceName: name,
        hue: Number.parseInt(id.slice(0, 4), 16) % 360,
        progress: { chapter: 0, scroll: 0, percent: 0 },
      };
      await store.saveBook(book);
      store.addBookMeta(meta);
      imported.push(meta);
      if (win && !win.isDestroyed()) {
        win.webContents.send('import:progress', { phase: 'done', name, index: index + 1, total, meta });
      }
    } catch (error) {
      errors.push({ name, message: error.message || '导入失败' });
      if (win && !win.isDestroyed()) {
        win.webContents.send('import:progress', { phase: 'error', name, index: index + 1, total, message: error.message });
      }
    }
  }
  return { imported, errors };
}

function registerIpc() {
  ipcMain.handle('app:info', () => publicAppInfo());

  ipcMain.handle('settings:get', () => ({ ok: true, settings: store.getPublicConfig() }));
  ipcMain.handle('settings:save', (event, patch) => {
    try {
      const clean = { ...(patch || {}) };
      if (clean.apiKey !== undefined && !String(clean.apiKey).trim()) delete clean.apiKey;
      const settings = store.saveConfig(clean);
      return { ok: true, settings };
    } catch (error) {
      return errorPayload(error);
    }
  });
  ipcMain.handle('settings:test', async (event, payload) => {
    try {
      const config = store.getConfig();
      const key = payload && payload.apiKey ? String(payload.apiKey).trim() : config.apiKey;
      const result = await deepseek.testConnection({
        config: { ...config, ...(payload?.baseUrl ? { baseUrl: payload.baseUrl } : {}), ...(payload?.model ? { model: payload.model } : {}) },
        apiKeyOverride: key,
      });
      return { ok: true, ...result };
    } catch (error) {
      return errorPayload(error);
    }
  });

  ipcMain.handle('books:list', () => ({ ok: true, books: store.listBooks() }));

  ipcMain.handle('books:pick', async () => {
    if (!win) return { ok: false, error: { message: '窗口不可用', code: 'NO_WINDOW' } };
    const result = await dialog.showOpenDialog(win, {
      title: '导入小说',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '所有支持的格式', extensions: [...SUPPORTED_EXTENSIONS].map((ext) => ext.slice(1)) },
        { name: '电子书', extensions: ['epub', 'edup', 'pdf'] },
        { name: '办公文档', extensions: ['docx', 'pptx'] },
        { name: '文本', extensions: ['txt', 'md', 'markdown', 'html', 'htm', 'rtf'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths.length) return { ok: true, canceled: true, imported: [], errors: [] };
    const files = [];
    for (const filePath of result.filePaths) {
      try {
        const stat = await fs.promises.stat(filePath);
        if (stat.size > 200 * 1024 * 1024) {
          files.push({ fileName: path.basename(filePath), buffer: Buffer.alloc(0), tooLarge: true });
        } else {
          files.push({ fileName: path.basename(filePath), buffer: await fs.promises.readFile(filePath) });
        }
      } catch (error) {
        files.push({ fileName: path.basename(filePath), buffer: Buffer.alloc(0), readError: error.message });
      }
    }
    const valid = [];
    const earlyErrors = [];
    for (const file of files) {
      if (file.tooLarge) earlyErrors.push({ name: file.fileName, message: '文件超过 200 MB，暂不支持导入' });
      else if (file.readError) earlyErrors.push({ name: file.fileName, message: `无法读取文件：${file.readError}` });
      else valid.push(file);
    }
    const resultImport = await importBuffers(valid);
    return { ok: true, canceled: false, imported: resultImport.imported, errors: [...earlyErrors, ...resultImport.errors] };
  });

  ipcMain.handle('books:importBuffers', async (event, files) => {
    if (!Array.isArray(files) || !files.length) return { ok: true, imported: [], errors: [] };
    const mapped = files.map((file) => ({
      fileName: String(file.fileName || file.name || '未命名'),
      buffer: Buffer.from(file.buffer),
    }));
    const result = await importBuffers(mapped);
    return { ok: true, ...result };
  });

  ipcMain.handle('books:get', async (event, id) => {
    try {
      const book = await store.getBook(id);
      if (!book) throw new Error('书籍数据不存在，可能已被删除');
      const meta = store.getBookMeta(id);
      if (meta) store.updateBookMeta(id, { lastOpenedAt: Date.now() });
      return { ok: true, book, meta };
    } catch (error) {
      return errorPayload(error);
    }
  });

  ipcMain.handle('books:delete', async (event, id) => {
    try {
      await store.removeBook(id);
      return { ok: true };
    } catch (error) {
      return errorPayload(error);
    }
  });

  ipcMain.handle('books:progress', (event, payload) => {
    try {
      const { id, progress } = payload || {};
      if (!id || !progress) return { ok: false };
      store.updateBookMeta(id, {
        progress: {
          chapter: Math.max(0, Number(progress.chapter) || 0),
          scroll: Math.max(0, Number(progress.scroll) || 0),
          percent: Math.min(1, Math.max(0, Number(progress.percent) || 0)),
        },
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('translate', async (event, payload) => {
    try {
      const config = store.getConfig();
      const result = await deepseek.translate({
        config,
        text: payload?.text,
        context: payload?.context,
        store,
      });
      return { ok: true, result };
    } catch (error) {
      return errorPayload(error);
    }
  });

  ipcMain.handle('vocab:list', () => ({ ok: true, items: store.listVocab() }));
  ipcMain.handle('vocab:add', (event, entry) => {
    try {
      if (!entry || !entry.word) throw new Error('缺少生词内容');
      const item = store.addVocab({
        word: String(entry.word).slice(0, 300),
        reading: String(entry.reading || '').slice(0, 200),
        meaning: String(entry.meaning || '').slice(0, 1200),
        partOfSpeech: String(entry.partOfSpeech || '').slice(0, 80),
        sourceLang: String(entry.sourceLang || '').slice(0, 80),
        bookId: entry.bookId || '',
        bookTitle: String(entry.bookTitle || '').slice(0, 200),
        context: String(entry.context || '').slice(0, 500),
        examples: Array.isArray(entry.examples) ? entry.examples.slice(0, 2) : [],
      });
      return { ok: true, item, count: store.listVocab().length };
    } catch (error) {
      return errorPayload(error);
    }
  });
  ipcMain.handle('vocab:remove', (event, id) => {
    try {
      const items = store.removeVocab(String(id));
      return { ok: true, items, count: items.length };
    } catch (error) {
      return errorPayload(error);
    }
  });
  ipcMain.handle('vocab:export', async () => {
    try {
      if (!win) throw new Error('窗口不可用');
      const items = store.listVocab();
      if (!items.length) throw new Error('生词本还是空的');
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const result = await dialog.showSaveDialog(win, {
        title: '导出 CSV 生词本',
        defaultPath: `InkRead生词本-${stamp}.csv`,
        filters: [{ name: 'CSV 表格', extensions: ['csv'] }],
      });
      if (result.canceled || !result.filePath) return { ok: true, canceled: true };
      const esc = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const header = ['单词', '读音', '词性', '释义', '语感/用法', '例句', '原句', '来源', '添加时间'];
      const rows = items.map((item) => [
        item.word, item.reading, item.partOfSpeech, item.meaning, item.nuance || '',
        (item.examples || []).map((ex) => `${ex.source || ''}（${ex.translation || ''}）`).join(' / '),
        item.context || '', item.bookTitle || '',
        item.createdAt ? new Date(item.createdAt).toLocaleString('zh-CN') : '',
      ]);
      const csv = [header, ...rows].map((row) => row.map(esc).join(',')).join('\r\n');
      await fs.promises.writeFile(result.filePath, `\ufeff${csv}`, 'utf8');
      return { ok: true, path: result.filePath };
    } catch (error) {
      return errorPayload(error);
    }
  });

  ipcMain.handle('cache:clear', () => {
    store.clearCache();
    return { ok: true };
  });

  ipcMain.handle('background:pick', async () => {
    try {
      if (!win) throw new Error('窗口不可用');
      const result = await dialog.showOpenDialog(win, {
        title: '选择阅读背景图片',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }],
      });
      if (result.canceled || !result.filePaths.length) return { ok: true, canceled: true };
      const source = result.filePaths[0];
      const ext = path.extname(source).toLowerCase();
      if (!IMAGE_MIME[ext]) throw new Error('不支持这种图片格式');
      const stat = await fs.promises.stat(source);
      if (stat.size > 25 * 1024 * 1024) throw new Error('背景图片不能超过 25 MB');
      const dir = backgroundsDir();
      await fs.promises.mkdir(dir, { recursive: true });
      const dest = path.join(dir, `background-${Date.now()}${ext}`);
      await fs.promises.copyFile(source, dest);
      const dataUrl = await imageFileToDataUrl(dest);
      await cleanupBackgroundFiles(dest);
      return {
        ok: true,
        path: dest,
        dataUrl,
        fileName: path.basename(source),
      };
    } catch (error) {
      return errorPayload(error);
    }
  });

  ipcMain.handle('background:load', async () => {
    try {
      const filePath = store.getConfig().backgroundImage;
      if (!filePath || !isInsideBackgrounds(filePath)) return { ok: true, image: null };
      const dataUrl = await imageFileToDataUrl(filePath);
      return { ok: true, image: { path: filePath, dataUrl } };
    } catch {
      return { ok: true, image: null };
    }
  });

  ipcMain.handle('app:openExternal', async (event, url) => {
    if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false };
    await shell.openExternal(url);
    return { ok: true };
  });
  ipcMain.handle('app:openDataDir', async () => {
    await shell.openPath(store.baseDir);
    return { ok: true };
  });
  ipcMain.handle('app:dataInfo', () => ({ ok: true, info: store.getDataInfo() }));

  ipcMain.handle('win:minimize', () => win?.minimize());
  ipcMain.handle('win:toggleMaximize', () => {
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  ipcMain.handle('win:close', () => win?.close());
  ipcMain.handle('win:isMaximized', () => Boolean(win && win.isMaximized()));
}

async function startScreenshotServer() {
  const demoResult = {
    word: '静まり返る',
    reading: 'しずまりかえる',
    partOfSpeech: 'v.',
    meaning: '鸦雀无声；彻底安静下来。多用来形容原本喧闹的场所忽然变得没有一点声音。',
    nuance: '常与「町」「教室」「夜」等词搭配，带有一种屏息般的静态画面感。',
    examples: [
      { source: '教室が急に静まり返った。', translation: '教室里忽然鸦雀无声。' },
    ],
    language: '日语',
  };
  screenshotServer = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({
        id: 'demo',
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: JSON.stringify(demoResult) }, finish_reason: 'stop' }],
        usage: {},
      }));
    });
  });
  await new Promise((resolve) => screenshotServer.listen(0, '127.0.0.1', resolve));
  const address = screenshotServer.address();
  return address.port;
}

async function seedScreenshotData() {
  const existing = store.listBooks();
  if (existing.length) return;
  const bookId = 'deadbeef-0000-4000-8000-000000000001';
  const chapters = [
    {
      title: '雪の夜',
      html: [
        '<h2>一</h2>',
        '<p>雪の降る夜、町はしんと静まり返っていた。彼女は窓のそばに立ち、遠くの灯りをぼんやりと眺めていた。</p>',
        '<p>「明日も、きっと雪だろうね」と彼は小さな声で言った。暖炉の火が、二人の影をゆっくりと揺らしている。</p>',
        '<p>本屋の主人は古い辞書を棚から取り出し、そっと頁をめくった。言葉の一つひとつに、誰かの記憶が眠っているようだった。</p>',
        '<p>夜が更けても、雪は降りやまなかった。静かな時間だけが、部屋の中に積もっていく。</p>',
        '<p>テーブルの上には、飲みかけのお茶と、読みかけの詩集があった。頁の間には、去年の秋に拾った銀杏の葉が挟まれている。</p>',
        '<p>彼女は指先でその葉をそっと撫でた。乾いた葉は、かすかな音を立てて、遠い日の記憶を呼び起こすようだった。</p>',
        '<p>「言葉って、雪に似ていると思わない？」と彼女は言った。「降り積もって、いつのまにか景色を変えてしまうの」</p>',
        '<p>彼は答えのかわりに、窓の外へ目をやった。街灯の光の中で、雪の粒がゆっくりと舞っている。音もなく、けれど確かに世界を覆っていく。</p>',
        '<p>古い時計が、十一時を告げた。本屋の主人は椅子から立ち上がり、店の灯りを一つだけ残して、奥へと下がっていった。</p>',
        '<p>二人はしばらく黙って、それぞれの頁を読んでいた。ときどき、紙をめくる音だけが、部屋の静けさをやさしく破った。</p>',
        '<p>雪の夜には、時間の流れが少しだけ遅くなる。そういう夜に読む言葉は、普段よりも深く心に残る気がした。</p>',
        '<p>やがて彼女は本を閉じ、窓辺に置いた。ガラス越しに触れる冷たさが、指先からゆっくりと広がっていく。</p>',
        '<p>「また明日」と彼は言った。彼女はうなずいて、赤いマフラーを首に巻いた。扉を開けると、細かな雪が二人の間に吹き込んだ。</p>',
        '<p>足跡はすぐに白く埋もれていく。それでも、今夜交わした言葉だけは、しばらくのあいだ、胸の奥に灯りをともし続けるのだろう。</p>',
      ].join('\n'),
    },
    {
      title: 'The Old Bookshop',
      html: [
        '<p>The old bookshop stood at the corner of a narrow street, its windows glowing with a warm amber light.</p>',
        '<p>Every evening, the owner would arrange the weathered books on the shelves and greet the few visitors who wandered in from the rain.</p>',
        '<p>“A word is a small door,” she used to say. “Open it carefully, and you may find an entire world waiting on the other side.”</p>',
        '<p>Outside, the city hurried past. Inside, time moved at the gentle pace of a turning page.</p>',
      ].join('\n'),
    },
    {
      title: '译后记',
      html: [
        '<p>语言之间的距离，有时比我们想象的更远，有时又只隔着一层薄薄的窗纸。</p>',
        '<p>愿每一次停留，都能让你更靠近故事里那个安静的世界。</p>',
      ].join('\n'),
    },
  ];
  const parsed = {
    title: '雪夜随笔',
    author: '示例作者',
    format: 'EPUB',
    chapters,
    wordCount: chapters.reduce((sum, chapter) => sum + chapter.html.replace(/<[^>]+>/g, '').replace(/\s/g, '').length, 0),
  };
  const now = Date.now();
  await store.saveBook({
    id: bookId,
    title: parsed.title,
    author: parsed.author,
    format: parsed.format,
    chapters: parsed.chapters,
    wordCount: parsed.wordCount,
    createdAt: now,
  });
  store.addBookMeta({
    id: bookId,
    title: parsed.title,
    author: parsed.author,
    format: parsed.format,
    chapterCount: chapters.length,
    wordCount: parsed.wordCount,
    createdAt: now,
    lastOpenedAt: now,
    sourceName: '雪夜随笔.epub',
    hue: 18,
    progress: { chapter: 0, scroll: 0, percent: 0.05 },
  });
  store.addVocab({
    word: '静まり返る',
    reading: 'しずまりかえる',
    meaning: '鸦雀无声；彻底安静下来',
    partOfSpeech: 'v.',
    sourceLang: '日语',
    bookId,
    bookTitle: '雪夜随笔',
    context: '雪の降る夜、町はしんと静まり返っていた。',
    examples: [{ source: '教室が静まり返った。', translation: '教室里鸦雀无声。' }],
  });
}

async function runScreenshotMode() {
  try {
    await new Promise((resolve) => setTimeout(resolve, 2600));
    const shotDir = path.join(__dirname, 'screenshots');
    fs.mkdirSync(shotDir, { recursive: true });
    const image = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-reader.png'), image.toPNG());

    const movedPage = await win.webContents.executeJavaScript(`(() => {
      const total = Number(document.getElementById('pageTotal').textContent);
      if (total > 1) { document.getElementById('pageNextBtn').click(); return true; }
      return false;
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const imagePage2 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-reader-page2.png'), imagePage2.toPNG());
    if (movedPage) {
      await win.webContents.executeJavaScript("document.getElementById('pagePrevBtn').click(); true;");
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    await win.webContents.executeJavaScript(`
      (() => {
        const reader = document.querySelector('#reader');
        const walker = document.createTreeWalker(reader, NodeFilter.SHOW_TEXT);
        let node = null;
        let index = -1;
        while ((node = walker.nextNode())) {
          index = node.textContent.indexOf('静まり返って');
          if (index >= 0) break;
        }
        if (node && index >= 0) {
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 6);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          document.querySelector('#readerScroll').dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
        }
        return true;
      })();
    `);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const imageTranslation = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-translation.png'), imageTranslation.toPNG());

    await win.webContents.executeJavaScript("document.getElementById('popover').classList.add('hidden'); document.getElementById('settingsBtn').click(); true;");
    await new Promise((resolve) => setTimeout(resolve, 800));
    const image2 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-settings.png'), image2.toPNG());

    await win.webContents.executeJavaScript("document.querySelector('[data-tab=\\\"reading\\\"]').click(); true;");
    await new Promise((resolve) => setTimeout(resolve, 450));
    const imageReading = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-settings-reading.png'), imageReading.toPNG());

    await win.webContents.executeJavaScript("document.querySelector('[data-tab=\\\"about\\\"]').click(); true;");
    await new Promise((resolve) => setTimeout(resolve, 450));
    const imageAbout = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-settings-about.png'), imageAbout.toPNG());

    await win.webContents.executeJavaScript("document.getElementById('closeSettings').click(); document.getElementById('vocabBtn').click(); true;");
    await new Promise((resolve) => setTimeout(resolve, 700));
    const image3 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-vocab.png'), image3.toPNG());

    await win.webContents.executeJavaScript("document.getElementById('closeVocab').click(); document.getElementById('themeBtn').click(); true;");
    await new Promise((resolve) => setTimeout(resolve, 700));
    const image4 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-night.png'), image4.toPNG());

    await win.webContents.executeJavaScript("document.getElementById('modeToggle').click(); true;");
    await new Promise((resolve) => setTimeout(resolve, 700));
    const image5 = await win.webContents.capturePage();
    fs.writeFileSync(path.join(shotDir, 'ui-scroll.png'), image5.toPNG());
    console.log('Screenshots saved to', shotDir);
  } catch (error) {
    console.error('Screenshot failed:', error);
  } finally {
    app.quit();
  }
}

app.whenReady().then(async () => {
  store = new Store(path.join(app.getPath('userData'), 'data'));
  store.init();
  Menu.setApplicationMenu(null);

  if (IS_SCREENSHOT) {
    await seedScreenshotData();
    const port = await startScreenshotServer();
    let backgroundImage = '';
    const demoBackground = path.join(__dirname, 'screenshots', 'demo-background.png');
    if (fs.existsSync(demoBackground)) {
      const bgDir = path.join(store.baseDir, 'backgrounds');
      fs.mkdirSync(bgDir, { recursive: true });
      backgroundImage = path.join(bgDir, 'demo-background.png');
      fs.copyFileSync(demoBackground, backgroundImage);
    }
    store.saveConfig({
      theme: 'paper',
      sourceLang: 'auto',
      apiKey: 'demo-key',
      baseUrl: `http://127.0.0.1:${port}`,
      model: 'deepseek-chat',
      backgroundImage,
      backgroundOpacity: 0.25,
    });
  }

  registerIpc();

  if (!cacheFlushBound) {
    cacheFlushBound = true;
    app.on('before-quit', () => {
      try { store.flushCache(); } catch { /* ignore */ }
    });
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (screenshotServer) {
    try { screenshotServer.close(); } catch { /* ignore */ }
  }
  if (process.platform !== 'darwin') app.quit();
});
