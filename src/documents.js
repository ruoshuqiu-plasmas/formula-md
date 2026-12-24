const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const MARKDOWN_EXTENSIONS = new Set(['.md', '.markdown', '.mdown', '.mkd', '.txt']);
const MAX_FILE_SIZE = 20 * 1024 * 1024;
const digest = (value) => createHash('sha256').update(value).digest('hex');

function documentPath(value) {
  if (typeof value !== 'string' || !value || value.includes('\0')) throw new Error('文档路径无效。');
  const resolved = path.resolve(value);
  if (!MARKDOWN_EXTENSIONS.has(path.extname(resolved).toLowerCase())) throw new Error('请选择 Markdown 或纯文本文件。');
  return resolved;
}

function linkTarget(source, href) {
  if (typeof href !== 'string') throw new Error('无效的文档链接。');
  const [relative, ...hash] = href.split('#');
  const decoded = decodeURIComponent(relative);
  if (!decoded || /[:?\x00-\x1f]|^[\\/]/.test(decoded) || !/\.(?:md|markdown|mdown|mkd)$/i.test(decoded)) {
    throw new Error('仅支持相对 Markdown 文档链接。');
  }
  return {
    path: documentPath(path.resolve(path.dirname(documentPath(source)), decoded)),
    fragment: decodeURIComponent(hash.join('#'))
  };
}

function validateContent(content) {
  if (typeof content !== 'string') throw new Error('文档内容无效。');
  if (Buffer.byteLength(content) > MAX_FILE_SIZE) throw new Error('文档超过 20 MB，无法安全保存。');
}

function sameFileVersion(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.size === b.size &&
    a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

// Read through one handle. Reject files replaced or enlarged during the read.
async function snapshot(filePath) {
  const resolved = documentPath(filePath);
  const target = await fs.realpath(resolved);
  const before = await fs.stat(target);
  if (!before.isFile()) throw new Error('所选路径不是文件。');
  if (before.size > MAX_FILE_SIZE) throw new Error('文件超过 20 MB，无法安全打开。');
  const handle = await fs.open(target, 'r');
  try {
    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const stats = await handle.stat();
    if (offset !== before.size || !sameFileVersion(stats, before) || !sameFileVersion(stats, await fs.stat(resolved))) {
      throw new Error('磁盘文件正在改变，请重试。');
    }
    const version = digest(JSON.stringify([target, stats.dev, stats.ino, stats.mtimeMs, stats.ctimeMs, digest(bytes)]));
    const content = bytes.toString('utf8').replace(/^\uFEFF/, '');
    return { target, stats, document: { path: resolved, name: path.basename(resolved), content, version,
      size: stats.size, modifiedAt: stats.mtimeMs } };
  } finally { await handle.close(); }
}

async function writeTemporary(target, content, original) {
  const temp = path.join(path.dirname(target), `.formula-md-${randomUUID()}.tmp`);
  const handle = await fs.open(temp, 'wx', 0o600);
  try {
    try {
      // Preserve macOS extended attributes and ACLs along with the mode.
      if (original && process.platform === 'darwin') {
        await promisify(execFile)('/bin/cp', ['-p', target, temp]);
        await handle.truncate(0);
      }
      await handle.writeFile(content);
      if (original && process.platform !== 'win32') {
        const current = await handle.stat();
        if (current.uid !== original.uid || current.gid !== original.gid) await handle.chown(original.uid, original.gid);
        await handle.chmod(original.mode & 0o777);
      }
      await handle.sync();
      if (!sameFileVersion(await handle.stat(), await fs.stat(temp))) throw new Error('暂存文件已改变。');
    } finally { await handle.close(); }
    return temp;
  } catch (error) {
    await fs.unlink(temp).catch(() => {});
    throw error;
  }
}

async function replaceDocument(filePath, content, baseline) {
  validateContent(content);
  const { target, stats, document } = baseline;
  documentPath(target);
  if (stats.nlink !== 1) throw new Error('文件有多个硬链接，请另存副本。');
  await fs.access(target, constants.W_OK);
  const temp = await writeTemporary(target, content, stats);
  try {
    const latest = await snapshot(filePath);
    if (latest.document.version !== document.version || latest.target !== target) {
      throw new Error('确认后磁盘文件再次改变，已停止保存。请重试。');
    }
    await fs.rename(temp, target);
  } finally { await fs.unlink(temp).catch(() => {}); }
  const saved = await snapshot(filePath);
  if (saved.document.content !== content || target !== saved.target) throw new Error('保存期间文件又发生了变化，草稿已保留。');
  return saved;
}

// One private, ordered journal per document. Only the current and most recent
// pending write need to survive a burst of edits.
class DraftStore {
  constructor(root) {
    this.root = path.join(root, 'drafts');
    this.pending = new Map();
  }
  file(filePath) { return path.join(this.root, `${digest(documentPath(filePath))}.json`); }
  update(filePath, draft) {
    const file = this.file(filePath);
    if (draft) validateContent(draft.content);
    const prior = this.pending.get(file);
    const task = (prior || Promise.resolve()).catch(() => {}).then(async () => {
      if (this.pending.get(file) !== task) return;
      if (!draft) return fs.rm(file, { force: true });
      await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
      const temp = await writeTemporary(file, JSON.stringify({
        path: filePath, content: draft.content, version: draft.version, time: Date.now()
      }));
      try { await fs.rename(temp, file); }
      finally { await fs.unlink(temp).catch(() => {}); }
    }).finally(() => { if (this.pending.get(file) === task) this.pending.delete(file); });
    this.pending.set(file, task);
    return task;
  }
  async recover() {
    await Promise.allSettled([...this.pending.values()]);
    const files = await fs.readdir(this.root).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const drafts = [];
    for (const name of files) {
      if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
      const file = path.join(this.root, name);
      try {
        const draft = JSON.parse(await fs.readFile(file, 'utf8'));
        if (file !== this.file(draft.path) || !path.isAbsolute(draft.path)) throw new Error('草稿路径无效。');
        validateContent(draft.content);
        drafts.push(draft);
      } catch (error) {
        console.error('无法读取草稿，已保留原文件。', error.message);
      }
    }
    return drafts;
  }
}

module.exports = { MARKDOWN_EXTENSIONS, documentPath, linkTarget, validateContent, sameFileVersion,
  snapshot, replaceDocument, DraftStore };
