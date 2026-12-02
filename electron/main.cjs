const { app, BrowserWindow, ipcMain, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const initSqlJs = require('sql.js');
const { Agent } = require('./agent.cjs');
const { makeApproval, verifyApproval } = require('./permission-engine.cjs');
const { createFileTools } = require('./file-tools.cjs');
const { normalizeWebsites, createSiteAllowlist } = require('./site-config.cjs');

let appData;
let configFile;
let secretFile;
let memoryFile;
let databaseFile;
let win;
let db;
let agent;
let settings = { provider: 'openai-compatible', endpoint: 'https://api.openai.com/v1', model: '', dataSharingAccepted: false, rememberConversations: false, customWebsites: [] };
let ownerAuthenticated = false; // Fail closed until camera + PAD provider is implemented.
const pending = new Map();
let siteAllowlist = createSiteAllowlist();
let lastCpu = os.cpus().map(c => ({ ...c.times }));

function writeDb() { fs.writeFileSync(databaseFile, Buffer.from(db.export())); }
function audit(kind, detail) {
  if (!db) return;
  db.run('INSERT INTO audit(at, kind, detail) VALUES (?, ?, ?)', [new Date().toISOString(), kind, String(detail).slice(0, 1200)]);
  writeDb();
}
const fileTools = createFileTools({
  roots: () => [path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Documents')],
  trashItem: candidate => shell.trashItem(candidate),
  audit
});
async function readSecret() {
  if (!fs.existsSync(secretFile) || !await safeStorage.isAsyncEncryptionAvailable()) return '';
  try {
    const decrypted = await safeStorage.decryptStringAsync(fs.readFileSync(secretFile));
    return decrypted.result;
  } catch { return ''; }
}
async function saveSecret(value) {
  if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows secure storage is unavailable. GWEN will not save the API key in plain text.');
  if (value) fs.writeFileSync(secretFile, await safeStorage.encryptStringAsync(value));
  else if (fs.existsSync(secretFile)) fs.unlinkSync(secretFile);
}
async function readConversation() {
  if (!settings.rememberConversations || !memoryFile || !fs.existsSync(memoryFile) || !await safeStorage.isAsyncEncryptionAvailable()) return [];
  try {
    const decrypted = await safeStorage.decryptStringAsync(fs.readFileSync(memoryFile));
    const parsed = JSON.parse(decrypted.result);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.length <= 12000).slice(-24);
  } catch { return []; }
}
async function writeConversation(history) {
  if (!settings.rememberConversations || !memoryFile || !await safeStorage.isAsyncEncryptionAvailable()) return;
  const safeHistory = history.filter(m => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string' && m.content.length <= 12000).slice(-24);
  const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(safeHistory));
  fs.writeFileSync(memoryFile, encrypted);
}
function validEndpoint(value) {
  if (typeof value !== 'string' || value.length > 500) throw new Error('Provider URL is invalid.');
  const u = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) throw new Error('Use HTTPS, or HTTP only for a local model running on this computer.');
  if (u.username || u.password || u.search || u.hash) throw new Error('Provider URLs cannot contain credentials, query parameters, or fragments.');
  if (u.pathname.includes('..')) throw new Error('Provider URL path is invalid.');
  return u.toString().replace(/\/$/, '');
}
function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1180, minHeight: 760, backgroundColor: '#05080d',
    title: 'GWEN · Personal Intelligent Desktop Agent', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true }
  });
  win.maximize();
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith('https://')) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (event, url) => {
    if (app.isPackaged || !url.startsWith('http://127.0.0.1:5173/')) event.preventDefault();
  });
  if (app.isPackaged) win.loadFile(path.join(__dirname, '../dist/index.html'));
  else win.loadURL('http://127.0.0.1:5173/');
}

async function systemStatus() {
  const current = os.cpus().map(c => c.times);
  let idle = 0, total = 0;
  for (let i = 0; i < current.length; i++) {
    const old = lastCpu[i] || current[i];
    for (const k of Object.keys(current[i])) { const d = current[i][k] - old[k]; total += d; if (k === 'idle') idle += d; }
  }
  lastCpu = current;
  return { platform: 'Windows', uptimeSeconds: Math.floor(os.uptime()), cpuPercent: total > 0 ? Math.round(100 * (total - idle) / total) : null, memoryTotalBytes: os.totalmem(), memoryFreeBytes: os.freemem(), measuredAt: new Date().toISOString() };
}
function findChrome() {
  const candidates = [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  return candidates.find(candidate => fs.existsSync(candidate));
}
function launchDetached(executable, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
async function openInChrome(url) {
  const chrome = findChrome();
  if (!chrome) { await shell.openExternal(url); return 'default browser'; }
  await launchDetached(chrome, [url]);
  return 'Google Chrome';
}
async function invokeTool(name, args) {
  if (!ownerAuthenticated) throw new Error('Owner authentication is not active.');
  if (name === 'get_system_status') return systemStatus();
  if (name === 'open_browser') {
    const chrome = findChrome();
    if (!chrome) throw new Error('Chrome was not found in its standard Windows install locations.');
    await launchDetached(chrome);
    audit('tool', 'Opened Google Chrome.');
    return { ok: true, opened: 'Google Chrome' };
  }
  if (name === 'open_url') {
    const configured = siteAllowlist.get(args.name);
    if (typeof configured !== 'string' || configured !== args.url) throw new Error('This website is not in the configured allowlist.');
    const browser = await openInChrome(configured);
    audit('tool', `Opened configured site: ${args.name}`);
    return { ok: true, opened: args.name, url: configured, browser };
  }
  if (name === 'search_files') return fileTools.searchFiles(args.query);
  if (name === 'read_text_file') return fileTools.readTextFile(args.path);
  if (name === 'copy_file') return fileTools.copyFile(args.source, args.destination);
  if (name === 'move_file') return fileTools.moveFile(args.source, args.destination);
  if (name === 'rename_file') return fileTools.renameFile(args.path, args.newName);
  if (name === 'delete_file') return fileTools.deleteFile(args.path);
  throw new Error(`The ${name} tool is not connected in this build.`);
}

function requestExactApproval(sender, toolName, args) {
  if (!ownerAuthenticated) return Promise.reject(new Error('Camera owner verification is required.'));
  const descriptor = makeApproval(toolName, args);
  const requestId = require('node:crypto').randomUUID();
  audit('approval_requested', `${descriptor.summary} [${descriptor.token}]`);
  sender.send('gwen:approval', { requestId, risk: descriptor.risk, summary: descriptor.summary, args: descriptor.args, token: descriptor.token });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(requestId); audit('approval_timeout', descriptor.summary); reject(new Error('Approval timed out; no action was performed.')); }, 90000);
    pending.set(requestId, { descriptor, resolve, reject, timer });
  });
}

ipcMain.handle('gwen:get-status', async () => ({ modelConfigured: Boolean(settings.model && settings.dataSharingAccepted && await readSecret()), ownerAuthenticated, authProvider: 'camera authentication not connected', dbReady: Boolean(db) }));
ipcMain.handle('gwen:get-settings', async () => ({ endpoint: settings.endpoint, model: settings.model, provider: settings.provider, dataSharingAccepted: settings.dataSharingAccepted, rememberConversations: settings.rememberConversations, customWebsites: settings.customWebsites, hasApiKey: Boolean(await readSecret()) }));
ipcMain.handle('gwen:get-history', () => ownerAuthenticated ? readConversation() : []);
ipcMain.handle('gwen:clear-history', () => {
  if (memoryFile && fs.existsSync(memoryFile)) fs.unlinkSync(memoryFile);
  if (agent) agent.history = [];
  audit('memory', 'Encrypted conversation memory was erased by the user.');
  return { ok: true };
});
ipcMain.handle('gwen:save-settings', async (_event, input) => {
  try {
    if (!input || typeof input !== 'object') throw new Error('Settings are invalid.');
    const endpoint = validEndpoint(String(input.endpoint || 'https://api.openai.com/v1'));
    const model = String(input.model || '').trim().slice(0, 160);
    const provider = String(input.provider || 'openai-compatible');
    const rememberConversations = input.rememberConversations === true;
    const customWebsites = normalizeWebsites(input.customWebsites || []);
    if (!['openai-compatible'].includes(provider)) throw new Error('Unsupported provider selection.');
    if (typeof input.apiKey === 'string' && input.apiKey.trim()) await saveSecret(input.apiKey.trim());
    settings = { endpoint, model, provider, dataSharingAccepted: input.dataSharingAccepted === true, rememberConversations, customWebsites };
    siteAllowlist = createSiteAllowlist(customWebsites);
    if (!rememberConversations) {
      if (memoryFile && fs.existsSync(memoryFile)) fs.unlinkSync(memoryFile);
      if (agent) agent.history = [];
    }
    fs.mkdirSync(appData, { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify(settings, null, 2), { mode: 0o600 });
    audit('settings', `LLM provider configured: ${provider}; secret stored via OS encryption.`);
    return { ok: true, hasApiKey: Boolean(await readSecret()) };
  } catch (error) { return { ok: false, hasApiKey: Boolean(await readSecret()), error: error.message }; }
});
ipcMain.handle('gwen:chat', async (event, text) => {
  try {
    if (!ownerAuthenticated) throw new Error('GWEN is locked. Camera face verification is not implemented yet; computer tools remain unavailable.');
    const reply = await agent.reply(text);
    audit('assistant', `Handled user request (${String(text).length} characters).`);
    return { ok: true, text: reply };
  } catch (error) { audit('error', error.message); return { ok: false, error: error.message }; }
});
ipcMain.handle('gwen:quick-action', async (_event, action) => {
  try {
    if (!ownerAuthenticated) throw new Error('GWEN is locked. Camera owner verification is required.');
    if (action === 'Chrome') return await invokeTool('open_browser', {});
    if (action === 'YouTube') {
      const url = siteAllowlist.get('YouTube');
      const browser = await openInChrome(url); audit('tool', 'Opened configured site: YouTube');
      return { ok: true, opened: 'YouTube', url, browser };
    }
    if (action === 'Calculator') {
      const calculator = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'calc.exe');
      if (!fs.existsSync(calculator)) throw new Error('Windows Calculator was not found.');
      await launchDetached(calculator); audit('tool', 'Opened Windows Calculator.');
      return { ok: true, opened: 'Windows Calculator' };
    }
    if (action === 'Files') {
      const folder = [path.join(os.homedir(), 'Downloads'), path.join(os.homedir(), 'Documents')].find(p => fs.existsSync(p));
      if (!folder) throw new Error('Neither Downloads nor Documents is available.');
      const error = await shell.openPath(folder);
      if (error) throw new Error(`Could not open File Explorer: ${error}`);
      audit('tool', `Opened File Explorer at ${folder}.`);
      return { ok: true, opened: 'File Explorer', folder };
    }
    throw new Error('That quick action is not available.');
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.on('gwen:approval-response', async (event, input) => {
  const item = input && pending.get(input.requestId);
  if (!item || event.sender !== win?.webContents) return;
  clearTimeout(item.timer); pending.delete(input.requestId);
  if (!ownerAuthenticated || input.approved !== true || !verifyApproval(item.descriptor, input.token)) {
    audit('approval_denied', item.descriptor.summary); item.resolve({ ok: false, cancelled: true, reason: 'Owner cancelled or approval token did not match the exact action.' }); return;
  }
  audit('approval_granted', item.descriptor.summary);
  try { item.resolve(await invokeTool(item.descriptor.toolName, item.descriptor.args)); }
  catch (e) { item.resolve({ ok: false, error: e.message }); }
});

app.whenReady().then(async () => {
  appData = app.getPath('userData');
  configFile = path.join(appData, 'settings.json');
  secretFile = path.join(appData, 'llm-secret.bin');
  memoryFile = path.join(appData, 'conversation-memory.bin');
  databaseFile = path.join(appData, 'gwen.sqlite');
  fs.mkdirSync(appData, { recursive: true });
  if (fs.existsSync(configFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      settings = {
        provider: parsed.provider === 'openai-compatible' ? parsed.provider : 'openai-compatible',
        endpoint: validEndpoint(parsed.endpoint || 'https://api.openai.com/v1'),
        model: typeof parsed.model === 'string' ? parsed.model.trim().slice(0, 160) : '',
        dataSharingAccepted: parsed.dataSharingAccepted === true,
        rememberConversations: parsed.rememberConversations === true,
        customWebsites: normalizeWebsites(parsed.customWebsites || [])
      };
    } catch { settings = { provider: 'openai-compatible', endpoint: 'https://api.openai.com/v1', model: '', dataSharingAccepted: false, rememberConversations: false, customWebsites: [] }; }
  }
  siteAllowlist = createSiteAllowlist(settings.customWebsites);
  const SQL = await initSqlJs({ locateFile: f => path.join(app.getAppPath(), 'node_modules/sql.js/dist', f) });
  db = fs.existsSync(databaseFile) ? new SQL.Database(fs.readFileSync(databaseFile)) : new SQL.Database();
  db.run('CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)');
  db.run('CREATE TABLE IF NOT EXISTS conversation (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL)');
  writeDb();
  agent = new Agent({ getConfig: async () => ({ ...settings, apiKey: await readSecret() }), invokeTool, authorize: { isOwnerAuthenticated: () => ownerAuthenticated, requestExactApproval: (name, args) => requestExactApproval(win.webContents, name, args) }, onProgress: update => win?.webContents?.send('gwen:progress', update), onHistoryChange: async history => { try { await writeConversation(history); } catch (error) { audit('error', `Could not save encrypted conversation memory: ${error.message}`); } } });
  agent.history = await readConversation();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
}).catch(error => { console.error('GWEN startup error', error); app.quit(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
