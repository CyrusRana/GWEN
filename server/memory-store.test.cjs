const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { deriveMemoryKey, encryptMemory, decryptMemory, readMemory, writeMemory, hasCredentialLikeData, searchMemory } = require('./memory-store.cjs');

test('approved memory encryption hides its contents and rejects a wrong key or tampering', async t => {
  const password = 'local-test-recovery-password';
  const salt = Buffer.alloc(16, 7);
  const key = await deriveMemoryKey(password, salt);
  const item = [{ id: 'id', title: 'Travel style', content: 'Prefer quiet coastal walks.' }];
  const encrypted = encryptMemory(item, key);
  assert.equal(encrypted.includes(Buffer.from('quiet coastal')), false);
  assert.deepEqual(decryptMemory(encrypted, key), item);
  const wrongKey = await deriveMemoryKey('wrong-password', salt);
  assert.throws(() => decryptMemory(encrypted, wrongKey));
  const tampered = Buffer.from(encrypted); tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decryptMemory(tampered, key));
});

test('approved memory persists as encrypted data and can be searched without saving credentials', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gwen-memory-test-'));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); });
  const file = path.join(root, 'approved-memory.bin');
  const key = await deriveMemoryKey('local-test-recovery-password', Buffer.alloc(16, 4));
  const items = [{ id: 'a', title: 'Travel preference', content: 'Cyrus prefers quiet mountain treks.' }, { id: 'b', title: 'Food', content: 'Vegetarian meals are preferred.' }];
  writeMemory(file, items, key);
  assert.equal(fs.readFileSync(file).includes(Buffer.from('mountain treks')), false);
  assert.deepEqual(readMemory(file, key), items);
  assert.equal(searchMemory(items, 'quiet mountain trip')[0].id, 'a');
  assert.equal(hasCredentialLikeData('My Google API key is AIza123456789012345678901234567890'), true);
  assert.equal(hasCredentialLikeData('I prefer a window seat and vegetarian food.'), false);
});
