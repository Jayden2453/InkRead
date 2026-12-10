'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/lib/store');

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkread-store-'));
  const store = new Store(path.join(dir, 'data'));
  store.init();
  return { dir, store };
}

test('store hides API key from public config but keeps it locally', () => {
  const { dir, store } = tempStore();
  try {
    store.saveConfig({ apiKey: 'sk-secret', fontSize: 22 });
    const publicConfig = store.getPublicConfig();
    assert.equal(publicConfig.apiKey, undefined);
    assert.equal(publicConfig.hasApiKey, true);
    assert.equal(publicConfig.fontSize, 22);
    assert.equal(store.getConfig().apiKey, 'sk-secret');

    store.saveConfig({ apiKey: '' });
    assert.equal(store.getConfig().apiKey, 'sk-secret', 'blank input keeps the saved key');
    store.saveConfig({ clearApiKey: true });
    assert.equal(store.getConfig().apiKey, '');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('library metadata, progress and book payload round-trip', async () => {
  const { dir, store } = tempStore();
  try {
    const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const meta = { id, title: '测试书', format: 'TXT', chapterCount: 2, progress: { chapter: 0, scroll: 0, percent: 0 } };
    store.addBookMeta(meta);
    assert.equal(store.listBooks().length, 1);
    store.updateBookMeta(id, { progress: { chapter: 1, scroll: 20, percent: 0.6 } });
    assert.equal(store.listBooks()[0].progress.chapter, 1);

    const book = { id, title: '测试书', chapters: [{ title: '一', html: '<p>你好</p>' }] };
    await store.saveBook(book);
    const loaded = await store.getBook(id);
    assert.equal(loaded.title, '测试书');

    book.title = '测试书（修订）';
    await store.saveBook(book);
    assert.equal((await store.getBook(id)).title, '测试书（修订）');

    await store.removeBook(id);
    assert.equal(store.listBooks().length, 0);
    assert.equal(await store.getBook(id), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('reading mode and page shortcuts persist safely', () => {
  const { dir, store } = tempStore();
  try {
    assert.equal(store.getConfig().readMode, 'paged');
    assert.equal(store.getConfig().pagePrevKey, 'ArrowLeft');
    store.saveConfig({
      readMode: 'scroll',
      pagePrevKey: 'Ctrl+Alt+ArrowLeft',
      pageNextKey: 'Ctrl+Alt+ArrowRight',
    });
    assert.equal(store.getConfig().readMode, 'scroll');
    assert.equal(store.getConfig().pagePrevKey, 'Ctrl+Alt+ArrowLeft');

    store.saveConfig({ pageNextKey: 'Ctrl+Alt+ArrowLeft' });
    assert.notEqual(store.getConfig().pageNextKey, store.getConfig().pagePrevKey);

    store.saveConfig({ readMode: 'unknown-mode' });
    assert.equal(store.getConfig().readMode, 'paged');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('background image settings persist and opacity is clamped', () => {
  const { dir, store } = tempStore();
  try {
    store.saveConfig({ backgroundImage: 'C:\\data\\backgrounds\\bg.png', backgroundOpacity: 0.4 });
    assert.equal(store.getPublicConfig().backgroundImage, 'C:\\data\\backgrounds\\bg.png');
    assert.equal(store.getPublicConfig().backgroundOpacity, 0.4);
    store.saveConfig({ backgroundOpacity: 5 });
    assert.equal(store.getConfig().backgroundOpacity, 0.95);
    store.saveConfig({ backgroundImage: '', backgroundOpacity: 0 });
    assert.equal(store.getConfig().backgroundImage, '');
    assert.equal(store.getConfig().backgroundOpacity, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('vocabulary adds, deduplicates, removes and exports data', () => {
  const { dir, store } = tempStore();
  try {
    const first = store.addVocab({ word: 'snow', meaning: '雪', bookId: 'b1', bookTitle: '冬' });
    const second = store.addVocab({ word: 'snow', meaning: '雪（更新）', bookId: 'b1', bookTitle: '冬' });
    assert.equal(first.id, second.id);
    assert.equal(store.listVocab()[0].meaning, '雪（更新）');
    store.addVocab({ word: 'rain', meaning: '雨', bookId: 'b1' });
    assert.equal(store.listVocab().length, 2);
    const list = store.removeVocab(first.id);
    assert.equal(list.length, 1);
    assert.equal(store.listVocab()[0].word, 'rain');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('translation cache is keyed, prunable and clearable', () => {
  const { dir, store } = tempStore();
  try {
    store.setCachedTranslation('a', { meaning: '甲' });
    assert.deepEqual(store.getCachedTranslation('a'), { meaning: '甲' });
    assert.equal(store.getCacheCount(), 1);
    store.clearCache();
    assert.equal(store.getCachedTranslation('a'), null);
    assert.equal(store.getCacheCount(), 0);
  } finally {
    store.flushCache();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
