const DEFAULT_TIMEOUT_MS = 12_000;

function modelMetadataUrl(endpoint, model) {
  const base = new URL(`${String(endpoint).replace(/\/+$/, '')}/models/${encodeURIComponent(String(model))}`);
  if (!['https:', 'http:'].includes(base.protocol)) throw new Error('The configured provider endpoint must use HTTPS.');
  if (base.protocol === 'http:' && !['127.0.0.1', 'localhost', '::1'].includes(base.hostname)) {
    throw new Error('HTTP is allowed only for a provider running on this computer.');
  }
  return base.toString();
}

async function checkLlmConnection({ endpoint, model, apiKey, fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  if (!String(apiKey || '').trim()) return { state: 'missing_key', message: 'No AI provider key is configured on the GWEN server.' };
  if (!String(model || '').trim()) return { state: 'missing_model', message: 'Choose a model in GWEN Settings first.' };

  let target;
  try { target = modelMetadataUrl(endpoint, model); }
  catch (error) { return { state: 'invalid_endpoint', message: error.message }; }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('AI provider check timed out')), timeoutMs);
  try {
    const response = await fetchImpl(target, {
      method: 'GET',
      headers: { Authorization: `Bearer ${String(apiKey).trim()}`, Accept: 'application/json' },
      signal: controller.signal
    });
    if (response.ok) {
      const metadata = await response.json().catch(() => null);
      const requested = String(model).trim();
      const returned = [metadata?.id, metadata?.name].filter(value => typeof value === 'string').map(value => value.replace(/^models\//, ''));
      if (!returned.length) return { state: 'invalid_response', message: 'The endpoint answered but did not return model metadata. GWEN cannot verify model access.' };
      if (!returned.includes(requested)) return { state: 'model_mismatch', message: 'The endpoint returned different model metadata. Check the endpoint and model name.' };
      return { state: 'connected', message: `The provider confirmed access to ${requested}. No prompt or file content was sent.` };
    }
    if (response.status === 401 || response.status === 403) return { state: 'rejected', message: 'The provider rejected the server-side API key. Check the key and its access.' };
    if (response.status === 404) return { state: 'unavailable', message: 'The configured endpoint or model was not found. Check the endpoint and model name.' };
    if (response.status === 429) return { state: 'rate_limited', message: 'The provider rate-limited this check. Try again later.' };
    if (response.status >= 500) return { state: 'provider_error', message: 'The provider returned a server error. Try again later.' };
    return { state: 'request_error', message: `The provider check was rejected (HTTP ${response.status}).` };
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError') return { state: 'timeout', message: 'The provider did not answer within 12 seconds.' };
    return { state: 'network_error', message: 'GWEN could not reach the configured provider endpoint.' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { checkLlmConnection, modelMetadataUrl, DEFAULT_TIMEOUT_MS };
