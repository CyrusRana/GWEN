const test = require('node:test');
const assert = require('node:assert/strict');
const { validateToolArguments, prepareToolCalls } = require('./tool-schema.cjs');

const tool = { function: { parameters: {
  type: 'object',
  properties: {
    query: { type: 'string', minLength: 1, maxLength: 50 },
    size: { type: 'integer', minimum: 1, maximum: 10 },
    mode: { type: 'string', enum: ['DRIVE', 'WALK'] },
    urls: { type: 'array', minItems: 1, maxItems: 2, items: { type: 'string' } }
  },
  required: ['query'], additionalProperties: false
} } };

test('accepts arguments that match the complete registered schema', () => {
  assert.equal(validateToolArguments(tool, { query: 'snow safety', size: 3, mode: 'WALK', urls: ['https://example.com'] }), null);
});

test('rejects non-object values, missing fields, extra fields and invalid scalar types', () => {
  assert.match(validateToolArguments(tool, null), /must be an object/);
  assert.match(validateToolArguments(tool, {}), /query is required/);
  assert.match(validateToolArguments(tool, { query: 'find', command: 'whoami' }), /unrecognized field/);
  assert.match(validateToolArguments(tool, { query: 'find', size: 1.5 }), /whole number/);
});

test('enforces enum, length, range and array bounds recursively', () => {
  assert.match(validateToolArguments(tool, { query: 'find', mode: 'RUN' }), /unsupported value/);
  assert.match(validateToolArguments(tool, { query: 'x'.repeat(51) }), /too long/);
  assert.match(validateToolArguments(tool, { query: 'find', size: 11 }), /above its maximum/);
  assert.match(validateToolArguments(tool, { query: 'find', urls: [] }), /too few items/);
  assert.match(validateToolArguments(tool, { query: 'find', urls: ['a', 'b', 'c'] }), /too many items/);
});

test('preflights the whole response, requires unique IDs, and caps tool calls', () => {
  const registered = [{ function: { name: 'lookup', parameters: { type: 'object', properties: {}, required: [], additionalProperties: false } } }];
  const policy = { lookup: { risk: 1 } };
  assert.equal(prepareToolCalls([{ id: 'one', type: 'function', function: { name: 'lookup', arguments: '{}' } }], registered, policy).length, 1);
  assert.throws(() => prepareToolCalls([
    { id: 'same', type: 'function', function: { name: 'lookup', arguments: '{}' } },
    { id: 'same', type: 'function', function: { name: 'lookup', arguments: '{}' } }
  ], registered, policy), /invalid tool call identifier/);
  assert.throws(() => prepareToolCalls(Array.from({ length: 6 }, (_, i) => ({ id: String(i), function: { name: 'lookup', arguments: '{}' } })), registered, policy), /too many tool calls/);
});
