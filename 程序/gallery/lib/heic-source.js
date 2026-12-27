const fs = require('node:fs/promises');
const { convertHeic } = require('./heic-pool');

const limit = 48 * 1024 * 1024;
const recent = new Map();
const MediaJobs = require('./media-jobs');
const pending = new MediaJobs(3);
let generation = 0;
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

function heicSource(item, priority, signal) {
  const key = item.cacheSignature;
  const entry = recent.get(key);
  if (entry) {
    recent.delete(key);
    recent.set(key, entry);
    return entry.jpeg;
  }
  return pending.request(key, signal, async active => {
    const version = generation;
    const buffer = await fs.readFile(item.absolutePath, {signal:active});
    active.throwIfAborted();
    // Some exports keep the HEIC name after converting to JPEG. Pass the
    // original JPEG through so sharp can apply its EXIF orientation and ICC.
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const jpeg = isJpeg ? buffer : await convertHeic(buffer, 0.92, priority);
    active.throwIfAborted();
    if (version === generation) remember(key, jpeg);
    return jpeg;
  });
}

function clearHeicSources() {
  generation++;
  for (const key of recent.keys()) remove(key);
}

module.exports = { heicSource, clearHeicSources };
