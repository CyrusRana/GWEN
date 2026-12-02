const test = require('node:test');
const assert = require('node:assert/strict');
const { BookingWorkflow, cloneSafe } = require('./workflow.cjs');

function searchOnlyProvider() {
  return {
    id: 'amadeus', name: 'Amadeus',
    capabilities: { flightOffersSearch: true, priceCheck: false, executeApproved: false, verify: false },
    search: { flightOffersSearch: async () => ({ source: 'test fixture', offers: [{ id: 'offer-1', price: '125.00', currency: 'EUR' }] }) }
  };
}

test('booking workflow binds a draft to real search result and refuses approval for search-only providers', async () => {
  const provider = searchOnlyProvider();
  const workflow = new BookingWorkflow({ providers: [provider] });
  const search = await workflow.search('amadeus', 'flightOffersSearch', { origin: 'DEL', destination: 'DXB' });
  assert.equal(search.items[0].price, '125.00');
  const draft = workflow.createDraft({ searchId: search.searchId, optionId: 'offer-1', details: { departureDate: '2026-12-20', adults: 1 } });
  assert.equal(draft.state, 'recommended');
  assert.throws(() => workflow.requestApproval(draft.draftId), /search-only/);
  await assert.rejects(workflow.executeApproved(draft.draftId), /explicit approval/);
});

test('booking flow requires exact approval, price recheck, payment handoff and provider verification', async () => {
  let now = 1000;
  let executeCalls = 0;
  let verifies = 0;
  const provider = {
    id: 'authorized-test-provider', name: 'Authorized Test Provider', paymentDomains: ['checkout.example.test'],
    capabilities: { staySearch: true, priceCheck: true, executeApproved: true, verify: true },
    search: { staySearch: async () => ({ source: 'test fixture', offers: [{ id: 'stay-1', name: 'Test Hotel', price: '320.00', currency: 'USD' }] }) },
    checkPrice: async () => ({ price: '320.00', currency: 'USD' }),
    executeApproved: async () => { executeCalls++; return { paymentHandoffUrl: 'https://checkout.example.test/session/1', providerReference: 'provider-ref-1' }; },
    verify: async () => ++verifies === 1 ? { verified: false, status: 'pending' } : { verified: true, status: 'confirmed', confirmationReference: 'CONF-123' }
  };
  const workflow = new BookingWorkflow({ providers: [provider], now: () => now });
  const search = await workflow.search(provider.id, 'staySearch', { city: 'Pune', checkIn: '2026-12-20' });
  const draft = workflow.createDraft({ searchId: search.searchId, optionId: 'stay-1', details: { guests: 1, checkIn: '2026-12-20', checkOut: '2026-12-22' } });
  const approval = workflow.requestApproval(draft.draftId);
  assert.match(approval.summary, /320.00 USD/);
  await assert.rejects(workflow.executeApproved(draft.draftId), /explicit approval/);
  assert.throws(() => workflow.respondApproval(draft.draftId, 'wrong-token', true), /expired or does not match/);
  assert.equal(workflow.respondApproval(draft.draftId, approval.token, true).state, 'approved');
  const result = await workflow.executeApproved(draft.draftId);
  assert.equal(result.state, 'payment_handoff');
  assert.equal(result.paymentHandoffUrl, 'https://checkout.example.test/session/1');
  assert.equal(executeCalls, 1);
  assert.equal((await workflow.verify(draft.draftId)).verified, false);
  assert.deepEqual(await workflow.verify(draft.draftId), { draftId: draft.draftId, state: 'confirmed', verified: true, confirmationReference: 'CONF-123' });
  assert.equal(workflow.getDraft(draft.draftId).state, 'confirmed');
  now += 100_000;
});

test('changed provider price invalidates the approval and requires a new decision', async () => {
  const provider = {
    id: 'price-provider', capabilities: { flightSearch: true, priceCheck: true, executeApproved: true },
    search: { flightSearch: async () => ({ offers: [{ id: 'flight-1', price: '100.00', currency: 'USD' }] }) },
    checkPrice: async () => ({ price: '101.00', currency: 'USD' }),
    executeApproved: async () => { throw new Error('Must never execute after a changed price.'); }
  };
  const workflow = new BookingWorkflow({ providers: [provider] });
  const search = await workflow.search(provider.id, 'flightSearch', {});
  const draft = workflow.createDraft({ searchId: search.searchId, optionId: 'flight-1' });
  const approval = workflow.requestApproval(draft.draftId);
  workflow.respondApproval(draft.draftId, approval.token, true);
  await assert.rejects(workflow.executeApproved(draft.draftId), /price or currency changed/);
  assert.equal(workflow.getDraft(draft.draftId).state, 'price_changed');
  await assert.rejects(workflow.executeApproved(draft.draftId), /explicit approval/);
});

test('booking workflow refuses payment credentials', () => {
  assert.throws(() => cloneSafe({ cardNumber: '4111111111111111' }), /will not collect or retain/);
  assert.throws(() => cloneSafe({ nested: { otpCode: '123456' } }), /will not collect or retain/);
});

test('booking workflow rejects payment handoffs outside the provider HTTPS domain allowlist', async () => {
  const provider = {
    id: 'handoff-provider', paymentDomains: ['pay.example.test'],
    capabilities: { eventSearch: true, executeApproved: true },
    search: { eventSearch: async () => ({ events: [{ id: 'event-1', name: 'Show' }] }) },
    executeApproved: async () => ({ paymentHandoffUrl: 'https://malicious.example/checkout', providerReference: 'hold-1' })
  };
  const workflow = new BookingWorkflow({ providers: [provider] });
  const search = await workflow.search(provider.id, 'eventSearch', { keyword: 'Show' });
  const draft = workflow.createDraft({ searchId: search.searchId, optionId: 'event-1' });
  const approval = workflow.requestApproval(draft.draftId);
  workflow.respondApproval(draft.draftId, approval.token, true);
  await assert.rejects(workflow.executeApproved(draft.draftId), /HTTPS domain allowlist/);
  assert.equal(workflow.getDraft(draft.draftId).state, 'failed');
});
