const fs = require('node:fs/promises');
const { convertHeic } = require('./heic-pool');

// 同一文件的缩略图和大图共享带 ICC 的中间 JPEG。只留最近看过的少量文件。
const limit = 48 * 1024 * 1024;
const recent = new Map();
const pending = new Map();
let bytes = 0;

function remove(key) {
  const entry = recent.get(key);
  clearTimeout(entry.timer);
  bytes -= entry.jpeg.length;
  recent.delete(key);
}

function remember(key, jpeg) {
  if (jpeg.length > limit) return;
  while (bytes + jpeg.length > limit || recent.size >= 24) {
    remove(recent.keys().next().value);
  }
  const timer = setTimeout(() => remove(key), 30000);
  timer.unref();
  recent.set(key, { jpeg, timer });
  bytes += jpeg.length;
}

function heicSource(item, priority) {
  const key = item.cacheSignature;
  const entry = recent.get(key);
  if (entry) {
    recent.delete(key);
    recent.set(key, entry);
    return entry.jpeg;
  }
  if (pending.has(key)) return pending.get(key);
  const job = fs.readFile(item.absolutePath)
    .then(buffer => convertHeic(buffer, 0.92, priority))
    .then(jpeg => {
      if (pending.get(key) === job) remember(key, jpeg);
      return jpeg;
    })
    .finally(() => {
      if (pending.get(key) === job) pending.delete(key);
    });
  pending.set(key, job);
  return job;
}

function clearHeicSources() {
  pending.clear();
  for (const key of recent.keys()) remove(key);
}

module.exports = { heicSource, clearHeicSources };
