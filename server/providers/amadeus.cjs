const FLIGHT_OFFERS_URL = '/v2/shopping/flight-offers';

class AmadeusProvider {
  constructor({ clientId, clientSecret, baseUrl = 'https://test.api.amadeus.com', fetchImpl = fetch } = {}) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    const parsedBase = new URL(baseUrl);
    if (parsedBase.protocol !== 'https:' || !['test.api.amadeus.com', 'api.amadeus.com'].includes(parsedBase.hostname) || parsedBase.pathname !== '/') {
      throw new Error('Amadeus requests are restricted to its official HTTPS test or production API host.');
    }
    this.baseUrl = parsedBase.origin;
    this.fetch = fetchImpl;
    this.accessToken = '';
    this.tokenExpiresAt = 0;
  }

  get configured() { return Boolean(this.clientId && this.clientSecret); }

  async token() {
    if (!this.configured) throw new Error('Amadeus flight search is not configured. Add GWEN_AMADEUS_CLIENT_ID and GWEN_AMADEUS_CLIENT_SECRET to the local server environment.');
    if (this.accessToken && Date.now() < this.tokenExpiresAt - 30_000) return this.accessToken;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret
    });
    const response = await this.fetch(`${this.baseUrl}/v1/security/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) throw new Error(`Amadeus authentication failed (${response.status}). Check the server credentials and environment. The secret was not logged.`);
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + Math.max(60, Number(data.expires_in) || 1800) * 1000;
    return this.accessToken;
  }

  async searchFlights(input) {
    const query = validateFlightSearch(input);
    const accessToken = await this.token();
    const url = new URL(`${this.baseUrl}${FLIGHT_OFFERS_URL}`);
    for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, String(value));
    const response = await this.fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const providerMessage = typeof data?.errors?.[0]?.detail === 'string' ? data.errors[0].detail : 'Provider did not return flight offers.';
      throw new Error(`Amadeus flight search failed (${response.status}): ${providerMessage}`);
    }
    const offers = Array.isArray(data.data) ? data.data.slice(0, 8).map(normalizeOffer) : [];
    const testEnvironment = new URL(this.baseUrl).hostname.startsWith('test.');
    return { provider: 'Amadeus', environment: testEnvironment ? 'test' : 'production', source: testEnvironment ? 'Amadeus test API data; not live bookable inventory' : 'Amadeus production API response; search only', currency: offers[0]?.currency || query.currencyCode || null, offers };
  }
}

function validateFlightSearch(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Flight search details are missing.');
  const origin = String(input.origin || '').trim().toUpperCase();
  const destination = String(input.destination || '').trim().toUpperCase();
  const departureDate = String(input.departureDate || '').trim();
  const adults = Number(input.adults);
  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination) throw new Error('Use two different three-letter IATA airport or city codes for origin and destination.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(departureDate) || Number.isNaN(Date.parse(`${departureDate}T00:00:00Z`))) throw new Error('Departure date must use YYYY-MM-DD.');
  if (!Number.isInteger(adults) || adults < 1 || adults > 9) throw new Error('Passenger count must be a whole number from 1 to 9.');
  const returnDate = input.returnDate ? String(input.returnDate).trim() : undefined;
  if (returnDate && (!/^\d{4}-\d{2}-\d{2}$/.test(returnDate) || returnDate < departureDate)) throw new Error('Return date must be YYYY-MM-DD and on or after departure.');
  const currencyCode = input.currencyCode ? String(input.currencyCode).trim().toUpperCase() : undefined;
  if (currencyCode && !/^[A-Z]{3}$/.test(currencyCode)) throw new Error('Currency must be a three-letter ISO code.');
  return { originLocationCode: origin, destinationLocationCode: destination, departureDate, adults, ...(returnDate ? { returnDate } : {}), ...(currencyCode ? { currencyCode } : {}), max: 8, nonStop: false };
}

function normalizeOffer(offer) {
  const itineraries = (offer.itineraries || []).map(itinerary => ({
    duration: itinerary.duration || null,
    segments: (itinerary.segments || []).map(segment => ({
      from: segment.departure?.iataCode || null,
      to: segment.arrival?.iataCode || null,
      departure: segment.departure?.at || null,
      arrival: segment.arrival?.at || null,
      carrier: segment.carrierCode || null,
      flightNumber: segment.number || null
    }))
  }));
  return {
    id: String(offer.id || ''),
    price: offer.price?.total || null,
    currency: offer.price?.currency || null,
    itineraries,
    validatingCarriers: Array.isArray(offer.validatingAirlineCodes) ? offer.validatingAirlineCodes : [],
    lastTicketingDate: offer.lastTicketingDate || null
  };
}

module.exports = { AmadeusProvider, validateFlightSearch, normalizeOffer };
