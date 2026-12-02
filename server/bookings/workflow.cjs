const crypto = require('node:crypto');

const SENSITIVE_KEY = /password|passcode|otp|one.?time.?code|card.?number|cvv|cvc|security.?code|payment.?credential|access.?token/i;

function cloneSafe(value, path = 'details') {
  if (Array.isArray(value)) return value.map((item, index) => cloneSafe(item, `${path}[${index}]`));
  if (value && typeof value === 'object') {
    const copy = Object.create(null);
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) throw new Error(`GWEN will not collect or retain ${path}.${key}. Use the provider's secure payment or authentication handoff.`);
      copy[key] = cloneSafe(item, `${path}.${key}`);
    }
    return copy;
  }
  if (typeof value === 'string' && value.length > 4000) throw new Error(`${path} contains a value that is too long.`);
  if (['function', 'undefined', 'symbol', 'bigint'].includes(typeof value)) throw new Error(`${path} contains unsupported data.`);
  return value;
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

class BookingWorkflow {
  constructor({ providers = [], now = () => Date.now(), audit = () => {}, approvalLifetimeMs = 90_000 } = {}) {
    this.providers = new Map(providers.map(provider => [provider.id, provider]));
    this.now = now;
    this.audit = audit;
    this.approvalLifetimeMs = approvalLifetimeMs;
    this.searches = new Map();
    this.drafts = new Map();
  }

  capabilities() {
    return [...this.providers.values()].map(provider => ({
      id: provider.id,
      name: provider.name || provider.id,
      capabilities: { ...provider.capabilities }
    }));
  }

  async search(providerId, searchType, input) {
    const provider = this.providers.get(providerId);
    if (!provider || provider.capabilities?.[searchType] !== true || typeof provider.search?.[searchType] !== 'function') {
      throw new Error(`Provider ${providerId} does not support ${searchType}.`);
    }
    const safeInput = cloneSafe(input, 'search');
    const result = await provider.search[searchType](safeInput);
    const items = Array.isArray(result?.offers) ? result.offers : Array.isArray(result?.events) ? result.events : [];
    const searchId = crypto.randomUUID();
    this.searches.set(searchId, { providerId, searchType, result: cloneSafe(result, 'providerResult'), createdAt: this.now() });
    this.audit('booking_search_result', providerId);
    return { searchId, providerId, searchType, source: result?.source || 'provider response', items };
  }

  createDraft({ searchId, optionId, details = {} }) {
    const search = this.searches.get(searchId);
    if (!search) throw new Error('Search results expired or are unavailable. Search again before selecting an option.');
    const result = search.result;
    const items = Array.isArray(result.offers) ? result.offers : Array.isArray(result.events) ? result.events : [];
    const option = items.find(item => String(item.id || '') === String(optionId));
    if (!option) throw new Error('The selected option is not part of the provider results. Refresh the search before continuing.');
    const safeOption = cloneSafe(option, 'selectedOption');
    const safeDetails = cloneSafe(details, 'tripDetails');
    const draftId = crypto.randomUUID();
    const draft = {
      draftId,
      providerId: search.providerId,
      searchId,
      searchType: search.searchType,
      optionId: String(optionId),
      option: safeOption,
      details: safeDetails,
      state: 'recommended',
      createdAt: this.now(),
      approval: null,
      providerResult: null
    };
    this.drafts.set(draftId, draft);
    this.audit('booking_option_recommended', draft.providerId);
    return publicDraft(draft);
  }

  requestApproval(draftId) {
    const draft = this.requireDraft(draftId);
    if (draft.state !== 'recommended' && draft.state !== 'price_changed') throw new Error(`Cannot request approval while booking is ${draft.state}.`);
    const provider = this.providers.get(draft.providerId);
    if (provider.capabilities?.executeApproved !== true || typeof provider.executeApproved !== 'function') {
      throw new Error('This provider is search-only. No reservation or purchase can be approved or attempted.');
    }
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = this.now() + this.approvalLifetimeMs;
    const exactAction = cloneSafe({
      providerId: draft.providerId,
      searchType: draft.searchType,
      optionId: draft.optionId,
      option: draft.option,
      details: draft.details,
      providerCapabilities: provider.capabilities
    }, 'approval');
    draft.state = 'pending_approval';
    draft.approval = { token, expiresAt, exactAction, consumed: false };
    this.audit('booking_approval_requested', draft.providerId);
    return {
      draftId,
      state: draft.state,
      provider: provider.name || provider.id,
      summary: exactSummary(provider, draft),
      exactAction,
      token,
      expiresAt
    };
  }

  respondApproval(draftId, token, approved) {
    const draft = this.requireDraft(draftId);
    const approval = draft.approval;
    if (draft.state !== 'pending_approval' || !approval || approval.consumed || this.now() > approval.expiresAt || !constantTimeEqual(token, approval.token)) {
      throw new Error('This approval is expired or does not match the exact pending transaction. Request a fresh approval.');
    }
    approval.consumed = true;
    if (approved !== true) {
      draft.state = 'cancelled';
      this.audit('booking_approval_denied', draft.providerId);
      return { draftId, state: draft.state, executed: false };
    }
    draft.state = 'approved';
    this.audit('booking_approval_granted', draft.providerId);
    return { draftId, state: draft.state, executed: false };
  }

  async executeApproved(draftId) {
    const draft = this.requireDraft(draftId);
    if (draft.state !== 'approved' || !draft.approval?.consumed) throw new Error('An unexpired explicit approval for the exact current details is required.');
    const provider = this.providers.get(draft.providerId);
    if (provider.capabilities?.priceCheck === true) {
      if (typeof provider.checkPrice !== 'function') throw new Error('Provider declared price checking but does not implement it.');
      const latest = await provider.checkPrice({ optionId: draft.optionId, details: cloneSafe(draft.details) });
      if (!samePrice(latest, draft.option)) {
        draft.state = 'price_changed';
        draft.option = cloneSafe(latest, 'updatedOption');
        draft.approval = null;
        this.audit('booking_price_changed', draft.providerId);
        throw new Error('The provider price or currency changed. Review the new exact total and approve it again.');
      }
    }
    if (provider.capabilities?.executeApproved !== true || typeof provider.executeApproved !== 'function') {
      this.audit('booking_execution_blocked', draft.providerId);
      throw new Error('This provider is search-only or has no authorized transaction API. No reservation or payment was attempted.');
    }
    const exactAction = draft.approval.exactAction;
    if (JSON.stringify(exactAction) !== JSON.stringify({
      providerId: draft.providerId,
      searchType: draft.searchType,
      optionId: draft.optionId,
      option: draft.option,
      details: draft.details,
      providerCapabilities: provider.capabilities
    })) throw new Error('The booking details changed after approval. Request approval again.');
    draft.state = 'executing';
    try {
      const result = await provider.executeApproved({ optionId: draft.optionId, option: cloneSafe(draft.option), details: cloneSafe(draft.details) });
      draft.providerResult = cloneSafe(result, 'providerResult');
      if (result?.paymentHandoffUrl) validatePaymentHandoff(provider, result.paymentHandoffUrl);
      draft.state = result?.paymentHandoffUrl ? 'payment_handoff' : 'verification_pending';
      this.audit('booking_provider_action_completed', draft.providerId);
      return { draftId, state: draft.state, paymentHandoffUrl: result?.paymentHandoffUrl || null, providerReference: result?.providerReference || null };
    } catch (error) {
      draft.state = 'failed';
      this.audit('booking_provider_action_failed', draft.providerId);
      throw error;
    }
  }

  async verify(draftId) {
    const draft = this.requireDraft(draftId);
    const provider = this.providers.get(draft.providerId);
    if (!['payment_handoff', 'verification_pending'].includes(draft.state)) throw new Error(`Cannot verify booking while it is ${draft.state}.`);
    if (provider.capabilities?.verify !== true || typeof provider.verify !== 'function') throw new Error('This provider does not expose an authorized booking-verification operation.');
    const result = await provider.verify({ providerReference: draft.providerResult?.providerReference || null });
    if (result?.verified !== true || result?.status !== 'confirmed') {
      draft.state = 'verification_pending';
      return { draftId, state: draft.state, verified: false };
    }
    draft.state = 'confirmed';
    draft.providerResult.confirmationReference = String(result.confirmationReference || '');
    this.audit('booking_confirmation_verified', draft.providerId);
    return { draftId, state: draft.state, verified: true, confirmationReference: draft.providerResult.confirmationReference };
  }

  getDraft(draftId) { return publicDraft(this.requireDraft(draftId)); }

  requireDraft(draftId) {
    const draft = this.drafts.get(String(draftId));
    if (!draft) throw new Error('Booking request is unavailable. Start a new search.');
    return draft;
  }
}

function samePrice(latest, previous) {
  return Boolean(latest && previous && String(latest.price ?? latest.total ?? '') === String(previous.price ?? previous.total ?? '') && String(latest.currency || '').toUpperCase() === String(previous.currency || '').toUpperCase());
}

function validatePaymentHandoff(provider, value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Provider returned an invalid payment handoff. Stop and contact the provider directly.'); }
  const allowlist = Array.isArray(provider.paymentDomains) ? provider.paymentDomains : [];
  if (url.protocol !== 'https:' || !allowlist.includes(url.hostname) || url.username || url.password) throw new Error('Provider payment handoff did not match its HTTPS domain allowlist. Stop and contact the provider directly.');
}

function exactSummary(provider, draft) {
  const option = draft.option;
  const title = option.name || `${draft.searchType} option ${draft.optionId}`;
  const amount = option.price || option.total;
  const currency = option.currency || '';
  return `Authorize ${provider.name || provider.id} action for ${title}${amount ? ` at ${amount} ${currency}` : ''}. This request does not itself execute the booking or payment.`;
}

function publicDraft(draft) {
  return {
    draftId: draft.draftId,
    providerId: draft.providerId,
    searchType: draft.searchType,
    optionId: draft.optionId,
    option: cloneSafe(draft.option),
    details: cloneSafe(draft.details),
    state: draft.state,
    createdAt: draft.createdAt
  };
}

module.exports = { BookingWorkflow, cloneSafe, samePrice, validatePaymentHandoff };
