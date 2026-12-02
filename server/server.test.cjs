const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { createGwenServer, hostAllowed } = require('./index.cjs');

async function start(t, { env = {}, fetchImpl, providers } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gwen-web-agent-test-'));
  const app = createGwenServer({ dataDir, env, fetchImpl, providers });
  app.server.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { app.server.once('listening', resolve); app.server.once('error', reject); });
  const address = app.server.address();
  const base = `http://127.0.0.1:${address.port}`;
  const origin = 'http://127.0.0.1:5173';
  const call = (route, { method = 'GET', body, cookie, headers = {}, originOverride = origin } = {}) => fetch(`${base}${route}`, {
    method,
    headers: { ...(originOverride ? { Origin: originOverride } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  t.after(async () => {
    await app.close();
    const tempRoot = path.resolve(os.tmpdir());
    const target = path.resolve(dataDir);
    assert.ok(target.startsWith(`${tempRoot}${path.sep}`), 'test cleanup target stays inside the generated temp directory');
    fs.rmSync(target, { recursive: true, force: true });
  });
  return { app, dataDir, call };
}

async function createOwner(call) {
  const response = await call('/api/auth/setup', { method: 'POST', body: { password: 'test-owner-password-123' } });
  assert.equal(response.status, 201);
  return response.headers.get('set-cookie').split(';')[0];
}

test('web server is loopback-only and refuses browser writes from an unapproved origin', async t => {
  const { call } = await start(t);
  const origin = await call('/api/auth/setup', { method: 'POST', body: { password: 'strong-enough-password' }, originOverride: 'https://attacker.example' });
  assert.equal(origin.status, 403);
  assert.equal(hostAllowed({ headers: { host: 'attacker.example' } }), false);
  assert.equal(hostAllowed({ headers: { host: '127.0.0.1:4173' } }), true);
  const status = await call('/api/health');
  assert.equal(status.status, 200);
  assert.equal((await status.json()).service, 'GWEN web agent');
});

test('password setup stores only a salted scrypt verifier and prevents a second setup', async t => {
  const { dataDir, call } = await start(t);
  const cookie = await createOwner(call);
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'owner-password.json'), 'utf8'));
  assert.equal(saved.algorithm, 'scrypt');
  assert.notEqual(saved.hash, 'test-owner-password-123');
  assert.equal(JSON.stringify(saved).includes('test-owner-password-123'), false);
  const second = await call('/api/auth/setup', { method: 'POST', body: { password: 'another-password-1234' }, cookie });
  assert.equal(second.status, 409);
  assert.equal((await (await call('/api/auth/session', { cookie })).json()).ownerAuthenticated, true);
});

test('approved memories are encrypted on disk, survive a new password session and reject credentials', async t => {
  const { dataDir, call } = await start(t);
  const password = 'test-owner-password-123';
  let cookie = await createOwner(call);
  const saved = await call('/api/memory', { method: 'POST', cookie, body: { title: 'Trip preference', content: 'I prefer quiet mountain hikes with a modest budget.' } });
  assert.equal(saved.status, 201);
  const item = (await saved.json()).item;
  const encryptedFile = fs.readFileSync(path.join(dataDir, 'approved-memory.bin'));
  assert.equal(encryptedFile.includes(Buffer.from('quiet mountain hikes')), false);
  const blockedSecret = await call('/api/memory', { method: 'POST', cookie, body: { title: 'Key', content: 'API key: AIza123456789012345678901234567890' } });
  assert.equal(blockedSecret.status, 400);
  await call('/api/auth/logout', { method: 'POST', cookie, body: {} });
  const login = await call('/api/auth/login', { method: 'POST', body: { password } });
  assert.equal(login.status, 200);
  cookie = login.headers.get('set-cookie').split(';')[0];
  const restored = await call('/api/memory', { cookie });
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).items[0].id, item.id);
  assert.equal((await call(`/api/memory/${item.id}`, { method: 'DELETE', cookie })).status, 200);
  assert.deepEqual((await (await call('/api/memory', { cookie })).json()).items, []);
});

test('recent activity shows safe event labels and omits memory titles and contents', async t => {
  const { call } = await start(t);
  const cookie = await createOwner(call);
  await call('/api/memory', { method: 'POST', cookie, body: { title: 'Private travel detail', content: 'My private itinerary starts in Udaipur.' } });
  const response = await call('/api/activity', { cookie });
  assert.equal(response.status, 200);
  const items = (await response.json()).items;
  assert.equal(items[0].label, 'Added an approved personal memory');
  assert.equal(JSON.stringify(items).includes('Private travel detail'), false);
  assert.equal(JSON.stringify(items).includes('Udaipur'), false);
});

test('browser cannot submit an LLM key; chat uses only server environment secrets and requires consent', async t => {
  const providerRequests = [];
  const { call } = await start(t, {
    env: { GWEN_LLM_API_KEY: 'server-secret-test', GWEN_LLM_MODEL: 'model-test' },
    fetchImpl: async (url, init) => {
      providerRequests.push({ url: String(url), init });
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'I can help plan this. What dates do you have in mind?', tool_calls: [] } }] }) };
    }
  });
  const cookie = await createOwner(call);
  const keyAttempt = await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://api.openai.com/v1', model: 'model-test', apiKey: 'browser-secret', dataSharingAccepted: true } });
  assert.equal(keyAttempt.status, 400);
  const settings = await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://api.openai.com/v1', model: 'model-test', dataSharingAccepted: false } });
  assert.equal(settings.status, 200);
  const denied = await call('/api/chat', { method: 'POST', cookie, body: { text: 'Plan a trek' } });
  assert.equal(denied.status, 428);
  const consent = await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://api.openai.com/v1', model: 'model-test', dataSharingAccepted: true } });
  assert.equal(consent.status, 200);
  const chat = await call('/api/chat', { method: 'POST', cookie, body: { text: 'Help plan a trek' } });
  assert.equal(chat.status, 200);
  assert.match((await chat.json()).text, /What dates/);
  assert.equal(providerRequests.length, 1);
  assert.equal(providerRequests[0].init.headers.Authorization, 'Bearer server-secret-test');
  const safeSettings = await call('/api/settings', { cookie });
  assert.equal((await safeSettings.text()).includes('server-secret-test'), false);
});

test('Gemini is the default backend and its server-only key powers real compatible chat requests', async t => {
  const calls = [];
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-secret-test' },
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'I can help with that. What dates should I plan around?' } }] }) };
    }
  });
  const cookie = await createOwner(call);
  const status = await (await call('/api/auth/session', { cookie })).json();
  const configResponse = await call('/api/settings', { cookie });
  const config = await configResponse.json();
  assert.equal(status.modelConfigured, true);
  assert.equal(config.endpoint, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(config.model, 'gemini-3.8-flash');
  assert.equal(config.hasApiKey, true);
  assert.equal(JSON.stringify(config).includes('gemini-secret-test'), false);
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: config.endpoint, model: config.model, dataSharingAccepted: true } });
  const chat = await call('/api/chat', { method: 'POST', cookie, body: { text: 'Help me plan a weekend trip.' } });
  assert.equal(chat.status, 200);
  assert.match((await chat.json()).text, /What dates/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer gemini-secret-test');
});

test('AI connection check verifies selected model metadata without sending prompt or file content', async t => {
  const providerRequests = [];
  const { call, dataDir } = await start(t, {
    env: { GEMINI_API_KEY: 'server-only-check-key' },
    fetchImpl: async (url, init) => { providerRequests.push({ url: String(url), init }); return { ok: true, status: 200, json: async () => ({ id: 'gemini-3.8-flash' }) }; }
  });
  const cookie = await createOwner(call);
  const response = await call('/api/integrations/llm-check', { method: 'POST', cookie, body: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { state: 'connected', message: 'The provider confirmed access to gemini-3.8-flash. No prompt or file content was sent.' });
  assert.equal(providerRequests.length, 1);
  assert.equal(providerRequests[0].url, 'https://generativelanguage.googleapis.com/v1beta/openai/models/gemini-3.8-flash');
  assert.equal(providerRequests[0].init.method, 'GET');
  assert.equal(providerRequests[0].init.body, undefined);
  assert.equal(providerRequests[0].init.headers.Authorization, 'Bearer server-only-check-key');
  assert.equal((await call('/api/integrations/llm-check', { method: 'POST', cookie, body: { model: 'gemini-3.8-flash' } })).status, 429);
  const audit = fs.readFileSync(path.join(dataDir, 'audit.jsonl'), 'utf8');
  assert.equal(audit.includes('server-only-check-key'), false);
});

test('AI connection check requires an API key and is disabled by STOP and EXAM MODE', async t => {
  const requests = [];
  const { call } = await start(t, { fetchImpl: async (...args) => { requests.push(args); return { ok: true, status: 200 }; } });
  const cookie = await createOwner(call);
  const missing = await call('/api/integrations/llm-check', { method: 'POST', cookie, body: { endpoint: 'https://provider.example/v1', model: 'model' } });
  assert.equal(missing.status, 503);
  assert.equal((await missing.json()).state, 'missing_key');
  assert.equal(requests.length, 0);
  await call('/api/stop', { method: 'POST', cookie, body: {} });
  const stopped = await call('/api/integrations/llm-check', { method: 'POST', cookie, body: { model: 'model' } });
  assert.equal(stopped.status, 423);
  await call('/api/resume', { method: 'POST', cookie, body: {} });
  await call('/api/exam', { method: 'POST', cookie, body: { enabled: true } });
  const exam = await call('/api/integrations/llm-check', { method: 'POST', cookie, body: { model: 'model' } });
  assert.equal(exam.status, 423);
  assert.equal(requests.length, 0);
});

test('Gemini speech requires separate consent, keeps its key server-side and returns bounded WAV audio', async t => {
  const providerCalls = [];
  const audio = Buffer.from('RIFF-fake-wav-audio');
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-tts-secret' },
    fetchImpl: async (url, init) => {
      providerCalls.push({ url: String(url), init, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ output_audio: { data: audio.toString('base64'), mime_type: 'audio/wav' } }) };
    }
  });
  assert.equal((await call('/api/speech', { method: 'POST', body: { text: 'Hello Cyrus.' } })).status, 401);
  const cookie = await createOwner(call);
  const denied = await call('/api/speech', { method: 'POST', cookie, body: { text: 'Hello Cyrus.' } });
  assert.equal(denied.status, 428);
  assert.equal(providerCalls.length, 0);
  const settings = await call('/api/settings', { cookie });
  const publicSettings = await settings.json();
  assert.equal(publicSettings.hasGeminiTtsKey, true);
  assert.equal(JSON.stringify(publicSettings).includes('gemini-tts-secret'), false);
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: publicSettings.endpoint, model: publicSettings.model, dataSharingAccepted: true, voiceDataAccepted: false } });
  assert.equal((await call('/api/speech', { method: 'POST', cookie, body: { text: 'Hello Cyrus.' } })).status, 428);
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: publicSettings.endpoint, model: publicSettings.model, dataSharingAccepted: true, voiceDataAccepted: true } });
  const response = await call('/api/speech', { method: 'POST', cookie, body: { text: 'Hello Cyrus.' } });
  assert.equal(response.status, 200);
  const spoken = await response.json();
  assert.equal(spoken.model, 'gemini-3.8-flash-tts');
  assert.equal(spoken.voice, 'Kore');
  assert.equal(Buffer.from(spoken.audio, 'base64').toString(), audio.toString());
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
  assert.equal(providerCalls[0].init.headers['x-goog-api-key'], 'gemini-tts-secret');
  assert.equal(JSON.stringify(providerCalls[0].body).includes('gemini-tts-secret'), false);
  assert.equal(providerCalls[0].body.model, 'gemini-3.8-flash-tts');
  assert.equal(providerCalls[0].body.input[0].content[0].text, 'Hello Cyrus.');
  const settingsAfter = await (await call('/api/settings', { cookie })).text();
  assert.equal(settingsAfter.includes('gemini-tts-secret'), false);
});

test('Gemini speech honors STOP, EXAM MODE, missing key and per-session rate limit', async t => {
  let calls = 0;
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-tts-secret' },
    fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ output_audio: { data: Buffer.from('RIFF-audio').toString('base64'), mime_type: 'audio/wav' } }) }; }
  });
  const cookie = await createOwner(call);
  const saved = await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', dataSharingAccepted: true, voiceDataAccepted: true } });
  assert.equal(saved.status, 200);
  for (let i = 0; i < 6; i++) assert.equal((await call('/api/speech', { method: 'POST', cookie, body: { text: `Reply ${i}` } })).status, 200);
  assert.equal((await call('/api/speech', { method: 'POST', cookie, body: { text: 'Reply seven' } })).status, 429);
  assert.equal(calls, 6);
  assert.equal((await call('/api/stop', { method: 'POST', cookie, body: {} })).status, 200);
  assert.equal((await call('/api/speech', { method: 'POST', cookie, body: { text: 'After STOP' } })).status, 423);
  await call('/api/resume', { method: 'POST', cookie, body: {} });
  assert.equal((await call('/api/exam', { method: 'POST', cookie, body: { enabled: true } })).status, 200);
  assert.equal((await call('/api/speech', { method: 'POST', cookie, body: { text: 'In Exam Mode' } })).status, 423);
  assert.equal(calls, 6);

  const { call: missingKey } = await start(t);
  const noKeyCookie = await createOwner(missingKey);
  await missingKey('/api/settings', { method: 'PUT', cookie: noKeyCookie, body: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', dataSharingAccepted: true, voiceDataAccepted: true } });
  assert.equal((await missingKey('/api/speech', { method: 'POST', cookie: noKeyCookie, body: { text: 'No key' } })).status, 503);
});

test('STOP aborts an in-flight Gemini speech request before it returns audio', async t => {
  let requestStarted;
  const started = new Promise(resolve => { requestStarted = resolve; });
  let providerSignal;
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-tts-secret' },
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      providerSignal = init.signal;
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('provider request aborted'), { name: 'AbortError' })), { once: true });
      requestStarted();
    })
  });
  const cookie = await createOwner(call);
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', dataSharingAccepted: true, voiceDataAccepted: true } });
  const pendingSpeech = call('/api/speech', { method: 'POST', cookie, body: { text: 'A reply that should be stopped.' } });
  await started;
  assert.equal(providerSignal.aborted, false);
  assert.equal((await call('/api/stop', { method: 'POST', cookie, body: {} })).status, 200);
  const result = await pendingSpeech;
  assert.equal(providerSignal.aborted, true);
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /stopped/i);
});

test('LLM can retrieve only Cyrus-approved memory after provider-data consent', async t => {
  const calls = [];
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-secret-test' },
    fetchImpl: async (_url, init) => {
      calls.push(JSON.parse(init.body));
      if (calls.length === 1) return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'memory-search-1', type: 'function', function: { name: 'search_approved_memory', arguments: JSON.stringify({ query: 'trip preferences' }) } }] } }] }) };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'I found your saved travel preference.' } }] }) };
    }
  });
  const cookie = await createOwner(call);
  await call('/api/memory', { method: 'POST', cookie, body: { title: 'Travel preference', content: 'Prefer quiet mountain trips.' } });
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', dataSharingAccepted: true } });
  const response = await call('/api/chat', { method: 'POST', cookie, body: { text: 'Plan around my saved travel preference.' } });
  assert.equal(response.status, 200);
  assert.match((await response.json()).text, /saved travel preference/i);
  assert.ok(calls[0].tools.some(tool => tool.function.name === 'search_approved_memory'));
  assert.match(calls[1].messages.find(message => message.role === 'tool').content, /quiet mountain trips/);
});

test('research source cards contain only Tavily-returned URLs and survive history reload', async t => {
  const modelCalls = [];
  const searchUrl = 'https://research.example/guide?edition=2026';
  const pageUrl = 'https://research.example/policies';
  const tavily = {
    configured: true,
    search: async () => ({ provider: 'Tavily', results: [
      { title: 'Research guide', url: searchUrl, publishedDate: '2026-11-10' },
      { title: 'Insecure result', url: 'http://insecure.example/page' }
    ] }),
    extract: async () => ({ provider: 'Tavily', results: [{ url: searchUrl, content: 'verified extraction payload' }, { url: pageUrl, content: 'policy extraction payload' }] })
  };
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-secret-test' },
    providers: { amadeus: { configured: false, baseUrl: 'https://test.api.amadeus.com' }, ticketmaster: { configured: false }, tavily, maps: { configured: false } },
    fetchImpl: async (_url, init) => {
      const request = JSON.parse(init.body);
      modelCalls.push(request);
      if (modelCalls.length === 1) return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'search-1', type: 'function', function: { name: 'search_web', arguments: JSON.stringify({ query: 'find travel guidance' }) } }] } }] }) };
      if (modelCalls.length === 2) return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'read-1', type: 'function', function: { name: 'read_web_pages', arguments: JSON.stringify({ urls: [searchUrl, pageUrl] }) } }] } }] }) };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'The sources describe the guidance. See https://fabricated.example/claim for more.' } }] }) };
    }
  });
  const cookie = await createOwner(call);
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.8-flash', dataSharingAccepted: true } });
  const response = await call('/api/chat', { method: 'POST', cookie, body: { text: 'Research current travel guidance and summarize it.' } });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.match(data.text, /fabricated\.example/);
  assert.equal(data.sources.length, 2);
  assert.equal(data.sources.some(source => source.url.startsWith('http://')), false);
  assert.equal(data.sources.some(source => source.url.includes('fabricated.example')), false);
  assert.equal(data.sources.find(source => source.url === searchUrl).evidence, 'Page text retrieved by Tavily');
  assert.equal(data.sources.find(source => source.url === pageUrl).title, 'research.example');
  const history = await (await call('/api/history', { cookie })).json();
  assert.equal(history.history.at(-1).sources.length, 2);
  assert.equal(history.history.at(-1).sources.some(source => source.url.includes('fabricated.example')), false);

  const followUp = await call('/api/chat', { method: 'POST', cookie, body: { text: 'What did you conclude?' } });
  assert.equal(followUp.status, 200);
  assert.equal(JSON.stringify(modelCalls[3].messages).includes('Page text retrieved by Tavily'), false, 'UI provenance metadata is not sent as an unsupported provider message field');
  assert.equal(JSON.stringify(modelCalls[3].messages).includes('fabricated.example'), true, 'the model may see its earlier conversational text, separately from verified source metadata');
});

test('file text is sent only once after exact per-file approval and never enters later LLM history', async t => {
  const calls = [];
  const fileText = 'PRIVATE_FILE_MARKER: itinerary for the owner only.';
  const fileQuestion = 'Summarize this selected note.';
  const fileName = 'private-note.txt';
  const bytes = Buffer.byteLength(fileText, 'utf8');
  const sha256 = crypto.createHash('sha256').update(fileText, 'utf8').digest('hex');
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-secret-test' },
    fetchImpl: async (url, init) => {
      const request = JSON.parse(init.body);
      calls.push({ url: String(url), request });
      const content = calls.length === 2 ? 'The note contains PRIVATE_FILE_MARKER.' : `Response ${calls.length}`;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content } }] }) };
    }
  });
  const cookie = await createOwner(call);
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai';
  const model = 'gemini-3.8-flash';
  assert.equal((await call('/api/settings', { method: 'PUT', cookie, body: { endpoint, model, dataSharingAccepted: true } })).status, 200);

  assert.equal((await call('/api/chat', { method: 'POST', cookie, body: { text: 'Keep this ordinary context.' } })).status, 200);
  const unapproved = await call('/api/chat', { method: 'POST', cookie, body: { text: fileQuestion, file: { name: fileName, text: fileText, sha256, byteLength: bytes } } });
  assert.equal(unapproved.status, 409);
  assert.equal(calls.length, 1, 'unapproved file text never reaches the configured provider');

  const review = await call('/api/file-sharing/requests', { method: 'POST', cookie, body: { name: fileName, prompt: fileQuestion, sha256, byteLength: bytes } });
  assert.equal(review.status, 201);
  const approval = await review.json();
  assert.equal(approval.endpoint, endpoint);
  assert.equal(approval.model, model);
  assert.equal(JSON.stringify(approval).includes(fileText), false, 'the metadata-only review request contains no file contents');
  const approved = await call('/api/chat', {
    method: 'POST', cookie,
    body: { text: fileQuestion, file: { name: fileName, text: fileText, sha256, byteLength: bytes }, fileApprovalId: approval.requestId, fileApprovalToken: approval.token }
  });
  assert.equal(approved.status, 200);
  assert.match((await approved.json()).text, /PRIVATE_FILE_MARKER/);
  assert.equal(calls.length, 2);
  const fileRequest = calls[1].request;
  assert.equal(fileRequest.model, model);
  assert.equal(Object.hasOwn(fileRequest, 'tools'), false, 'file analysis does not receive any tool definitions');
  assert.deepEqual(fileRequest.messages.map(message => message.role), ['system', 'user'], 'file analysis excludes prior conversation context');
  assert.match(fileRequest.messages[1].content, /Summarize this selected note/);
  assert.match(fileRequest.messages[1].content, /PRIVATE_FILE_MARKER/);

  const history = await (await call('/api/history', { cookie })).json();
  assert.equal(JSON.stringify(history).includes('PRIVATE_FILE_MARKER'), false);
  assert.equal(JSON.stringify(history).includes(fileQuestion), false, 'the file turn and its answer do not enter reusable history');
  const replay = await call('/api/chat', {
    method: 'POST', cookie,
    body: { text: fileQuestion, file: { name: fileName, text: fileText, sha256, byteLength: bytes }, fileApprovalId: approval.requestId, fileApprovalToken: approval.token }
  });
  assert.equal(replay.status, 409);
  assert.equal(calls.length, 2, 'the one-time approval cannot be replayed');

  assert.equal((await call('/api/chat', { method: 'POST', cookie, body: { text: 'Continue with a new question.' } })).status, 200);
  assert.equal(calls.length, 3);
  assert.equal(JSON.stringify(calls[2].request.messages).includes('PRIVATE_FILE_MARKER'), false, 'later provider requests do not inherit the approved file or its response');
  assert.equal(JSON.stringify(calls[2].request.messages).includes(fileQuestion), false);
});

test('per-file approval is bound to the exact file, question, and provider configuration', async t => {
  let calls = 0;
  const { call } = await start(t, {
    env: { GEMINI_API_KEY: 'gemini-secret-test' },
    fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Unexpected provider call.' } }] }) }; }
  });
  const cookie = await createOwner(call);
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/openai';
  const fileText = 'exact selected text';
  const sha256 = crypto.createHash('sha256').update(fileText, 'utf8').digest('hex');
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint, model: 'gemini-3.8-flash', dataSharingAccepted: true } });
  const requestApproval = async () => call('/api/file-sharing/requests', { method: 'POST', cookie, body: { name: 'note.txt', prompt: 'Summarize it.', sha256, byteLength: Buffer.byteLength(fileText) } });
  const postFile = (approval, overrides = {}) => call('/api/chat', { method: 'POST', cookie, body: { text: 'Summarize it.', file: { name: 'note.txt', text: fileText, sha256, byteLength: Buffer.byteLength(fileText) }, fileApprovalId: approval.requestId, fileApprovalToken: approval.token, ...overrides } });

  const questionApproval = await (await requestApproval()).json();
  assert.equal((await postFile(questionApproval, { text: 'Answer another question.' })).status, 409);
  const fileApproval = await (await requestApproval()).json();
  assert.equal((await postFile(fileApproval, { file: { name: 'other.txt', text: fileText, sha256, byteLength: Buffer.byteLength(fileText) } })).status, 409);
  const settingsApproval = await (await requestApproval()).json();
  await call('/api/settings', { method: 'PUT', cookie, body: { endpoint, model: 'different-model', dataSharingAccepted: true } });
  assert.equal((await postFile(settingsApproval)).status, 409);
  assert.equal(calls, 0, 'mismatched approvals never reach the provider');
});

test('STOP blocks further chat; EXAM MODE stops work and requires password sign-in to exit', async t => {
  const { call } = await start(t, { env: { GWEN_LLM_API_KEY: 'server-secret-test' } });
  const cookie = await createOwner(call);
  const stopped = await call('/api/stop', { method: 'POST', cookie, body: {} });
  assert.equal(stopped.status, 200);
  assert.equal((await call('/api/chat', { method: 'POST', cookie, body: { text: 'hello' } })).status, 423);
  await call('/api/resume', { method: 'POST', cookie, body: {} });
  await call('/api/exam', { method: 'POST', cookie, body: { enabled: true } });
  assert.equal((await call('/api/chat', { method: 'POST', cookie, body: { text: 'hello' } })).status, 423);
  const exit = await call('/api/exam', { method: 'POST', cookie, body: { enabled: false } });
  assert.equal((await exit.json()).reauthenticationRequired, true);
  assert.equal((await (await call('/api/auth/session', { cookie })).json()).ownerAuthenticated, false);
});

test('unauthenticated browser sessions cannot read settings or conversation history', async t => {
  const { call } = await start(t);
  assert.equal((await call('/api/settings')).status, 401);
  assert.equal((await call('/api/history')).status, 401);
});

test('production server serves the existing built web interface with a restrictive content policy', async t => {
  const { call } = await start(t);
  const response = await call('/');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(response.headers.get('content-security-policy'), /object-src 'none'/);
  assert.match(await response.text(), /GWEN|root/);
});

test('web booking capability endpoint reports connected search providers as non-transactional', async t => {
  const { call } = await start(t, {
    providers: {
      amadeus: { configured: true, baseUrl: 'https://test.api.amadeus.com', searchFlights: async () => ({ offers: [] }) },
      ticketmaster: { configured: false, searchEvents: async () => ({ events: [] }) }
    }
  });
  const cookie = await createOwner(call);
  const response = await call('/api/booking-capabilities', { cookie });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.providers[0].id, 'amadeus');
  assert.equal(data.providers[0].capabilities.flightOffersSearch, true);
  assert.equal(data.providers[0].capabilities.executeApproved, false);
});
