const API_BASE = 'https://api.tavily.com';

class TavilyProvider {
  constructor({ apiKey, fetchImpl = fetch } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.fetch = fetchImpl;
  }

  get configured() { return Boolean(this.apiKey); }

  async search(input) {
    if (!this.configured) throw new Error('Web research is not configured. Add TAVILY_API_KEY to the GWEN server environment and restart GWEN.');
    const query = validateSearch(input);
    const data = await this.request('/search', {
      query,
      search_depth: 'basic',
      topic: 'general',
      max_results: 5,
      include_answer: false,
      include_raw_content: false,
      include_usage: false,
      safe_search: true
    });
    const results = (Array.isArray(data.results) ? data.results : []).slice(0, 5).map(result => ({
      title: cleanText(result.title, 200) || 'Untitled source',
      url: publicHttpsUrl(result.url),
      snippet: cleanText(result.content, 1800),
      publishedDate: cleanText(result.published_date, 80) || null,
      score: Number.isFinite(Number(result.score)) ? Number(result.score) : null
    })).filter(result => result.url);
    return { provider: 'Tavily', source: 'live search results', query, results };
  }

  async extract(input) {
    if (!this.configured) throw new Error('Web page reading is not configured. Add TAVILY_API_KEY to the GWEN server environment and restart GWEN.');
    const { urls, query } = validateExtract(input);
    const data = await this.request('/extract', {
      urls,
      query,
      extract_depth: 'basic',
      chunks_per_source: 3,
      format: 'text',
      include_images: false,
      include_favicon: false,
      include_published_date: false,
      include_usage: false
    });
    const results = (Array.isArray(data.results) ? data.results : []).slice(0, 3).map(result => ({
      url: publicHttpsUrl(result.url),
      content: cleanText(result.raw_content, 7000)
    })).filter(result => result.url && result.content);
    const failed = (Array.isArray(data.failed_results) ? data.failed_results : []).slice(0, 3).map(item => ({
      url: publicHttpsUrl(item.url),
      error: cleanText(item.error, 300) || 'The provider could not read this page.'
    })).filter(item => item.url);
    return { provider: 'Tavily', source: 'live page extraction', results, failed };
  }

  async request(path, body) {
    const response = await this.fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = typeof data?.detail?.error === 'string' ? data.detail.error : '';
      if (response.status === 401) throw new Error('Tavily rejected its API key. Check TAVILY_API_KEY in the GWEN server environment.');
      if (response.status === 429 || response.status === 432) throw new Error('Tavily search limit reached. Check your Tavily plan and usage, then try again.');
      throw new Error(`Tavily ${path.slice(1)} failed (${response.status})${detail ? `: ${detail.slice(0, 220)}` : '.'}`);
    }
    return data;
  }
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLength);
}

function validateSearch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Enter a web search query.');
  const query = cleanText(input.query, 500);
  if (!query) throw new Error('Enter a web search query.');
  return query;
}

function publicHttpsUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.') || /(^|\.)(localhost|local|internal)$/i.test(url.hostname)) return null;
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(url.hostname) || url.hostname.startsWith('[')) return null;
    url.hash = '';
    return url.toString();
  } catch { return null; }
}

function validateExtract(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Select web pages to read.');
  const rawUrls = Array.isArray(input.urls) ? input.urls : [input.url];
  const urls = [...new Set(rawUrls.map(publicHttpsUrl).filter(Boolean))].slice(0, 3);
  if (!urls.length) throw new Error('Use one to three public HTTPS web pages. Local addresses and non-HTTPS URLs cannot be read.');
  const query = cleanText(input.query, 500);
  return { urls, ...(query ? { query } : {}) };
}

module.exports = { TavilyProvider, validateSearch, validateExtract, publicHttpsUrl };
