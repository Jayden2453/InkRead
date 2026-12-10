'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/lib/store');

test('legacy default font settings migrate to the denser page layout once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkread-migrate-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ fontSize: 19, lineHeight: 2 }), 'utf8');
  try {
    const store = new Store(dataDir);
    store.init();
    assert.equal(store.getConfig().fontSize, 18);
    assert.equal(store.getConfig().lineHeight, 1.85);
    assert.equal(store.getConfig().readMode, 'paged');

    store.saveConfig({});
    const reloaded = new Store(dataDir);
    reloaded.init();
    assert.equal(reloaded.getConfig().fontSize, 18);
    assert.equal(reloaded.getConfig().lineHeight, 1.85);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('custom font settings survive migration', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkread-migrate2-'));
  const dataDir = path.join(dir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ fontSize: 23, lineHeight: 2 }), 'utf8');
  try {
    const store = new Store(dataDir);
    store.init();
    assert.equal(store.getConfig().fontSize, 23);
    assert.equal(store.getConfig().lineHeight, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
