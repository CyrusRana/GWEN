const test = require('node:test');
const assert = require('node:assert/strict');
const { synthesizeGeminiSpeech, buildSpeechRequest, ENDPOINT, MODEL, VOICE, MAX_TEXT_CHARS } = require('./gemini-tts.cjs');

test('Gemini voice adapter requests a bounded feminine assistant WAV without exposing its key in the body', async () => {
  let call;
  const key = 'test-gemini-secret';
  const audioBytes = Buffer.from('RIFFfake-wav-audio');
  const result = await synthesizeGeminiSpeech({
    text: 'Hi Cyrus, I am ready.', apiKey: key,
    fetchImpl: async (url, init) => {
      call = { url, init, body: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ output_audio: { data: audioBytes.toString('base64'), mime_type: 'audio/wav' } }) };
    }
  });
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.init.headers['x-goog-api-key'], key);
  assert.equal(JSON.stringify(call.body).includes(key), false);
  assert.equal(call.body.model, MODEL);
  assert.equal(call.body.input[0].content[0].text, 'Hi Cyrus, I am ready.');
  assert.match(call.body.input[0].content[0].annotations[0].style, /feminine assistant voice/i);
  assert.deepEqual(call.body.generation_config.speech_config, [{ voice: VOICE }]);
  assert.equal(result.model, MODEL);
  assert.equal(result.voice, VOICE);
  assert.equal(Buffer.from(result.audio, 'base64').toString(), audioBytes.toString());
});

test('Gemini voice adapter rejects missing keys, empty or oversized text, malformed audio, and oversized output', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, status: 200, json: async () => ({ output_audio: { data: Buffer.from('wav').toString('base64'), mime_type: 'audio/wav' } }) }; };
  await assert.rejects(synthesizeGeminiSpeech({ text: 'Hello', apiKey: '', fetchImpl }), /GEMINI_API_KEY/);
  await assert.rejects(synthesizeGeminiSpeech({ text: '  ', apiKey: 'key', fetchImpl }), /between 1 and/);
  await assert.rejects(synthesizeGeminiSpeech({ text: 'x'.repeat(MAX_TEXT_CHARS + 1), apiKey: 'key', fetchImpl }), /between 1 and/);
  assert.equal(calls, 0);
  await assert.rejects(synthesizeGeminiSpeech({ text: 'Hello', apiKey: 'key', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ output_audio: { data: 'not base64!', mime_type: 'audio/wav' } }) }) }), /valid audio/);
  await assert.rejects(synthesizeGeminiSpeech({ text: 'Hello', apiKey: 'key', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ output_audio: { data: Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64'), mime_type: 'audio/wav' } }) }) }), /size limit/);
});

test('Gemini voice adapter forwards cancellation and rejects unexpected audio formats', async () => {
  const controller = new AbortController();
  let receivedSignal;
  await assert.rejects(synthesizeGeminiSpeech({
    text: 'Hello', apiKey: 'key', signal: controller.signal,
    fetchImpl: async (_url, init) => {
      receivedSignal = init.signal;
      return { ok: true, status: 200, json: async () => ({ output_audio: { data: Buffer.from('audio').toString('base64'), mime_type: 'audio/l16' } }) };
    }
  }), /unsupported audio format/);
  assert.equal(receivedSignal, controller.signal);
});
