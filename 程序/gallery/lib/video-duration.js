const { open } = require('node:fs/promises');

// Skip mdat even when the movie header is at the end of a large recording.
async function movieDuration(item) {
  const file = await open(item.absolutePath, 'r');
  try {
    const buf = Buffer.alloc(48);
    let offset = 0;
    let end = item.size;
    let inMovie = false;
    for (let n = 0; n < 128 && offset + 8 <= end; n++) {
      const { bytesRead } = await file.read(buf, 0, buf.length, offset);
      if (bytesRead < 8) break;
      const type = buf.toString('latin1', 4, 8);
      let size = buf.readUInt32BE(0);
      const header = size === 1 ? 16 : 8;
      if (bytesRead < header) break;
      if (size === 1) size = Number(buf.readBigUInt64BE(8));
      else if (!size) size = end - offset;
      if (size < header || size > end - offset) break;
      if (!inMovie && type === 'moov') {
        inMovie = true;
        end = offset + size;
        offset += header;
      } else if (inMovie && type === 'mvhd') {
        const version = buf[header];
        if (version > 1 || Math.min(size, bytesRead) < header + (version ? 32 : 20)) break;
        const at = header + (version ? 20 : 12);
        const scale = buf.readUInt32BE(at);
        const ticks = version ? Number(buf.readBigUInt64BE(at + 4)) : buf.readUInt32BE(at + 4);
        if (!scale || !Number.isSafeInteger(ticks) || (!version && ticks === 0xffffffff)) break;
        return ticks / scale;
      } else offset += size;
    }
  } finally {
    await file.close();
  }
}

const readings = new WeakMap();
let fallback = Promise.resolve();
async function readDuration(item) {
  if (/^(mp4|m4v|mov)$/i.test(item.extension)) {
    const seconds = await movieDuration(item);
    if (seconds > 0) return seconds;
  }
  const probe = () => require('./media').probeVideoWithFfmpeg(item.absolutePath);
  fallback = fallback.then(probe, probe);
  return (await fallback)?.duration || null;
}

module.exports = function duration(item) {
  if (item.duration > 0) return item.duration;
  if (!readings.has(item)) {
    readings.set(item, readDuration(item).then(seconds => {
      if (seconds > 0) item.duration = seconds;
      return seconds;
    }).catch(() => null));
  }
  return readings.get(item);
};
