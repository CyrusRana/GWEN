const test = require('node:test');
const assert = require('node:assert/strict');
const { checkLlmConnection, modelMetadataUrl } = require('./llm-health.cjs');

test('builds an encoded model metadata URL below the selected compatibility endpoint', () => {
  assert.equal(modelMetadataUrl('https://generativelanguage.googleapis.com/v1beta/openai/', 'gemini-3.8-flash'), 'https://generativelanguage.googleapis.com/v1beta/openai/models/gemini-3.8-flash');
  assert.equal(modelMetadataUrl('http://127.0.0.1:1234/v1', 'model/name'), 'http://127.0.0.1:1234/v1/models/model%2Fname');
  assert.throws(() => modelMetadataUrl('http://provider.example/v1', 'model'), /HTTP is allowed only/);
});

test('checks model availability with server credential and sends no prompt body', async () => {
  let request;
  const result = await checkLlmConnection({
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-3.8-flash',
    apiKey: 'server-secret',
    fetchImpl: async (url, init) => { request = { url: String(url), init }; return { ok: true, status: 200, json: async () => ({ id: 'gemini-3.8-flash' }) }; }
  });
  assert.equal(result.state, 'connected');
  assert.match(result.message, /No prompt or file content was sent/);
  assert.equal(request.url, 'https://generativelanguage.googleapis.com/v1beta/openai/models/gemini-3.8-flash');
  assert.equal(request.init.method, 'GET');
  assert.equal(request.init.body, undefined);
  assert.equal(request.init.headers.Authorization, 'Bearer server-secret');
});

test('maps provider auth, model, quota and service errors without returning provider response bodies', async () => {
  for (const [status, expected] of [[401, 'rejected'], [404, 'unavailable'], [429, 'rate_limited'], [503, 'provider_error']]) {
    const result = await checkLlmConnection({ endpoint: 'https://provider.example/v1', model: 'model-x', apiKey: 'key', fetchImpl: async () => ({ ok: false, status, json: async () => ({ error: 'sensitive response text' }) }) });
    assert.equal(result.state, expected);
    assert.equal(JSON.stringify(result).includes('sensitive response text'), false);
  }
});

test('does not report a connection without matching returned model metadata', async () => {
  const missing = await checkLlmConnection({ endpoint: 'https://provider.example/v1', model: 'model-x', apiKey: 'key', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }) });
  assert.equal(missing.state, 'invalid_response');
  const mismatch = await checkLlmConnection({ endpoint: 'https://provider.example/v1', model: 'model-x', apiKey: 'key', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ id: 'model-y' }) }) });
  assert.equal(mismatch.state, 'model_mismatch');
});

test('reports missing credentials, timeout and network failures safely', async () => {
  assert.equal((await checkLlmConnection({ endpoint: 'https://provider.example/v1', model: 'm' })).state, 'missing_key');
  const timeout = await checkLlmConnection({ endpoint: 'https://provider.example/v1', model: 'm', apiKey: 'key', timeoutMs: 1, fetchImpl: (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })) });
  assert.equal(timeout.state, 'timeout');
  const network = await checkLlmConnection({ endpoint: 'https://provider.example/v1', model: 'm', apiKey: 'key', fetchImpl: async () => { throw new Error('network unavailable'); } });
  assert.equal(network.state, 'network_error');
});
