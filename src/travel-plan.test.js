import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTravelPlanningPrompt } from './travel-plan.js';

test('travel planning prompt carries the trip constraints and truthful provider availability', () => {
  const prompt = buildTravelPlanningPrompt({
    origin: 'Delhi', destination: 'Manali', departure: '2026-12-12', returnDate: '2026-12-18',
    travelers: '2', budget: '₹30,000 total', preferences: 'Scenic hikes; no overnight buses'
  }, { webResearch: true, maps: false, flights: true, events: false });

  assert.match(prompt, /Starting location: Delhi/);
  assert.match(prompt, /Destination or route: Manali/);
  assert.match(prompt, /2026-12-12/);
  assert.match(prompt, /2026-12-18/);
  assert.match(prompt, /Number of travelers: 2/);
  assert.match(prompt, /₹30,000 total/);
  assert.match(prompt, /Scenic hikes; no overnight buses/);
  assert.match(prompt, /Tavily\): configured/);
  assert.match(prompt, /Google Maps\): not configured/);
  assert.match(prompt, /Amadeus\): configured, search only/);
  assert.match(prompt, /Ticketmaster\): not configured/);
  assert.match(prompt, /do not reserve, purchase/);
  assert.match(prompt, /never invent current prices, availability/);
});

test('travel planning prompt bounds free-form values and traveler count', () => {
  const prompt = buildTravelPlanningPrompt({
    origin: 'O'.repeat(300), destination: 'D'.repeat(300), departure: '1'.repeat(20), returnDate: '',
    travelers: '99', budget: 'B'.repeat(100), preferences: 'P'.repeat(1500)
  });

  assert.match(prompt, /Number of travelers: 9/);
  const lineLength = (prefix) => prompt.split('\n').find(line => line.startsWith(prefix)).slice(prefix.length).length;
  assert.equal(lineLength('Starting location: '), 160);
  assert.equal(lineLength('Destination or route: '), 160);
  assert.equal(lineLength('Total budget and currency: '), 80);
  assert.equal(lineLength('Interests and constraints: '), 1200);
  assert.match(prompt, /Departure date: 1111111111/);
});
