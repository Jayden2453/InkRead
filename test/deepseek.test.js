'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const deepseek = require('../src/lib/deepseek');

const baseConfig = {
  apiKey: 'sk-test',
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  sourceLang: 'auto',
  customSourceLang: '',
  targetLang: '简体中文',
  sendContext: true,
};

test('detectLanguage recognises Japanese, English and Chinese', () => {
  assert.equal(deepseek.detectLanguage('静まり返る'), 'Japanese');
  assert.equal(deepseek.detectLanguage('snowfall'), 'English');
  assert.equal(deepseek.detectLanguage('安静的雪夜'), 'Chinese');
  assert.equal(deepseek.detectLanguage('안녕하세요'), 'Korean');
});

test('language canonicalisation accepts Chinese labels and custom values', () => {
  assert.equal(deepseek.canonicalLanguage('日语'), 'Japanese');
  assert.equal(deepseek.canonicalLanguage('English'), 'English');
  assert.equal(deepseek.canonicalLanguage('自动检测'), 'auto');
  assert.equal(deepseek.canonicalLanguage('意大利语'), '意大利语');
  const custom = deepseek.effectiveSource({ sourceLang: 'custom', customSourceLang: '意大利语' }, 'ciao');
  assert.equal(custom.label, '意大利语');
  const auto = deepseek.effectiveSource({ sourceLang: 'auto' }, 'hello world');
  assert.equal(auto.label, '英语');
});

test('extractJson tolerates markdown fences and trailing commas', () => {
  const parsed = deepseek.extractJson('```json\n{"word":"snow","meaning":"雪",}\n```');
  assert.equal(parsed.word, 'snow');
  assert.equal(parsed.meaning, '雪');
  assert.equal(deepseek.extractJson('not json'), null);
});

test('normalizeResult cleans fields and examples', () => {
  const result = deepseek.normalizeResult({
    word: 'snow',
    reading: '/snəʊ/',
    partOfSpeech: 'n.',
    meaning: '雪；下雪',
    nuance: '常见名词',
    examples: [{ source: 'The snow falls.', translation: '雪落了。' }, 'ignored'],
    language: '英语',
  }, { text: 'snow', source: { label: '英语' } });
  assert.equal(result.word, 'snow');
  assert.equal(result.reading, '/snəʊ/');
  assert.equal(result.examples.length, 2);
  assert.equal(result.examples[0].translation, '雪落了。');
  assert.equal(result.sourceLang, '英语');
});

test('translate sends a JSON-mode chat request and caches the result', async () => {
  const originalFetch = global.fetch;
  let captured;
  global.fetch = async (url, options) => {
    captured = { url, options, body: JSON.parse(options.body) };
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              word: '静まり返る',
              reading: 'しずまりかえる',
              partOfSpeech: 'v.',
              meaning: '鸦雀无声',
              nuance: '书面语',
              examples: [{ source: '教室が静まり返った。', translation: '教室里鸦雀无声。' }],
              language: '日语',
            }),
          },
        }],
      }),
    };
  };

  const cache = new Map();
  const store = {
    getCachedTranslation: (key) => cache.get(key) || null,
    setCachedTranslation: (key, result) => cache.set(key, result),
  };

  try {
    const result = await deepseek.translate({
      config: baseConfig,
      text: '静まり返る',
      context: '町はしんと静まり返っていた。',
      store,
    });
    assert.equal(result.word, '静まり返る');
    assert.equal(result.sourceLang, '日语');
    assert.equal(result.cached, false);
    assert.equal(captured.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(captured.options.headers.Authorization, 'Bearer sk-test');
    assert.equal(captured.body.model, 'deepseek-chat');
    assert.deepEqual(captured.body.response_format, { type: 'json_object' });
    assert.match(captured.body.messages[0].content, /JSON/);
    assert.match(captured.body.messages[1].content, /町はしんと静まり返っていた/);
    assert.equal(cache.size, 1);

    const second = await deepseek.translate({
      config: baseConfig,
      text: '静まり返る',
      context: '町はしんと静まり返っていた。',
      store,
    });
    assert.equal(second.cached, true);
  } finally {
    global.fetch = originalFetch;
  }
});

test('translate reports missing API key with a specific code', async () => {
  await assert.rejects(
    () => deepseek.translate({ config: { ...baseConfig, apiKey: '' }, text: 'hello' }),
    (error) => error.code === 'NO_KEY',
  );
});

test('translate rejects overlong selections', async () => {
  await assert.rejects(
    () => deepseek.translate({ config: baseConfig, text: 'a'.repeat(301) }),
    /太长/,
  );
});

test('chat request falls back without response_format when provider returns 400', async () => {
  const originalFetch = global.fetch;
  const bodies = [];
  let call = 0;
  global.fetch = async (url, options) => {
    call += 1;
    bodies.push(JSON.parse(options.body));
    if (call === 1) {
      return { ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'response_format unsupported' } }) };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{ message: { content: '{"word":"hi","meaning":"你好"}' } }],
      }),
    };
  };
  try {
    const result = await deepseek.translate({
      config: { ...baseConfig, sourceLang: 'English', apiKey: 'sk-test' },
      text: 'hi',
    });
    assert.equal(result.meaning, '你好');
    assert.equal(bodies.length, 2);
    assert.ok(bodies[0].response_format);
    assert.equal(bodies[1].response_format, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test('API error messages are mapped to useful codes', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => ({
    ok: false,
    status: 401,
    text: async () => JSON.stringify({ error: { message: 'Authentication Fails' } }),
  });
  try {
    await assert.rejects(
      () => deepseek.translate({ config: baseConfig, text: 'hello' }),
      (error) => error.code === 'INVALID_KEY' && /Authentication/.test(error.message),
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('testConnection calls the models endpoint', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/models');
    assert.equal(options.headers.Authorization, 'Bearer sk-test');
    return {
      ok: true,
      status: 200,
      json: async () => ({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] }),
    };
  };
  try {
    const result = await deepseek.testConnection({ config: baseConfig });
    assert.equal(result.ok, true);
    assert.deepEqual(result.models, ['deepseek-chat', 'deepseek-reasoner']);
  } finally {
    global.fetch = originalFetch;
  }
});

test('chatEndpoint normalises base URLs', () => {
  assert.equal(deepseek.chatEndpoint('https://api.deepseek.com/'), 'https://api.deepseek.com/chat/completions');
  assert.equal(deepseek.chatEndpoint('api.deepseek.com/v1'), 'https://api.deepseek.com/v1/chat/completions');
  assert.equal(deepseek.chatEndpoint('https://example.com/v1/chat/completions'), 'https://example.com/v1/chat/completions');
});
