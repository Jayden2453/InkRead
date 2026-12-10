'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_CONFIG = {
  apiKey: '',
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
  windowBounds: null,
};

class Store {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.booksDir = path.join(baseDir, 'books');
    this.configFile = path.join(baseDir, 'config.json');
    this.libraryFile = path.join(baseDir, 'library.json');
    this.cacheFile = path.join(baseDir, 'cache.json');
    this.vocabFile = path.join(baseDir, 'vocab.json');
    this.cache = new Map();
    this.cacheTimer = null;
    this.library = [];
  }

  init() {
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.booksDir, { recursive: true });
    this.library = this._readJson(this.libraryFile, []);
    if (!Array.isArray(this.library)) this.library = [];
    this._loadCache();
  }

  _readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  }

  _writeJson(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, file);
  }

  getConfig() {
    const saved = this._readJson(this.configFile, {});
    const merged = { ...DEFAULT_CONFIG, ...saved };
    const legacyDefaults = saved.readMode === undefined
      && (saved.fontSize === undefined || Number(saved.fontSize) === 19)
      && (saved.lineHeight === undefined || Number(saved.lineHeight) === 2);
    if (legacyDefaults) {
      merged.fontSize = 18;
      merged.lineHeight = 1.85;
    }
    return merged;
  }

  getPublicConfig() {
    const { apiKey, ...rest } = this.getConfig();
    return { ...rest, hasApiKey: Boolean(apiKey && apiKey.trim()) };
  }

  saveConfig(patch) {
    const current = this.getConfig();
    const next = { ...current };
    const allowed = [
      'apiKey', 'baseUrl', 'model', 'sourceLang', 'customSourceLang', 'targetLang',
      'autoTranslate', 'triggerMode', 'sendContext', 'theme', 'fontFamily',
      'fontSize', 'lineHeight', 'contentWidth', 'readMode', 'pagePrevKey', 'pageNextKey',
      'backgroundImage', 'backgroundOpacity', 'resumeLast', 'windowBounds',
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) next[key] = patch[key];
    }
    if (patch.clearApiKey) next.apiKey = '';
    else if (patch.apiKey !== undefined && !String(patch.apiKey).trim()) next.apiKey = current.apiKey;
    if (typeof next.apiKey === 'string') next.apiKey = next.apiKey.trim();
    if (next.fontSize) next.fontSize = Math.min(28, Math.max(14, Number(next.fontSize) || 19));
    if (next.lineHeight) next.lineHeight = Math.min(2.6, Math.max(1.5, Number(next.lineHeight) || 2));
    if (next.contentWidth) next.contentWidth = Math.min(960, Math.max(520, Number(next.contentWidth) || 720));
    if (!['paged', 'scroll'].includes(next.readMode)) next.readMode = 'paged';
    if (next.pagePrevKey !== undefined) next.pagePrevKey = String(next.pagePrevKey || 'ArrowLeft').slice(0, 80);
    if (next.pageNextKey !== undefined) next.pageNextKey = String(next.pageNextKey || 'ArrowRight').slice(0, 80);
    if (next.pagePrevKey && next.pageNextKey && next.pagePrevKey === next.pageNextKey) {
      next.pageNextKey = next.pagePrevKey === 'ArrowRight' ? 'PageDown' : 'ArrowRight';
    }
    if (next.backgroundImage !== undefined) next.backgroundImage = String(next.backgroundImage || '').slice(0, 2000);
    if (next.backgroundOpacity !== undefined) {
      next.backgroundOpacity = Math.min(0.95, Math.max(0, Number(next.backgroundOpacity) || 0));
    }
    this._writeJson(this.configFile, next);
    return this.getPublicConfig();
  }

  listBooks() {
    return [...this.library].sort((a, b) => (b.lastOpenedAt || b.createdAt || 0) - (a.lastOpenedAt || a.createdAt || 0));
  }

  getBookMeta(id) {
    return this.library.find((b) => b.id === id) || null;
  }

  async saveBook(book) {
    const file = path.join(this.booksDir, `${book.id}.json`);
    const tmp = `${file}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(book), 'utf8');
    await fs.promises.rename(tmp, file);
  }

  async getBook(id) {
    if (!/^[a-f0-9-]{8,}$/i.test(String(id))) return null;
    try {
      return JSON.parse(await fs.promises.readFile(path.join(this.booksDir, `${id}.json`), 'utf8'));
    } catch {
      return null;
    }
  }

  addBookMeta(meta) {
    this.library = this.library.filter((b) => b.id !== meta.id);
    this.library.unshift(meta);
    this._saveLibrary();
  }

  updateBookMeta(id, patch) {
    const meta = this.library.find((b) => b.id === id);
    if (!meta) return null;
    Object.assign(meta, patch);
    this._saveLibrary();
    return meta;
  }

  async removeBook(id) {
    this.library = this.library.filter((b) => b.id !== id);
    this._saveLibrary();
    try {
      await fs.promises.unlink(path.join(this.booksDir, `${id}.json`));
    } catch {
      /* already gone */
    }
  }

  _saveLibrary() {
    this._writeJson(this.libraryFile, this.library);
  }

  _loadCache() {
    const data = this._readJson(this.cacheFile, {});
    if (data && typeof data === 'object') {
      for (const [key, value] of Object.entries(data)) this.cache.set(key, value);
    }
  }

  getCachedTranslation(key) {
    const hit = this.cache.get(key);
    if (!hit) return null;
    if (Date.now() - (hit.time || 0) > 1000 * 60 * 60 * 24 * 60) {
      this.cache.delete(key);
      return null;
    }
    return hit.result;
  }

  setCachedTranslation(key, result) {
    this.cache.set(key, { result, time: Date.now() });
    if (this.cache.size > 1200) {
      const sorted = [...this.cache.entries()].sort((a, b) => (a[1].time || 0) - (b[1].time || 0));
      for (let i = 0; i < sorted.length - 1000; i += 1) this.cache.delete(sorted[i][0]);
    }
    clearTimeout(this.cacheTimer);
    this.cacheTimer = setTimeout(() => this.flushCache(), 700);
    if (this.cacheTimer.unref) this.cacheTimer.unref();
  }

  flushCache() {
    clearTimeout(this.cacheTimer);
    try {
      this._writeJson(this.cacheFile, Object.fromEntries(this.cache));
    } catch {
      /* ignore cache write failures */
    }
  }

  clearCache() {
    this.cache.clear();
    this.flushCache();
  }

  getCacheCount() {
    return this.cache.size;
  }

  listVocab() {
    const data = this._readJson(this.vocabFile, []);
    return Array.isArray(data) ? data : [];
  }

  addVocab(entry) {
    const list = this.listVocab();
    const existing = list.find((v) => v.word === entry.word && v.bookId === entry.bookId);
    if (existing) {
      Object.assign(existing, entry, { id: existing.id, createdAt: existing.createdAt });
      this._writeJson(this.vocabFile, list);
      return existing;
    }
    const item = {
      ...entry,
      id: crypto.randomUUID(),
      createdAt: Date.now(),
    };
    list.unshift(item);
    this._writeJson(this.vocabFile, list);
    return item;
  }

  removeVocab(id) {
    const list = this.listVocab().filter((v) => v.id !== id);
    this._writeJson(this.vocabFile, list);
    return list;
  }

  getDataInfo() {
    let bytes = 0;
    const walk = (dir) => {
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else {
          try { bytes += fs.statSync(full).size; } catch { /* ignore */ }
        }
      }
    };
    walk(this.baseDir);
    return { dataDir: this.baseDir, bytes, cacheCount: this.getCacheCount(), bookCount: this.library.length };
  }
}

module.exports = { Store, DEFAULT_CONFIG };
