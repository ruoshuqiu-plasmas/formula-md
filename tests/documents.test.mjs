import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { snapshot, replaceDocument, DraftStore, validateContent, linkTarget } = require('../src/documents');
const { canReuse, textChange } = require('../src/renderer/preview');

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'formula-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, '示例.md');
  await fs.writeFile(file, '初始值', { mode: 0o640 });
  return { dir, file };
}

test('replacement rejects a stale version even with same size and restored timestamp', async (t) => {
  const { dir, file } = await temp(t);
  const before = await snapshot(file);
  await fs.writeFile(file, '已变化');
  await fs.utimes(file, before.stats.atime, before.stats.mtime);
  await assert.rejects(replaceDocument(file, '不覆盖', before), /改变/);
  assert.equal(await fs.readFile(file, 'utf8'), '已变化');
  assert.deepEqual(await fs.readdir(dir), [path.basename(file)]);
});

test('atomic replacement preserves symlinks, modes and macOS extended attributes', { skip: process.platform === 'win32' }, async (t) => {
  const { dir, file } = await temp(t);
  const link = path.join(dir, 'link.md');
  await fs.symlink(file, link);
  if (process.platform === 'darwin') execFileSync('/usr/bin/xattr', ['-w', 'com.formulamd.qa', 'ok', file]);
  const before = await snapshot(link);
  const saved = await replaceDocument(link, '编辑后', before);
  assert.equal((await fs.lstat(link)).isSymbolicLink(), true);
  assert.equal(await fs.readFile(file, 'utf8'), '编辑后');
  assert.equal(saved.stats.mode, before.stats.mode);
  assert.notEqual(saved.document.version, before.document.version);
  if (process.platform === 'darwin') {
    assert.equal(execFileSync('/usr/bin/xattr', ['-p', 'com.formulamd.qa', file], { encoding: 'utf8' }).trim(), 'ok');
  }
  await fs.chmod(file, 0o400);
  if (process.getuid() !== 0) await assert.rejects(replaceDocument(link, '更改', await snapshot(link)), /EACCES|EPERM/);
});

test('protect hard links and limit document types and byte size', async (t) => {
  const { dir, file } = await temp(t);
  const alias = path.join(dir, 'alias.md');
  await fs.link(file, alias);
  await assert.rejects(replaceDocument(file, '更改', await snapshot(file)), /硬链接/);
  await assert.rejects(snapshot(file + '.exe'), /Markdown/);
  assert.throws(() => validateContent('测'.repeat(7 * 1024 * 1024)), /20 MB/);
});

test('draft recovery is private, ordered, durable across restarts and independent from the original', async (t) => {
  const { dir, file } = await temp(t);
  const drafts = new DraftStore(dir);
  const version = (await snapshot(file)).document.version;
  await Promise.all(['首', '第二', '最后'].map((content) => drafts.update(file, { content, version })));
  const recovered = await new DraftStore(dir).recover();
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].content, '最后');
  assert.equal(recovered[0].version, version);
  if (process.platform !== 'win32') assert.equal((await fs.stat(drafts.file(file))).mode & 0o777, 0o600);
  assert.equal(await fs.readFile(file, 'utf8'), '初始值');
  await Promise.all([drafts.update(file, { content: '保存期间', version }), drafts.update(file, null)]);
  assert.deepEqual(await drafts.recover(), []);
});

test('relative Markdown links resolve with fragment and reject protocols, drives, shares and unrelated files', () => {
  const doc = path.resolve('a', 'b.md');
  assert.deepEqual(linkTarget(doc, '../%E5%9B%BE%20%231.mkd#%E8%AF%B4%E6%98%8E'), {
    path: path.resolve('图 #1.mkd'), fragment: '说明'
  });
  for (const invalid of ['x.txt', '/absolute.md', 'a.md?b.md', 'https://host/x.md', 'file:abc.md',
    'C%3A/a.md', '%2F%2Fshare/a.md', '%5C%5Chost/a.md', '%00.md', 'javascript:a.md', 'bad%xx.md']) {
    assert.throws(() => linkTarget(doc, invalid), invalid);
  }
});

test('incremental candidates exclude global math state, images and structural edits', () => {
  assert.deepEqual(textChange('甲乙', '甲连乙'), { start: 1, end: 1, insert: '连' });
  assert.ok(textChange('复核ABC', '复核123'));
  assert.ok(canReuse('这段有 $x_i$。'));
  for (const item of ['#', '\n', '$', '*', '&', '<', '[', '\\']) assert.equal(textChange('甲', '甲' + item), null);
  for (const source of ['\\tag{a}', '\\newcommand{\\a}{1}', '\\gdef', '\\let', '\\eqref{x}', '\\label{x}',
    '\\begin{equation}', '![图](a)', '<img src="a">', 'a'.repeat(262145)]) assert.equal(canReuse(source), false);
});
