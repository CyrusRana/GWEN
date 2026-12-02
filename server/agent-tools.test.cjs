const test = require('node:test');
const assert = require('node:assert/strict');
const { createWebToolset } = require('./agent-tools.cjs');

test('configured Tavily registers only bounded read-only research tools', async () => {
  const calls = [];
  const tavily = {
    configured: true,
    search: async args => { calls.push(['search', args]); return { results: [] }; },
    extract: async args => { calls.push(['extract', args]); return { results: [] }; }
  };
  const toolset = createWebToolset({ tavily });
  assert.deepEqual(toolset.tools.map(tool => tool.function.name), ['search_approved_memory', 'search_web', 'read_web_pages']);
  assert.equal(toolset.policy.search_web.risk, 1);
  assert.equal(toolset.policy.read_web_pages.risk, 1);
  await toolset.handlers.search_web(null, { query: 'weather safety source' });
  await toolset.handlers.read_web_pages(null, { urls: ['https://example.com'] });
  assert.deepEqual(calls.map(([name]) => name), ['search', 'extract']);
});

test('web research tools are not advertised without configured Tavily credentials', () => {
  const toolset = createWebToolset({ tavily: { configured: false } });
  assert.deepEqual(toolset.tools.map(tool => tool.function.name), ['search_approved_memory']);
  assert.equal(toolset.handlers.search_web, undefined);
});

test('approved memory search is always available as read-only and invokes the encrypted store adapter', async () => {
  const toolset = createWebToolset({ searchMemory: async query => [{ title: 'Trip style', content: `Saved preference related to ${query}` }] });
  assert.equal(toolset.policy.search_approved_memory.risk, 1);
  assert.deepEqual(await toolset.handlers.search_approved_memory(null, { query: 'travel preferences' }), {
    matches: [{ title: 'Trip style', content: 'Saved preference related to travel preferences' }]
  });
});

test('configured Google Maps exposes a read-only route lookup tool', async () => {
  let args;
  const maps = { configured: true, computeRoute: async value => { args = value; return { routes: [] }; } };
  const toolset = createWebToolset({ maps });
  assert.deepEqual(toolset.tools.map(tool => tool.function.name), ['search_approved_memory', 'get_route']);
  assert.equal(toolset.policy.get_route.risk, 1);
  await toolset.handlers.get_route(null, { origin: 'Delhi', destination: 'Agra' });
  assert.deepEqual(args, { origin: 'Delhi', destination: 'Agra' });
});
