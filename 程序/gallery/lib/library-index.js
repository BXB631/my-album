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

function usage() {
  if (!DatabaseSync || !fs.existsSync(database)) return { bytes: 0, folders: [] };
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout=1500; BEGIN');
    const bytes = fs.statSync(database).size;
    const free = db.prepare('PRAGMA freelist_count').get().freelist_count *
      db.prepare('PRAGMA page_size').get().page_size;
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
    // SQLite pages and secondary indexes are shared. Apportion live bytes by stored data size.
    const rows = tables.has('catalogs') ? db.prepare(`
      SELECT c.root, json_extract(c.header,'$.token') token, json_extract(c.header,'$.total') total,
        octet_length(c.header) + octet_length(c.root) + coalesce((
          SELECT sum(length(payload) + 2*octet_length(id) + octet_length(search)
            + coalesce(octet_length(city),0) + 2*coalesce(octet_length(month),0) + 48)
          FROM assets WHERE library=c.library),0) weight
      FROM catalogs c`).all() : [];
    if (tables.has('libraries')) {
      for (const row of db.prepare('SELECT root,octet_length(snapshot) weight FROM libraries').all()) {
        const existing = rows.find(r=>r.root===row.root);
        if (existing) existing.weight += row.weight;
        else rows.push({...row,token:'legacy'});
      }
    }
    const sum = rows.reduce((n,row)=>n+row.weight,0);
    const folders = rows.map(({root,token,total,weight})=>({
      root,token,total,bytes:Math.round((bytes-free)*weight/Math.max(sum,1))
    })).sort((a,b)=>b.bytes-a.bytes);
    return {bytes,folders};
  } finally { db.close(); }
}

// Keep just the open folder in memory so scrolling cannot immediately recreate its disk index.
function sessionCopy(root, buildDays) {
  const db = new DatabaseSync(':memory:');
  try {
    const assets = require('./asset-index');
    assets.schema(db);
    db.prepare('ATTACH DATABASE ? AS source').run(database);
    db.prepare('INSERT INTO main.catalogs SELECT * FROM source.catalogs WHERE root=?').run(root);
    db.exec(`INSERT INTO main.assets SELECT * FROM source.assets WHERE library IN (SELECT library FROM main.catalogs);
      DETACH DATABASE source`);
    const catalog = assets.open(db,root,buildDays);
    catalog.transient = true;
    return catalog;
  } catch (e) { db.close(); throw e; }
}

function remove(root, token, buildDays) {
  const stale = () => Object.assign(new Error('索引已变化，请刷新后重试。'), {status:409});
  if (!DatabaseSync || !fs.existsSync(database)) throw stale();
  const db = new DatabaseSync(database);
  let copy;
  try {
    db.exec('PRAGMA busy_timeout=500; BEGIN IMMEDIATE');
    const row = db.prepare("SELECT 1 FROM sqlite_master WHERE name='catalogs'").get() &&
      db.prepare("SELECT library,json_extract(header,'$.token') token FROM catalogs WHERE root=?").get(root);
    if (row) {
      if (row.token !== token) throw stale();
      if (buildDays) copy = sessionCopy(root,buildDays);
      db.prepare('DELETE FROM assets WHERE library=?').run(row.library);
      db.prepare('DELETE FROM catalogs WHERE library=?').run(row.library);
    }
    const legacyRows = db.prepare('DELETE FROM libraries WHERE root=?').run(root).changes;
    if (!row && (!legacyRows || token!=='legacy')) throw stale();
    db.exec('COMMIT');
    let compacted = true;
    try { db.exec('VACUUM'); } catch { compacted = false; }
    return {copy,compacted};
  } catch (e) {
    copy?.close();
    if (e.errcode===5) throw Object.assign(new Error('索引正在使用，请稍后再试。'),{status:409});
    throw e;
  } finally { db.close(); }
}

module.exports = { load, save, indexPath, open, usage, remove };
