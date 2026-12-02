const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeWebsites, createSiteAllowlist } = require('./site-config.cjs');

test('custom websites require unique labels and secure URLs, then join the allowlist', () => {
  const custom = normalizeWebsites([{ name: 'Portfolio', url: 'https://example.com/work' }, { name: 'Local Dashboard', url: 'http://localhost:5173/' }]);
  const allowlist = createSiteAllowlist(custom);
  assert.equal(allowlist.get('Portfolio'), 'https://example.com/work');
  assert.equal(allowlist.get('Local Dashboard'), 'http://localhost:5173/');
  assert.equal(allowlist.get('Gmail'), 'https://mail.google.com/');
  assert.throws(() => normalizeWebsites([{ name: 'YouTube', url: 'https://evil.example' }]), /invalid or already used/);
  assert.throws(() => normalizeWebsites([{ name: 'Bad', url: 'javascript:alert(1)' }]), /Use HTTPS/);
  assert.throws(() => normalizeWebsites([{ name: 'Bad', url: 'https://user:secret@example.com/' }]), /credentials/);
  assert.throws(() => normalizeWebsites([{ name: 'Bad', url: 'https://example.com/?token=secret' }]), /query parameters/);
});
