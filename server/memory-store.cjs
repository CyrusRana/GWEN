const crypto = require('node:crypto');
const fs = require('node:fs');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);
const FORMAT = 'GWENMEM1';

async function deriveMemoryKey(password, salt) {
  if (typeof password !== 'string' || !Buffer.isBuffer(salt) || salt.length !== 16) throw new Error('Memory key derivation input is invalid.');
  return scrypt(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

function encryptMemory(items, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Memory encryption key is invalid.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(FORMAT));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(items), 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from(FORMAT), iv, cipher.getAuthTag(), ciphertext]);
}

function decryptMemory(data, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32 || !Buffer.isBuffer(data) || data.length < 36 || data.subarray(0, FORMAT.length).toString() !== FORMAT) {
    throw new Error('Encrypted memory could not be opened. Sign in again or erase the unreadable memory file.');
  }
  const ivStart = FORMAT.length;
  const iv = data.subarray(ivStart, ivStart + 12);
  const tag = data.subarray(ivStart + 12, ivStart + 28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(FORMAT));
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(data.subarray(ivStart + 28)), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(plaintext);
  if (!Array.isArray(parsed)) throw new Error('Encrypted memory file has an invalid format.');
  return parsed;
}

function readMemory(file, key) {
  try { return decryptMemory(fs.readFileSync(file), key); }
  catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function writeMemory(file, items, key) {
  const directory = require('node:path').dirname(file);
  fs.mkdirSync(directory, { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, encryptMemory(items, key), { mode: 0o600, flag: 'wx' });
    try { fs.chmodSync(temporary, 0o600); } catch {}
    try { fs.renameSync(temporary, file); }
    catch (error) {
      // Some managed Windows test sandboxes deny rename while permitting writes.
      // Keep the normal same-volume atomic replace in the local application.
      if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
      fs.copyFileSync(temporary, file);
      try { fs.chmodSync(file, 0o600); } catch {}
    }
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch {}
  }
}

function hasCredentialLikeData(text) {
  return /\b(?:sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{25,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|Bearer\s+[A-Za-z0-9._~-]{16,})\b/i.test(text)
    || /\b(?:otp|one[- ]time code|verification code|password|passphrase|cvv|cvc|card number)\s*(?:is|:|=)?\s*[A-Za-z0-9 -]{4,}/i.test(text)
    || /(?:\b\d[ -]?){13,19}\b/.test(text);
}

function searchMemory(items, query, limit = 5) {
  const normalizedQuery = String(query || '').toLowerCase();
  const terms = [...new Set(normalizedQuery.match(/[a-z0-9]{3,}/g) || [])];
  if (!terms.length) return [];
  return items.map(item => {
    const haystack = `${item.title || ''} ${item.content || ''}`.toLowerCase();
    const score = terms.reduce((n, term) => n + (haystack.includes(term) ? (normalizedQuery && haystack.includes(normalizedQuery) ? 3 : 1) : 0), 0);
    return { item, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || String(b.item.updatedAt).localeCompare(String(a.item.updatedAt))).slice(0, limit).map(x => x.item);
}

module.exports = { deriveMemoryKey, encryptMemory, decryptMemory, readMemory, writeMemory, hasCredentialLikeData, searchMemory };
