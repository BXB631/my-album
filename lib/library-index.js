// 每个图库一份独立的快照，事务提交前仍能读到上次完整扫描的结果。
// 不支持 node:sqlite 的旧版 Node 使用按路径分开的 JSON。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DATA_DIR } = require('./app-paths');

let DatabaseSync;
try {
  ({ DatabaseSync } = require('node:sqlite'));
} catch (error) {
  if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error;
}

const database = path.join(DATA_DIR, 'libraries.sqlite');
const legacy = path.join(DATA_DIR, 'library-index.json');

function indexPath(root) {
  if (DatabaseSync) return database;
  const key = crypto.createHash('sha256').update(root).digest('hex');
  return path.join(DATA_DIR, 'libraries', key + '.json');
}

function withDatabase(action) {
  const db = new DatabaseSync(database);
  try {
    db.exec('CREATE TABLE IF NOT EXISTS libraries (root TEXT PRIMARY KEY, snapshot TEXT NOT NULL)');
    return action(db);
  } finally {
    db.close();
  }
}

async function save(snapshot) {
  const { root } = snapshot;
  const file = indexPath(root);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const json = JSON.stringify(snapshot);
  if (DatabaseSync) {
    withDatabase(db => db.prepare('INSERT OR REPLACE INTO libraries VALUES (?, ?)').run(root, json));
  } else {
    const tmp = file + '.' + crypto.randomUUID() + '.tmp';
    await fs.promises.writeFile(tmp, json);
    await fs.promises.rename(tmp, file);
  }
}

async function load(root) {
  const file = indexPath(root);
  if (fs.existsSync(file)) {
    const raw = DatabaseSync
      ? withDatabase(db => db.prepare('SELECT snapshot FROM libraries WHERE root = ?').get(root)?.snapshot)
      : await fs.promises.readFile(file, 'utf8');
    if (raw) return JSON.parse(raw);
  }
  if (!fs.existsSync(legacy)) return null;
  const snapshot = JSON.parse(await fs.promises.readFile(legacy, 'utf8'));
  if (snapshot.root !== root) return null;
  // 保留 2.0 的原文件，以便旧版本继续使用。
  await save(snapshot).catch(error => console.warn('迁移旧索引失败', error.message));
  return snapshot;
}

module.exports = { load, save, indexPath };
