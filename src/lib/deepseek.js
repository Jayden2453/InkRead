'use strict';

const crypto = require('crypto');

const LANGUAGES = {
  auto: '自动检测',
  English: '英语',
  Japanese: '日语',
  Chinese: '中文',
  Korean: '韩语',
  French: '法语',
  German: '德语',
  Spanish: '西班牙语',
  Russian: '俄语',
};

const SYSTEM_PROMPT = `你是「InkRead」的词典级翻译引擎，精通英语、日语和中文。
用户会给出一个单词、短语或句子，以及它所处的上下文。请结合上下文给出准确、简洁、适合阅读者理解的中文解释。
只输出一个 JSON 对象，不要输出 Markdown、代码围栏或任何多余文字。JSON 字段如下：
{
  "word": "原词，保持用户选中的原样",
  "reading": "英语填 IPA 音标并放在斜杠中，如 /ˈwɜːrd/；日语填平假名读音；其他语言可留空",
  "partOfSpeech": "词性或短语类型的中文简称，如 n.、v.、adj.、副词、惯用语、句子",
  "meaning": "结合上下文的中文释义。单词给出 1–3 个核心义项，用分号分隔；短语或句子给出自然翻译",
  "nuance": "可选：语感、搭配、敬语/口语色彩或使用场景，40 字以内；没有就填空字符串",
  "examples": [
    { "source": "原语言例句", "translation": "例句的中文翻译" }
  ],
  "language": "所选文本的语言，用中文名称"
}
要求：
1. examples 最多 2 条，单词的例句要短小实用；如果所选内容本身是句子，examples 可以为空数组。
2. 不要编造读音；不确定时 reading 留空。
3. 释义要准确，优先采用上下文中的含义，避免罗列无关义项。
4. 输出必须是合法 JSON。`;

function normalizeBaseUrl(baseUrl) {
  let base = String(baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  return base;
}

function chatEndpoint(baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

function modelsEndpoint(baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  return `${base}/models`;
}

function detectLanguage(text) {
  const value = String(text || '');
  if (/[\u3040-\u30ff]/.test(value)) return 'Japanese';
  if (/[\uac00-\ud7af]/.test(value)) return 'Korean';
  if (/[\u0400-\u04ff]/.test(value)) return 'Russian';
  if (/[\u4e00-\u9fff]/.test(value)) return 'Chinese';
  if (/[A-Za-z]/.test(value)) return 'English';
  return 'English';
}

function canonicalLanguage(value) {
  if (!value) return 'auto';
  if (value === 'auto' || value === '自定义') return value === '自定义' ? 'custom' : 'auto';
  if (LANGUAGES[value]) return value;
  const zhMap = {
    自动检测: 'auto',
    英语: 'English',
    英文: 'English',
    日语: 'Japanese',
    日文: 'Japanese',
    中文: 'Chinese',
    汉语: 'Chinese',
    韩语: 'Korean',
    韩文: 'Korean',
    法语: 'French',
    德语: 'German',
    西班牙语: 'Spanish',
    俄语: 'Russian',
  };
  return zhMap[value] || value;
}

function effectiveSource(config, text) {
  const configured = canonicalLanguage(config.sourceLang);
  if (configured === 'auto') {
    const detected = detectLanguage(text);
    return { code: detected, label: LANGUAGES[detected] || detected };
  }
  if (configured === 'custom') {
    const custom = String(config.customSourceLang || '').trim();
    return { code: custom || 'Unknown', label: custom || '自定义语言' };
  }
  return { code: configured, label: LANGUAGES[configured] || configured };
}

function cacheKey({ model, sourceLang, targetLang, text, context }) {
  return crypto
    .createHash('sha1')
    .update([model, sourceLang, targetLang, text, context || ''].join('\u0000'))
    .digest('hex');
}

function buildUserPrompt({ text, context, source, targetLang, sendContext }) {
  const contextPart = sendContext && context
    ? `上下文（仅供理解，不要翻译上下文本身）：\n<<<\n${String(context).slice(0, 600)}\n>>>\n\n`
    : '';
  return `${contextPart}源语言：${source.label}\n目标语言：${targetLang || '简体中文'}\n选中文本：\n<<<\n${text}\n>>>\n\n请翻译并解释选中文本，按指定 JSON 格式输出。`;
}

function extractJson(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let text = raw.trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) return null;
  const candidate = text.slice(first, last + 1);
  try {
    return JSON.parse(candidate);
  } catch {
    try {
      return JSON.parse(candidate.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}

function asText(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join('；');
  if (typeof value === 'object') {
    return Object.values(value).map(asText).filter(Boolean).join('；');
  }
  return String(value).trim();
}

function normalizeExamples(value) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 2)
    .map((item) => {
      if (typeof item === 'string') return { source: item.trim(), translation: '' };
      if (!item || typeof item !== 'object') return null;
      return {
        source: asText(item.source || item.original || item.text || item.example || item.en || item.jp),
        translation: asText(item.translation || item.chinese || item.zh || item.translate || item.cn),
      };
    })
    .filter((item) => item && (item.source || item.translation));
}

function normalizeResult(data, { text, source }) {
  const word = asText(data.word || data.term || data.text) || text;
  const meaning = asText(data.meaning || data.definition || data.translation || data.explanation) || '（未返回释义，请重试）';
  return {
    word: word.slice(0, 200),
    reading: asText(data.reading || data.pronunciation || data.phonetic || data.kana).slice(0, 200),
    partOfSpeech: asText(data.partOfSpeech || data.pos || data.type).slice(0, 80),
    meaning: meaning.slice(0, 1200),
    nuance: asText(data.nuance || data.note || data.usage).slice(0, 400),
    examples: normalizeExamples(data.examples),
    language: asText(data.language || data.detectedLanguage) || source.label,
    sourceLang: source.label,
  };
}

function apiError(status, body) {
  const detail = (() => {
    try {
      const parsed = typeof body === 'string' ? JSON.parse(body) : body;
      return parsed?.error?.message || parsed?.message || '';
    } catch {
      return typeof body === 'string' ? body.slice(0, 300) : '';
    }
  })();
  const error = new Error(detail || `DeepSeek 请求失败（HTTP ${status}）`);
  error.status = status;
  error.code = status === 401 ? 'INVALID_KEY'
    : status === 402 ? 'NO_BALANCE'
      : status === 429 ? 'RATE_LIMIT'
        : status >= 500 ? 'SERVER_ERROR' : 'HTTP_ERROR';
  error.detail = detail;
  return error;
}

async function fetchWithTimeout(url, options, timeoutMs = 60000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      const timeout = new Error('请求超时，请检查网络或稍后重试');
      timeout.code = 'TIMEOUT';
      throw timeout;
    }
    const network = new Error('无法连接 DeepSeek，请检查网络、Base URL 或代理设置');
    network.code = 'NETWORK';
    network.cause = error;
    throw network;
  } finally {
    clearTimeout(timer);
  }
}

async function chatCompletion({ config, messages, maxTokens = 900, jsonMode = true }) {
  const attempts = 2;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const payload = {
      model: config.model || 'deepseek-chat',
      messages,
      temperature: 0.2,
      max_tokens: maxTokens,
      stream: false,
    };
    if (jsonMode) payload.response_format = { type: 'json_object' };
    let response;
    try {
      response = await fetchWithTimeout(
        chatEndpoint(config.baseUrl),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.apiKey}`,
          },
          body: JSON.stringify(payload),
        },
        60000,
      );
    } catch (error) {
      lastError = error;
      if (attempt === 0 && error.code === 'NETWORK') {
        await new Promise((resolve) => setTimeout(resolve, 600));
        continue;
      }
      throw error;
    }

    const bodyText = await response.text();
    if (!response.ok) {
      if (response.status === 400 && jsonMode) {
        // 部分兼容接口不支持 response_format，退回普通文本模式再试一次
        jsonMode = false;
        continue;
      }
      lastError = apiError(response.status, bodyText);
      if (attempt === 0 && (response.status === 429 || response.status >= 500)) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        continue;
      }
      throw lastError;
    }

    let payloadJson;
    try {
      payloadJson = JSON.parse(bodyText);
    } catch {
      throw new Error('DeepSeek 返回了无法解析的响应');
    }
    const content = payloadJson?.choices?.[0]?.message?.content || '';
    if (!content) throw new Error('DeepSeek 返回了空结果，请稍后重试');
    return content;
  }
  throw lastError || new Error('翻译失败，请稍后重试');
}

async function translate({ config, text, context, store }) {
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  if (!cleanText) throw new Error('请先选择要翻译的文字');
  if (cleanText.length > 300) throw new Error('选中的文字太长，请只选择一个单词、短语或短句');
  if (!config.apiKey) {
    const error = new Error('请先在设置中填写 DeepSeek API Key');
    error.code = 'NO_KEY';
    throw error;
  }

  const source = effectiveSource(config, cleanText);
  const targetLang = String(config.targetLang || '简体中文').trim() || '简体中文';
  const key = cacheKey({
    model: config.model,
    sourceLang: `${source.code}:${targetLang}`,
    targetLang,
    text: cleanText,
    context: config.sendContext !== false ? String(context || '').slice(0, 600) : '',
  });
  if (store) {
    const cached = store.getCachedTranslation(key);
    if (cached) return { ...cached, cached: true };
  }

  const content = await chatCompletion({
    config,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: buildUserPrompt({
          text: cleanText,
          context,
          source,
          targetLang,
          sendContext: config.sendContext !== false,
        }),
      },
    ],
  });

  const parsed = extractJson(content);
  let result;
  if (parsed && (parsed.meaning || parsed.translation || parsed.definition)) {
    result = normalizeResult(parsed, { text: cleanText, source });
  } else {
    result = normalizeResult({ meaning: content }, { text: cleanText, source });
    result.rawFallback = true;
  }
  result.sourceLang = source.label;
  result.cached = false;
  if (store) store.setCachedTranslation(key, result);
  return result;
}

async function testConnection({ config, apiKeyOverride }) {
  const apiKey = String(apiKeyOverride || config.apiKey || '').trim();
  if (!apiKey) {
    const error = new Error('请先填写 API Key');
    error.code = 'NO_KEY';
    throw error;
  }
  const headers = { Authorization: `Bearer ${apiKey}` };
  const response = await fetchWithTimeout(modelsEndpoint(config.baseUrl), { method: 'GET', headers }, 20000);
  if (response.ok) {
    let models = [];
    try {
      const data = await response.json();
      models = (data.data || []).map((item) => item.id).filter(Boolean);
    } catch { /* ignore */ }
    return { ok: true, models };
  }
  const bodyText = await response.text();
  if (response.status === 404) {
    // 有些兼容服务没有 /models，用一个极小的对话请求代替
    const content = await chatCompletion({
      config: { ...config, apiKey },
      messages: [{ role: 'user', content: '只回复 OK' }],
      maxTokens: 2,
      jsonMode: false,
    });
    return { ok: true, models: [], note: content.trim().slice(0, 20) };
  }
  throw apiError(response.status, bodyText);
}

module.exports = {
  LANGUAGES,
  SYSTEM_PROMPT,
  translate,
  testConnection,
  detectLanguage,
  canonicalLanguage,
  effectiveSource,
  extractJson,
  normalizeResult,
  chatEndpoint,
  modelsEndpoint,
};
