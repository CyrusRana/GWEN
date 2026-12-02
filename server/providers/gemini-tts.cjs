const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const MODEL = 'gemini-3.8-flash-tts';
const VOICE = 'Kore';
const MAX_TEXT_CHARS = 3000;
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

function buildSpeechRequest(text) {
  const transcript = String(text || '').trim();
  if (!transcript || transcript.length > MAX_TEXT_CHARS) throw new Error(`Speech text must be between 1 and ${MAX_TEXT_CHARS} characters.`);
  return {
    model: MODEL,
    input: [{
      type: 'user_input',
      content: [{
        type: 'text',
        text: transcript,
        annotations: [{ type: 'speech_metadata', style: 'Speak the exact words in a calm, confident, warm, natural feminine assistant voice. Clear conversational English, measured pace, no added words.' }]
      }]
    }],
    response_format: { type: 'audio', mime_type: 'audio/wav' },
    generation_config: { speech_config: [{ voice: VOICE }] }
  };
}

async function synthesizeGeminiSpeech({ text, apiKey, fetchImpl = fetch, signal }) {
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured for speech.');
  const response = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(buildSpeechRequest(text)),
    signal
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(data?.error?.message || `Gemini voice request failed (${response.status}).`).slice(0, 350));
  const encoded = data?.output_audio?.data;
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error('Gemini did not return a valid audio response.');
  const audio = Buffer.from(encoded, 'base64');
  if (!audio.length || audio.length > MAX_AUDIO_BYTES) throw new Error('Gemini returned audio outside the allowed size limit.');
  const mimeType = String(data?.output_audio?.mime_type || 'audio/wav');
  if (mimeType !== 'audio/wav') throw new Error('Gemini returned an unsupported audio format.');
  return { audio: audio.toString('base64'), mimeType, model: MODEL, voice: VOICE };
}

module.exports = { synthesizeGeminiSpeech, buildSpeechRequest, ENDPOINT, MODEL, VOICE, MAX_TEXT_CHARS, MAX_AUDIO_BYTES };
