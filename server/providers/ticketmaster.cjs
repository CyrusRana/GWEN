class TicketmasterProvider {
  constructor({ apiKey, baseUrl = 'https://app.ticketmaster.com/discovery/v2', fetchImpl = fetch } = {}) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetchImpl;
  }

  get configured() { return Boolean(this.apiKey); }

  async searchEvents(input) {
    if (!this.configured) throw new Error('Ticketmaster event search is not configured. Add GWEN_TICKETMASTER_API_KEY to the local server environment.');
    const query = validateEventSearch(input);
    const url = new URL(`${this.baseUrl}/events.json`);
    url.searchParams.set('apikey', this.apiKey);
    url.searchParams.set('keyword', query.keyword);
    url.searchParams.set('size', String(query.size));
    if (query.city) url.searchParams.set('city', query.city);
    if (query.countryCode) url.searchParams.set('countryCode', query.countryCode);
    if (query.startDateTime) url.searchParams.set('startDateTime', query.startDateTime);
    if (query.endDateTime) url.searchParams.set('endDateTime', query.endDateTime);
    const response = await this.fetch(url);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Ticketmaster event search failed (${response.status}). Check the server API key and request details.`);
    const events = (data?._embedded?.events || []).slice(0, query.size).map(event => ({
      name: event.name || 'Event name unavailable',
      date: event.dates?.start?.dateTime || event.dates?.start?.localDate || null,
      status: event.dates?.status?.code || null,
      venue: event._embedded?.venues?.[0]?.name || null,
      city: event._embedded?.venues?.[0]?.city?.name || null,
      country: event._embedded?.venues?.[0]?.country?.name || null,
      priceRanges: Array.isArray(event.priceRanges) ? event.priceRanges.map(price => ({ min: price.min, max: price.max, currency: price.currency })) : [],
      officialEventUrl: event.url || null
    }));
    return { provider: 'Ticketmaster Discovery', source: 'live provider response', events };
  }
}

function validateEventSearch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Event search details are missing.');
  const keyword = String(input.keyword || '').trim();
  if (!keyword || keyword.length > 120) throw new Error('Enter an event, artist, activity or attraction to search for.');
  const city = input.city ? String(input.city).trim().slice(0, 100) : undefined;
  const countryCode = input.countryCode ? String(input.countryCode).trim().toUpperCase() : undefined;
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) throw new Error('Country code must be a two-letter ISO code.');
  const startDateTime = input.startDateTime ? String(input.startDateTime).trim() : undefined;
  const endDateTime = input.endDateTime ? String(input.endDateTime).trim() : undefined;
  for (const date of [startDateTime, endDateTime].filter(Boolean)) if (Number.isNaN(Date.parse(date))) throw new Error('Event date filters must be valid ISO date-times.');
  const size = input.size === undefined ? 5 : Number(input.size);
  if (!Number.isInteger(size) || size < 1 || size > 10) throw new Error('Event result count must be from 1 to 10.');
  return { keyword, ...(city ? { city } : {}), ...(countryCode ? { countryCode } : {}), ...(startDateTime ? { startDateTime } : {}), ...(endDateTime ? { endDateTime } : {}), size };
}

module.exports = { TicketmasterProvider, validateEventSearch };
