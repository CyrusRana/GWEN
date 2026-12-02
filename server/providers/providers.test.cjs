const test = require('node:test');
const assert = require('node:assert/strict');
const { AmadeusProvider, validateFlightSearch } = require('./amadeus.cjs');
const { TicketmasterProvider, validateEventSearch } = require('./ticketmaster.cjs');
const { TavilyProvider, validateExtract, validateSearch } = require('./tavily.cjs');
const { GoogleMapsProvider, validateRoute } = require('./google-maps.cjs');

test('Amadeus flight search obtains OAuth token and returns provider-tagged test offers', async () => {
  const calls = [];
  const provider = new AmadeusProvider({
    clientId: 'client-test', clientSecret: 'secret-test', baseUrl: 'https://test.api.amadeus.com',
    fetchImpl: async (url, init = {}) => {
      calls.push({ url: String(url), init });
      if (String(url).endsWith('/v1/security/oauth2/token')) return { ok: true, json: async () => ({ access_token: 'token-test', expires_in: 1800 }) };
      return { ok: true, json: async () => ({ data: [{ id: 'offer-1', price: { total: '455.00', currency: 'EUR' }, itineraries: [{ duration: 'PT3H', segments: [{ departure: { iataCode: 'DEL', at: '2026-12-01T09:00:00' }, arrival: { iataCode: 'DXB', at: '2026-12-01T12:00:00' }, carrierCode: 'XX', number: '100' }] }] }] }) };
    }
  });
  const result = await provider.searchFlights({ origin: 'del', destination: 'dxb', departureDate: '2026-12-01', adults: 1 });
  assert.equal(calls.length, 2);
  assert.match(calls[0].init.body.toString(), /grant_type=client_credentials/);
  assert.match(calls[0].init.body.toString(), /client_secret=secret-test/);
  assert.equal(new URL(calls[1].url).searchParams.get('originLocationCode'), 'DEL');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer token-test');
  assert.equal(result.environment, 'test');
  assert.match(result.source, /not live bookable inventory/);
  assert.equal(result.offers[0].price, '455.00');
});

test('Amadeus refuses missing credentials and invalid route data before network access', async () => {
  let calls = 0;
  const provider = new AmadeusProvider({ fetchImpl: async () => { calls++; } });
  await assert.rejects(provider.searchFlights({ origin: 'DEL', destination: 'DXB', departureDate: '2026-12-01', adults: 1 }), /not configured/);
  assert.equal(calls, 0);
  assert.throws(() => validateFlightSearch({ origin: 'DEL', destination: 'DEL', departureDate: '2026-12-01', adults: 1 }), /different/);
  assert.throws(() => validateFlightSearch({ origin: 'DEL', destination: 'DXB', departureDate: 'tomorrow', adults: 1 }), /YYYY-MM-DD/);
  assert.throws(() => new AmadeusProvider({ clientId: 'id', clientSecret: 'secret', baseUrl: 'https://attacker.example' }), /official HTTPS/);
});

test('Ticketmaster returns live provider event facts and official links without purchase claims', async () => {
  let calledUrl;
  const provider = new TicketmasterProvider({ apiKey: 'tm-test', fetchImpl: async url => {
    calledUrl = new URL(url);
    return { ok: true, json: async () => ({ _embedded: { events: [{ name: 'Test show', dates: { start: { localDate: '2026-12-20' }, status: { code: 'onsale' } }, _embedded: { venues: [{ name: 'Arena', city: { name: 'Delhi' }, country: { name: 'India' } }] }, priceRanges: [{ min: 100, max: 250, currency: 'INR' }], url: 'https://tickets.example.test/show' }] } }) };
  } });
  const result = await provider.searchEvents({ keyword: 'Test show', city: 'Delhi', countryCode: 'IN' });
  assert.equal(calledUrl.searchParams.get('apikey'), 'tm-test');
  assert.equal(calledUrl.searchParams.get('city'), 'Delhi');
  assert.equal(result.source, 'live provider response');
  assert.equal(result.events[0].officialEventUrl, 'https://tickets.example.test/show');
  assert.deepEqual(result.events[0].priceRanges[0], { min: 100, max: 250, currency: 'INR' });
});

test('Ticketmaster validation constrains result count and country code', () => {
  assert.throws(() => validateEventSearch({ keyword: 'music', size: 500 }), /from 1 to 10/);
  assert.throws(() => validateEventSearch({ keyword: 'music', countryCode: 'IND' }), /two-letter/);
});

test('Tavily search uses the official endpoint with server-side bearer auth and returns bounded public sources', async () => {
  let request;
  const provider = new TavilyProvider({ apiKey: 'tavily-secret-test', fetchImpl: async (url, init) => {
    request = { url: String(url), init };
    return { ok: true, json: async () => ({ results: [
      { title: 'Official page', url: 'https://example.com/guide', content: 'Current source snippet', published_date: '2026-11-10', score: 0.92 },
      { title: 'Unsafe', url: 'http://127.0.0.1/admin', content: 'private' }
    ] }) };
  } });
  const result = await provider.search({ query: 'trek safety in Nepal' });
  assert.equal(request.url, 'https://api.tavily.com/search');
  assert.equal(request.init.headers.Authorization, 'Bearer tavily-secret-test');
  assert.equal(JSON.parse(request.init.body).max_results, 5);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].url, 'https://example.com/guide');
  assert.equal(result.source, 'live search results');
  assert.throws(() => validateSearch({ query: ' ' }), /query/);
});

test('Tavily page extraction rejects local/non-HTTPS targets and limits URLs', async () => {
  assert.throws(() => validateExtract({ urls: ['http://127.0.0.1/secret'] }), /public HTTPS/);
  assert.throws(() => validateExtract({ urls: ['https://localhost/private'] }), /public HTTPS/);
  const input = validateExtract({ urls: ['https://example.com/a', 'https://example.com/a', 'https://example.org/b', 'https://example.net/c', 'https://example.edu/d'] });
  assert.equal(input.urls.length, 3);
});

test('Tavily extract returns bounded page content and omits failed source secrets', async () => {
  let body;
  const provider = new TavilyProvider({ apiKey: 'tavily-secret-test', fetchImpl: async (_url, init) => {
    body = JSON.parse(init.body);
    return { ok: true, json: async () => ({ results: [{ url: 'https://example.com/article', raw_content: 'Extracted article text' }], failed_results: [{ url: 'https://example.org/missing', error: 'not found' }] }) };
  } });
  const result = await provider.extract({ urls: ['https://example.com/article'], query: 'key facts' });
  assert.deepEqual(body.urls, ['https://example.com/article']);
  assert.equal(body.format, 'text');
  assert.equal(result.results[0].content, 'Extracted article text');
  assert.equal(result.failed[0].error, 'not found');
});

test('Google Maps route adapter requests a bounded route field mask and returns a directions handoff', async () => {
  let request;
  const provider = new GoogleMapsProvider({ apiKey: 'maps-secret-test', fetchImpl: async (url, init) => {
    request = { url, init };
    return { ok: true, json: async () => ({ routes: [{ distanceMeters: 12345, duration: '900s', polyline: { encodedPolyline: 'xyz' } }] }) };
  } });
  const result = await provider.computeRoute({ origin: 'Delhi, India', destination: 'Jaipur, India', travelMode: 'DRIVE' });
  assert.equal(request.url, 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.equal(request.init.headers['X-Goog-Api-Key'], 'maps-secret-test');
  assert.equal(request.init.headers['X-Goog-FieldMask'], 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline');
  assert.equal(JSON.parse(request.init.body).origin.address, 'Delhi, India');
  assert.equal(result.routes[0].distanceMeters, 12345);
  assert.match(result.mapUrl, /^https:\/\/www\.google\.com\/maps\/dir/);
  assert.throws(() => validateRoute({ origin: 'Delhi', destination: 'Delhi' }), /must be different/);
  assert.throws(() => validateRoute({ origin: 'Delhi', destination: 'Jaipur', travelMode: 'FLY' }), /Travel mode/);
});
