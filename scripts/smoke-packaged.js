'use strict';

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exe = path.join(__dirname, '..', 'release', 'win-unpacked', 'InkRead.exe');
const testDataDir = path.join(os.tmpdir(), 'inkread-smoke-data');
const port = 9334;
let child = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startMockApi() {
  const payload = {
    word: '静まり返る',
    reading: 'しずまりかえる',
    partOfSpeech: 'v.',
    meaning: '鸦雀无声；彻底安静下来',
    nuance: '书面语，常用于描写场景忽然安静',
    examples: [{ source: '教室が静まり返った。', translation: '教室里鸦雀无声。' }],
    language: '日语',
  };
  const server = http.createServer((request, response) => {
    request.resume();
    request.on('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: JSON.stringify(payload) } }],
      }));
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function findPage() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const pages = await response.json();
      const page = pages.find((item) => item.type === 'page' && item.title);
      if (page) return page;
    } catch { /* keep waiting */ }
    await sleep(300);
  }
  throw new Error('Packaged app did not expose a page');
}

async function evaluate(wsUrl, expression) {
  const socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP evaluation timed out')), 40000);
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== 1) return;
      clearTimeout(timer);
      if (message.error) reject(new Error(message.error.message));
      else if (message.result?.exceptionDetails) reject(new Error(message.result.exceptionDetails.text));
      else resolve(message.result?.result?.value);
    });
    socket.send(JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true },
    }));
  });
  socket.close();
  return result;
}

(async () => {
  let api = null;
  try {
    api = await startMockApi();
    const apiPort = api.address().port;
    fs.rmSync(testDataDir, { recursive: true, force: true });
    const bgDir = path.join(testDataDir, 'data', 'backgrounds');
    fs.mkdirSync(bgDir, { recursive: true });
    const backgroundPath = path.join(bgDir, 'smoke-background.png');
    fs.copyFileSync(path.join(__dirname, '..', 'build', 'icon.png'), backgroundPath);
    fs.writeFileSync(
      path.join(testDataDir, 'data', 'config.json'),
      JSON.stringify({ backgroundImage: backgroundPath, backgroundOpacity: 0.3 }),
      'utf8',
    );
    child = spawn(exe, [`--remote-debugging-port=${port}`], {
      stdio: 'ignore',
      env: { ...process.env, INKREAD_DATA_DIR: testDataDir },
    });
    const page = await findPage();
    console.log('Page:', page.title, page.url);
    await sleep(1200);

    const result = await evaluate(page.webSocketDebuggerUrl, `(async () => {
      const before = await window.ink.listBooks();
      const text = '第一章 测试导入\\n这是通过打包程序导入的测试正文。\\n\\n第二章 继续\\n第二段内容。';
      const imported = await window.ink.importBuffers([{ fileName: 'smoke-test.txt', buffer: new TextEncoder().encode(text) }]);
      const book = imported.imported && imported.imported[0];
      let openOk = false;
      let chapters = 0;
      if (book) {
        const data = await window.ink.getBook(book.id);
        openOk = Boolean(data.ok && data.book && data.book.chapters.length === 2);
        chapters = data.ok ? data.book.chapters.length : 0;
        await window.ink.deleteBook(book.id);
      }

      await window.ink.saveSettings({
        apiKey: 'sk-smoke-test',
        baseUrl: 'http://127.0.0.1:${apiPort}',
        model: 'deepseek-chat',
        sourceLang: 'auto',
        targetLang: '简体中文',
        sendContext: true,
      });
      await window.ink.saveSettings({
        readMode: 'scroll',
        pagePrevKey: 'Ctrl+Alt+ArrowLeft',
        pageNextKey: 'Ctrl+Alt+ArrowRight',
      });
      const readingSettings = await window.ink.getSettings();
      const translated = await window.ink.translate({
        text: '静まり返る',
        context: '雪の降る夜、町はしんと静まり返っていた。',
      });
      const cached = await window.ink.translate({
        text: '静まり返る',
        context: '雪の降る夜、町はしんと静まり返っていた。',
      });
      await window.ink.clearCache();
      await window.ink.saveSettings({
        clearApiKey: true,
        baseUrl: 'https://api.deepseek.com',
        readMode: 'paged',
        pagePrevKey: 'ArrowLeft',
        pageNextKey: 'ArrowRight',
      });

      const after = await window.ink.listBooks();
      const info = await window.ink.info();
      const settings = await window.ink.getSettings();
      const background = await window.ink.loadBackground();
      const backgroundLayer = document.getElementById('customBg');
      return {
        hasBridge: typeof window.ink === 'object',
        appVersion: info.version,
        beforeBooks: before.books.length,
        importOk: imported.ok,
        importedCount: imported.imported.length,
        chapters,
        openOk,
        afterBooks: after.books.length,
        translateOk: translated.ok,
        translatedWord: translated.ok ? translated.result.word : '',
        translatedMeaning: translated.ok ? translated.result.meaning : '',
        translateCached: translated.ok ? translated.result.cached : null,
        secondCached: cached.ok ? cached.result.cached : null,
        readingMode: readingSettings.ok ? readingSettings.settings.readMode : null,
        pagePrevKey: readingSettings.ok ? readingSettings.settings.pagePrevKey : null,
        pageNextKey: readingSettings.ok ? readingSettings.settings.pageNextKey : null,
        backgroundOk: Boolean(background.ok && background.image && background.image.dataUrl.startsWith('data:image/png')),
        backgroundApplied: Boolean(backgroundLayer && backgroundLayer.style.backgroundImage.startsWith('url("data:image/png')),
        backgroundOpacity: settings.ok ? settings.settings.backgroundOpacity : null,
        keyCleared: settings.ok ? settings.settings.hasApiKey === false : null,
        rendererTitle: document.title,
        hasSearch: Boolean(document.getElementById('searchInput')),
      };
    })()`);

    console.log(JSON.stringify(result, null, 2));
    const pass = result.hasBridge && result.importOk && result.importedCount === 1
      && result.chapters === 2 && result.openOk && result.afterBooks === result.beforeBooks
      && result.translateOk && result.translatedWord === '静まり返る'
      && result.translateCached === false && result.secondCached === true
      && result.readingMode === 'scroll' && result.pagePrevKey === 'Ctrl+Alt+ArrowLeft'
      && result.pageNextKey === 'Ctrl+Alt+ArrowRight'
      && result.backgroundOk === true && result.backgroundOpacity === 0.3
      && result.backgroundApplied === true
      && result.keyCleared === true;
    console.log(pass ? 'PACKAGED_SMOKE_TEST_PASS' : 'PACKAGED_SMOKE_TEST_FAIL');
    await evaluate(page.webSocketDebuggerUrl, 'window.ink.close(); true');
    await sleep(800);
    process.exitCode = pass ? 0 : 1;
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    try { child?.kill(); } catch { /* ignore */ }
    try { api?.close(); } catch { /* ignore */ }
    try { fs.rmSync(testDataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
})();
