const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFileTools } = require('./file-tools.cjs');

test('file tools keep operations inside configured roots, refuse overwrite and verify results', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gwen-filetools-'));
  const documents = path.join(root, 'Documents');
  const downloads = path.join(root, 'Downloads');
  const outside = path.join(root, 'Outside');
  fs.mkdirSync(documents); fs.mkdirSync(downloads); fs.mkdirSync(outside);
  const audit = [];
  const trashed = [];
  const tools = createFileTools({
    roots: [documents, downloads],
    trashItem: async p => { trashed.push(p); fs.unlinkSync(p); },
    audit: (...entry) => audit.push(entry)
  });
  t.after(() => {
    const tempRoot = fs.realpathSync(os.tmpdir());
    const testRoot = fs.realpathSync(root);
    assert.ok(testRoot.startsWith(`${tempRoot}${path.sep}`), 'cleanup target must stay inside the system temp folder');
    fs.rmSync(testRoot, { recursive: true, force: true });
  });

  const source = path.join(documents, 'report.txt');
  fs.writeFileSync(source, 'local test contents', 'utf8');
  fs.writeFileSync(path.join(outside, 'not-allowed.txt'), 'outside data', 'utf8');
  fs.writeFileSync(path.join(outside, 'renamed.txt'), 'outside data', 'utf8');
  const copy = path.join(downloads, 'report-copy.txt');
  assert.equal((await tools.copyFile(source, copy)).verified, true);
  assert.equal(fs.readFileSync(copy, 'utf8'), 'local test contents');
  await assert.rejects(tools.copyFile(source, copy), /will not overwrite/);
  await assert.rejects(tools.copyFile(path.join(outside, 'not-allowed.txt'), path.join(downloads, 'escape.txt')), /outside GWEN/);

  const moved = path.join(downloads, 'moved.txt');
  assert.equal((await tools.moveFile(source, moved)).verified, true);
  assert.equal(fs.existsSync(source), false);
  assert.equal(fs.readFileSync(moved, 'utf8'), 'local test contents');

  assert.equal((await tools.renameFile(moved, 'renamed.txt')).verified, true);
  const renamed = path.join(downloads, 'renamed.txt');
  assert.equal(fs.existsSync(moved), false);
  assert.equal(tools.readTextFile(renamed).text, 'local test contents');
  await assert.rejects(tools.renameFile(renamed, '..\\escape.txt'), /valid new file name/);
  assert.throws(() => tools.readTextFile(path.join(outside, 'renamed.txt')), /outside GWEN/);

  assert.equal((await tools.deleteFile(renamed)).verified, true);
  assert.deepEqual(trashed, [renamed]);
  assert.equal(fs.existsSync(renamed), false);
  assert.equal(tools.searchFiles('report').matches.length, 1);
  assert.ok(audit.length >= 6);
});
