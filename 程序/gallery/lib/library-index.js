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

async function save(snapshot, check) {
  const { root } = snapshot;
  const file = indexPath(root);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  if (DatabaseSync) {
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS libraries (root TEXT PRIMARY KEY, snapshot TEXT NOT NULL)');
      await require('./asset-index').save(db,snapshot,check);
    } finally { db.close(); }
  } else {
    const tmp = file + '.' + crypto.randomUUID() + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(snapshot));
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
  return snapshot;
}

function open(root,buildDays) {
  if (!DatabaseSync || !fs.existsSync(database)) return null;
  const db = new DatabaseSync(database,{readOnly:true});
  let catalog;
  try {
    catalog = require('./asset-index').open(db,root,buildDays);
    return catalog;
  } finally {
    if (!catalog) db.close();
  }
}

module.exports = { load, save, indexPath, open };
