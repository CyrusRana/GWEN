function clean(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

export function buildTravelPlanningPrompt(trip, providers = {}) {
  const travelers = Math.max(1, Math.min(9, Number.parseInt(String(trip.travelers), 10) || 1));
  const integrationState = [
    `Live web research (Tavily): ${providers.webResearch === true ? 'configured' : 'not configured'}`,
    `Live route estimates (Google Maps): ${providers.maps === true ? 'configured' : 'not configured'}`,
    `Flight offer search (Amadeus): ${providers.flights === true ? 'configured, search only' : 'not configured'}`,
    `Event search (Ticketmaster): ${providers.events === true ? 'configured, search only' : 'not configured'}`
  ].join('\n');
  return [
    'Plan a practical trip itinerary. This is planning and research only: do not reserve, purchase, send messages, or claim any booking.',
    `Starting location: ${clean(trip.origin, 160) || 'not provided'}`,
    `Destination or route: ${clean(trip.destination, 160) || 'not provided'}`,
    `Departure date: ${clean(trip.departure, 10) || 'not provided'}`,
    `Return date: ${clean(trip.returnDate, 10) || 'not provided'}`,
    `Number of travelers: ${travelers}`,
    `Total budget and currency: ${clean(trip.budget, 80) || 'not provided'}`,
    `Interests and constraints: ${clean(trip.preferences, 1200) || 'not provided'}`,
    `Current provider availability:\n${integrationState}`,
    'Use available research, route, flight, and event tools when they materially help. Ask only for essential missing details. Clearly separate provider-returned facts from estimates and general suggestions; never invent current prices, availability, schedules, safety conditions, or confirmation numbers. If a provider is unavailable, say so and provide only planning help that can be supported without it. Cite researched facts using returned sources.'
  ].join('\n');
}
