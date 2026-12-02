const test = require('node:test');
const assert = require('node:assert/strict');
const { Agent, toolSpecs } = require('./agent.cjs');

function makeAgent({ toolCalls, invokeTool, nextText = 'Finished safely.' }) {
  let round = 0;
  return new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'test-key', dataSharingAccepted: true }),
    fetchImpl: async () => {
      round++;
      const message = round === 1
        ? { role: 'assistant', content: null, tool_calls: toolCalls }
        : { role: 'assistant', content: nextText, tool_calls: [] };
      return { ok: true, json: async () => ({ choices: [{ message }] }) };
    },
    invokeTool,
    authorize: { isOwnerAuthenticated: () => true },
    tools: toolSpecs
  });
}

test('web agent prevalidates every returned tool call before running any of them', async () => {
  const executed = [];
  const agent = makeAgent({
    toolCalls: [
      { id: 'first', type: 'function', function: { name: 'get_system_status', arguments: '{}' } },
      { id: 'second', type: 'function', function: { name: 'search_files', arguments: '{"query":"report","command":"whoami"}' } }
    ],
    invokeTool: async name => { executed.push(name); return {}; }
  });
  await assert.rejects(agent.reply('Find a report'), /invalid parameters for search_files/);
  assert.deepEqual(executed, []);
});

test('web agent dispatches only arguments that match a registered tool schema', async () => {
  const executed = [];
  const agent = makeAgent({
    toolCalls: [{ id: 'search', type: 'function', function: { name: 'search_files', arguments: '{"query":"quarterly report"}' } }],
    invokeTool: async (name, args) => { executed.push({ name, args }); return { matches: [] }; }
  });
  assert.equal(await agent.reply('Find the report'), 'Finished safely.');
  assert.deepEqual(executed, [{ name: 'search_files', args: { query: 'quarterly report' } }]);
});

test('web agent blocks malformed identifiers and oversized tool batches before execution', async () => {
  let executed = 0;
  const missingId = makeAgent({
    toolCalls: [{ type: 'function', function: { name: 'get_system_status', arguments: '{}' } }],
    invokeTool: async () => { executed++; return {}; }
  });
  await assert.rejects(missingId.reply('Check status'), /invalid tool call identifier/);
  const tooMany = makeAgent({
    toolCalls: Array.from({ length: 6 }, (_, i) => ({ id: `call-${i}`, type: 'function', function: { name: 'get_system_status', arguments: '{}' } })),
    invokeTool: async () => { executed++; return {}; }
  });
  await assert.rejects(tooMany.reply('Check status'), /too many tool calls/);
  assert.equal(executed, 0);
});
