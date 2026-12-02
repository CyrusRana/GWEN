const test = require('node:test');
const assert = require('node:assert/strict');
const { Agent, toolSpecs } = require('./agent.cjs');
const { policy, makeApproval, verifyApproval, Risk } = require('./permission-engine.cjs');

test('tool registry only exposes explicitly registered tools and has no shell execution tool', () => {
  const names = toolSpecs.map(x => x.function.name);
  assert.ok(names.includes('search_files'));
  assert.ok(names.includes('get_system_status'));
  assert.ok(!names.some(n => /shell|powershell|execute_command/i.test(n)));
  assert.equal(policy.send_email.risk, Risk.SENSITIVE);
  assert.equal(policy.copy_file.risk, Risk.MODIFY);
  assert.equal(policy.read_text_file.risk, Risk.SENSITIVE);
});

test('approval is bound to exact tool and immutable parameters', () => {
  const original = makeApproval('send_email', { to: 'manager@example.com', subject: 'Report', body: 'Ready' });
  assert.equal(verifyApproval(original, original.token), true);
  const changed = { ...original, args: { ...original.args, to: 'other@example.com' } };
  assert.equal(verifyApproval(changed, original.token), false);
  assert.equal(verifyApproval(original, 'wrong'), false);
});

test('agent refuses missing provider configuration before calling network', async () => {
  let calls = 0;
  const agent = new Agent({ fetchImpl: async () => { calls++; }, getConfig: () => ({ endpoint: '', model: '', apiKey: '' }), invokeTool: async () => ({}), authorize: { isOwnerAuthenticated: () => false } });
  await assert.rejects(agent.reply('Find my report'), /Configure an LLM provider/);
  assert.equal(calls, 0);
});

test('agent will not execute a tool while the owner session is locked', async () => {
  let calls = 0;
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_system_status', arguments: '{}' } }] } }] }) }),
    invokeTool: async () => { calls++; return {}; },
    authorize: { isOwnerAuthenticated: () => false }
  });
  await assert.rejects(agent.reply('Check my computer'), /locked/);
  assert.equal(calls, 0);
});

test('agent dispatches a registered low-risk tool and reports its result', async () => {
  let round = 0;
  const executed = [];
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async (_url, req) => {
      const sent = JSON.parse(req.body); round++;
      if (round === 1) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_system_status', arguments: '{}' } }] } }] }) };
      assert.equal(sent.messages.at(-1).role, 'tool');
      return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Memory use is 40%.', tool_calls: [] } }] }) };
    },
    invokeTool: async (name) => { executed.push(name); return { memoryPercent: 40 }; },
    authorize: { isOwnerAuthenticated: () => true }
  });
  assert.equal(await agent.reply('How much memory is in use?'), 'Memory use is 40%.');
  assert.deepEqual(executed, ['get_system_status']);
});

test('agent carries results through a multi-step natural-language task before answering', async () => {
  const executed = [];
  const sentMessages = [];
  const savedHistory = [];
  const progressEvents = [];
  const outputs = [
    { role: 'assistant', content: null, tool_calls: [{ id: 'status-step', type: 'function', function: { name: 'get_system_status', arguments: '{}' } }] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'search-step', type: 'function', function: { name: 'search_files', arguments: '{"query":"quarterly report"}' } }] },
    { role: 'assistant', content: 'I checked the computer and found Quarterly-Report.pdf in Documents.', tool_calls: [] }
  ];
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async (_url, req) => {
      const body = JSON.parse(req.body);
      sentMessages.push(body.messages);
      return { ok: true, json: async () => ({ choices: [{ message: outputs.shift() }] }) };
    },
    invokeTool: async (name, args) => {
      executed.push([name, args]);
      if (name === 'get_system_status') return { memoryPercent: 40 };
      return { matches: [{ path: 'C:/Users/test/Documents/Quarterly-Report.pdf' }] };
    },
    authorize: { isOwnerAuthenticated: () => true },
    onHistoryChange: async history => savedHistory.push(...history),
    onProgress: update => progressEvents.push(update)
  });

  const answer = await agent.reply('Find my latest quarterly report and tell me where it is.');
  assert.equal(answer, 'I checked the computer and found Quarterly-Report.pdf in Documents.');
  assert.deepEqual(executed.map(([name]) => name), ['get_system_status', 'search_files']);
  assert.equal(executed[1][1].query, 'quarterly report');
  assert.equal(sentMessages[1].at(-1).tool_call_id, 'status-step');
  assert.equal(sentMessages[2].at(-1).tool_call_id, 'search-step');
  assert.deepEqual(savedHistory.map(item => item.role), ['user', 'assistant']);
  assert.ok(progressEvents.some(event => event.phase === 'working' && event.label === 'Searching allowed folders'));
  assert.equal(JSON.stringify(progressEvents).includes('Quarterly-Report.pdf'), false);
  assert.equal(progressEvents.at(-1).phase, 'complete');
});

test('agent refuses tool names outside the registered registry', async () => {
  let executed = 0;
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'run_powershell', arguments: '{"command":"whoami"}' } }] } }] }) }),
    invokeTool: async () => { executed++; },
    authorize: { isOwnerAuthenticated: () => true }
  });
  await assert.rejects(agent.reply('Run a command'), /unregistered tool/);
  assert.equal(executed, 0);
});

test('desktop host validates tool parameters before running or approving an action', async () => {
  let executed = 0;
  let approvals = 0;
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'bad', type: 'function', function: { name: 'copy_file', arguments: '{"source":"C:/a.txt","destination":"C:/b.txt","overwrite":true}' } }] } }] }) }),
    invokeTool: async () => { executed++; return {}; },
    authorize: { isOwnerAuthenticated: () => true, requestExactApproval: async () => { approvals++; return {}; } }
  });
  await assert.rejects(agent.reply('Copy the file'), /invalid parameters for copy_file/);
  assert.equal(executed, 0);
  assert.equal(approvals, 0);
});

test('agent refuses provider transmission until the privacy notice is accepted', async () => {
  let calls = 0;
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: false }),
    fetchImpl: async () => { calls++; }, invokeTool: async () => ({}),
    authorize: { isOwnerAuthenticated: () => true }
  });
  await assert.rejects(agent.reply('Hello'), /provider data notice/);
  assert.equal(calls, 0);
});

test('agent handles malformed provider responses without running tools', async () => {
  let executed = 0;
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async () => ({ ok: true, json: async () => ({ unexpected: true }) }),
    invokeTool: async () => { executed++; return {}; },
    authorize: { isOwnerAuthenticated: () => true }
  });
  await assert.rejects(agent.reply('Find something'), /invalid assistant response/);
  assert.equal(executed, 0);
});

test('agent asks for approval before forwarding a local text file to the provider', async () => {
  let round = 0;
  let approvals = 0;
  let executions = 0;
  const agent = new Agent({
    getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
    fetchImpl: async (_url, req) => {
      round++;
      if (round === 1) return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'file1', type: 'function', function: { name: 'read_text_file', arguments: '{"path":"C:/Users/test/Documents/notes.txt"}' } }] } }] }) };
      assert.equal(JSON.parse(req.body).messages.at(-1).role, 'tool');
      return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'The note says hello.', tool_calls: [] } }] }) };
    },
    invokeTool: async () => { executions++; return { text: 'private text' }; },
    authorize: {
      isOwnerAuthenticated: () => true,
      requestExactApproval: async (name, args) => { approvals++; assert.equal(name, 'read_text_file'); assert.equal(args.path, 'C:/Users/test/Documents/notes.txt'); return { text: 'private text' }; }
    }
  });
  assert.equal(await agent.reply('Read my note'), 'The note says hello.');
  assert.equal(approvals, 1);
  assert.equal(executions, 0);
});

test('agent routes every registered file change through exact approval', async () => {
  const actions = [
    ['copy_file', { source: 'C:/Users/test/Documents/a.txt', destination: 'C:/Users/test/Documents/b.txt' }],
    ['move_file', { source: 'C:/Users/test/Documents/a.txt', destination: 'C:/Users/test/Downloads/a.txt' }],
    ['rename_file', { path: 'C:/Users/test/Documents/a.txt', newName: 'b.txt' }],
    ['delete_file', { path: 'C:/Users/test/Documents/a.txt' }]
  ];
  for (const [name, args] of actions) {
    let approvedName = '';
    let invoked = 0;
    const agent = new Agent({
      getConfig: () => ({ endpoint: 'https://example.invalid/v1', model: 'test', apiKey: 'not-real', dataSharingAccepted: true }),
      fetchImpl: async (_url, req) => {
        const request = JSON.parse(req.body);
        if (request.messages.at(-1).role === 'user') return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'change', type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] }) };
        return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Done after approval.', tool_calls: [] } }] }) };
      },
      invokeTool: async () => { invoked++; return { ok: true }; },
      authorize: {
        isOwnerAuthenticated: () => true,
        requestExactApproval: async (toolName, toolArgs) => { approvedName = toolName; assert.deepEqual(toolArgs, args); return { ok: true }; }
      }
    });
    assert.equal(await agent.reply(`Please ${name}`), 'Done after approval.');
    assert.equal(approvedName, name);
    assert.equal(invoked, 0);
  }
});
