const crypto = require('node:crypto');

const Risk = Object.freeze({ SAFE: 1, MODIFY: 2, SENSITIVE: 3 });

const policy = Object.freeze({
  get_system_status: { risk: Risk.SAFE, summary: () => 'Read basic system status.' },
  open_browser: { risk: Risk.SAFE, summary: () => 'Open the configured Google Chrome browser.' },
  open_url: { risk: Risk.SAFE, summary: (a) => `Open configured website ${a.name} (${a.url}).` },
  search_files: { risk: Risk.SAFE, summary: (a) => `Search allowed folders for “${a.query}”.` },
  // A read sends file contents to the configured LLM provider, so ask before
  // disclosing a specific local file even though the operation does not modify it.
  read_text_file: { risk: Risk.SENSITIVE, summary: (a) => `Read ${a.path} and include its contents in the configured AI request.` },
  copy_file: { risk: Risk.MODIFY, summary: (a) => `Copy ${a.source} to ${a.destination}.` },
  move_file: { risk: Risk.MODIFY, summary: (a) => `Move ${a.source} to ${a.destination}.` },
  rename_file: { risk: Risk.MODIFY, summary: (a) => `Rename ${a.path} to ${a.newName}.` },
  send_email: { risk: Risk.SENSITIVE, summary: (a) => `Send email to ${a.to} with subject “${a.subject}”.` },
  delete_file: { risk: Risk.SENSITIVE, summary: (a) => `Move ${a.path} to the Windows Recycle Bin.` }
});

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}

function makeApproval(toolName, args) {
  const entry = policy[toolName];
  if (!entry) throw new Error(`Tool is not registered: ${toolName}`);
  const safeArgs = JSON.parse(JSON.stringify(args));
  const descriptor = { toolName, risk: entry.risk, summary: entry.summary(safeArgs), args: safeArgs };
  descriptor.token = crypto.createHash('sha256').update(canonical(descriptor)).digest('hex');
  return Object.freeze(descriptor);
}

function verifyApproval(approval, suppliedToken) {
  if (!approval || typeof suppliedToken !== 'string') return false;
  const recomputed = makeApproval(approval.toolName, approval.args);
  return approval.token === recomputed.token && suppliedToken === approval.token;
}

module.exports = { Risk, policy, makeApproval, verifyApproval };
