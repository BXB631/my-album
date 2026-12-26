'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { DATA_DIR, CACHE_DIR } = require('./app-paths');

const MiB = 1024 * 1024;
const choices = [256, 512, 1024, 2048, 5120];
const preference = path.join(DATA_DIR, 'cache-limit.json');
const groups = ['thumbnails', 'previews', 'videos'];
const owned = { thumbnails: /^[\da-f]{40}\.jpg$/, previews: /^[\da-f]{40}\.jpg$/, videos: /^[\da-f]{40}\.mp4$/ };
const readers = new Map();
const shares = {thumbnails:0.70, previews:0.10, videos:0.20};
const touches = new Map();
const touchInterval = 30 * 60 * 1000;
let jobs = Promise.resolve();
let estimate = 0;
let limit = 1024;
let timer;
let dirty = 0;
let lastCheck = 0;

function exclusive(action) {
  const result = jobs.then(action);
  jobs = result.catch(() => {});
  return result;
}

async function entries(dir) {
  try {
    const info = await fs.lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) return [];
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function readLimit() {
  try {
    const n = JSON.parse(await fs.readFile(preference, 'utf8')).limit;
    if (choices.includes(n)) return n;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('缓存设置读取失败', error.message);
  }
  return 1024;
}

async function inventory() {
  const files = [];
  for (const group of groups) {
    const dir = path.join(CACHE_DIR, group);
    const names = (await entries(dir)).filter(e => e.isFile() && owned[group].test(e.name));
    for (let i = 0; i < names.length; i += 24) {
      await Promise.all(names.slice(i, i + 24).map(async entry => {
        const file = path.join(dir, entry.name);
        const st = await fs.lstat(file).catch(() => null);
        if (st?.isFile()) files.push({ file, group, bytes: st.size, used: Math.max(st.mtimeMs, touches.get(file) || 0) });
      }));
    }
  }
  return files;
}

function totals(files) {
  const result = { limit, bytes: 0, files: 0 };
  for (const group of groups) result[group] = { bytes: 0, files: 0 };
  for (const item of files) {
    for (const row of [result, result[item.group]]) {
      row.bytes += item.bytes;
      row.files++;
    }
  }
  return result;
}

// No category is trimmed until the combined size exceeds the limit.
function* evictionOrder(files, target) {
  const usage = totals(files);
  const buckets = groups.map(group => ({
    group, goal: target * shares[group],
    items: files.filter(f => f.group === group).sort((a,b) => b.used - a.used)
  }));
  for (;;) {
    let selected;
    for (const bucket of buckets) {
      if (!bucket.items.length) continue;
      const ratio = usage[bucket.group].bytes / bucket.goal;
      if (!selected || ratio > selected.ratio) selected = { bucket, ratio };
    }
    if (!selected) return;
    const victim = selected.bucket.items.pop();
    yield victim;
    if (victim.removed) usage[victim.group].bytes -= victim.bytes;
  }
}

async function collect(kind) {
  limit = await readLimit();
  const before = dirty;
  const files = await inventory();
  let bytes = totals(files).bytes;
  const target = limit * MiB;
  const trim = !kind && bytes > target;
  let skipped = 0;
  if (kind || trim) {
    for (const item of trim ? evictionOrder(files, target * 0.92) : files) {
      if (trim && bytes <= target * 0.92) break;
      if (kind && kind !== 'all' && kind !== item.group) continue;
      if (readers.has(item.file)) { skipped++; continue; }
      try {
        await fs.unlink(item.file);
      } catch (error) {
        if (error.code !== 'ENOENT') { skipped++; continue; }
      }
      bytes -= item.bytes;
      touches.delete(item.file);
      item.removed = true;
    }
  }
  estimate = bytes + dirty - before;
  lastCheck = Date.now();
  return { ...totals(files.filter(f => !f.removed)), skipped };
}

function schedule() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    exclusive(() => collect()).catch(e => console.warn('缓存检查失败', e.message));
  }, 800);
  timer.unref();
}

async function written(file) {
  const st = await fs.stat(file).catch(() => null);
  if (!st) return;
  dirty += st.size;
  estimate += st.size;
  if (estimate > limit * MiB || Date.now() - lastCheck > 15 * 60000) schedule();
}

function send(res, file) {
  if (res.destroyed) return;
  readers.set(file, (readers.get(file) || 0) + 1);
  res.once('close', () => {
    const count = readers.get(file) - 1;
    if (count) readers.set(file, count);
    else readers.delete(file);
    if (estimate > limit * MiB) schedule();
  });
  res.sendFile(file, { headers: { 'Cache-Control': 'no-store' } });
}

// Only derived files enter this path. Original media is never touched.
async function lookup(file) {
  let stat;
  try { stat = await fs.lstat(file); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile() || !stat.size) return null;
  const now = Date.now();
  touches.delete(file);
  if (touches.size >= 4096) touches.delete(touches.keys().next().value);
  touches.set(file, now);
  if (now - stat.mtimeMs > touchInterval) {
    const date = new Date(now);
    fs.utimes(file, date, date).catch(() => {});
  }
  return file;
}

function setLimit(n) {
  if (!choices.includes(n)) throw Object.assign(new Error('无效的容量'), {status:400});
  return exclusive(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tmp = preference + '.' + process.pid + '.tmp';
    await fs.writeFile(tmp, JSON.stringify({ limit:n }));
    await fs.rename(tmp, preference);
    return collect();
  });
}

function clear(kind) {
  if (!groups.includes(kind) && kind !== 'all') throw Object.assign(new Error('无效的缓存类别'), {status:400});
  return exclusive(() => collect(kind));
}

module.exports = { clear, setLimit, lookup, written, send, schedule, info: () => exclusive(() => collect()) };
