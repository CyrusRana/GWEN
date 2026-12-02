const test = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../package.json');

test('development launch scripts watch backend modules while keeping Vite independent', () => {
  assert.match(pkg.scripts.dev, /node --watch server\/index\.cjs/);
  assert.match(pkg.scripts.dev, /vite --host 127\.0\.0\.1/);
  assert.match(pkg.scripts['dev:api'], /^node --watch server\/index\.cjs$/);
});
