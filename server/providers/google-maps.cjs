const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const TRAVEL_MODES = new Set(['DRIVE', 'WALK', 'BICYCLE', 'TWO_WHEELER', 'TRANSIT']);

class GoogleMapsProvider {
  constructor({ apiKey, fetchImpl = fetch } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.fetch = fetchImpl;
  }

  get configured() { return Boolean(this.apiKey); }

  async computeRoute(input) {
    if (!this.configured) throw new Error('Route planning is not configured. Add GOOGLE_MAPS_API_KEY to the GWEN server environment and enable Routes API for that Google Cloud project.');
    const route = validateRoute(input);
    const body = {
      origin: { address: route.origin },
      destination: { address: route.destination },
      travelMode: route.travelMode,
      computeAlternativeRoutes: true,
      languageCode: 'en',
      units: 'METRIC',
      ...(route.travelMode === 'DRIVE' ? { routingPreference: 'TRAFFIC_AWARE' } : {}),
      ...(route.departureTime ? { departureTime: route.departureTime } : {})
    };
    const response = await this.fetch(ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': this.apiKey,
        'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.polyline.encodedPolyline'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error('Google Maps rejected the key or API access. Check GOOGLE_MAPS_API_KEY, Routes API enablement, key restrictions, and billing.');
      if (response.status === 429) throw new Error('Google Maps route quota was reached. Check the project quota and try again later.');
      throw new Error(`Google Maps route lookup failed (${response.status}). Check the route details and Maps API status.`);
    }
    const routes = (Array.isArray(data.routes) ? data.routes : []).slice(0, 3).map(item => ({
      distanceMeters: Number.isFinite(Number(item.distanceMeters)) ? Number(item.distanceMeters) : null,
      duration: typeof item.duration === 'string' ? item.duration : null,
      encodedPolyline: typeof item.polyline?.encodedPolyline === 'string' ? item.polyline.encodedPolyline : null
    }));
    const map = new URL('https://www.google.com/maps/dir/');
    map.searchParams.set('api', '1');
    map.searchParams.set('origin', route.origin);
    map.searchParams.set('destination', route.destination);
    map.searchParams.set('travelmode', route.travelMode.toLowerCase());
    return { provider: 'Google Maps Routes API', source: 'live route response', origin: route.origin, destination: route.destination, travelMode: route.travelMode, routes, mapUrl: map.toString() };
  }
}

function validateRoute(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Provide route origin and destination.');
  const origin = cleanPlace(input.origin);
  const destination = cleanPlace(input.destination);
  if (!origin || !destination) throw new Error('Provide both a route origin and destination, each under 160 characters.');
  if (origin.toLocaleLowerCase() === destination.toLocaleLowerCase()) throw new Error('Route origin and destination must be different.');
  const travelMode = String(input.travelMode || 'DRIVE').trim().toUpperCase();
  if (!TRAVEL_MODES.has(travelMode)) throw new Error('Travel mode must be DRIVE, WALK, BICYCLE, TWO_WHEELER, or TRANSIT.');
  const departureTime = input.departureTime ? String(input.departureTime).trim() : undefined;
  if (departureTime && Number.isNaN(Date.parse(departureTime))) throw new Error('Departure time must be a valid ISO date-time.');
  return { origin, destination, travelMode, ...(departureTime ? { departureTime: new Date(departureTime).toISOString() } : {}) };
}

function cleanPlace(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 160);
}

module.exports = { GoogleMapsProvider, validateRoute };
