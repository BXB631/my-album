'use strict';

const { open } = require('node:fs/promises');

const identifierKey = 'com.apple.quicktime.content.identifier';
const codecs = new Map([['hvc1', 'hevc'], ['hev1', 'hevc'], ['avc1', 'h264'], ['avc3', 'h264']]);

// Validate each atom against its parent, including extended lengths. Never load mdat.
function header(buf, at, remaining) {
  let size = buf.readUInt32BE(at);
  const type = buf.toString('latin1', at + 4, at + 8);
  const bytes = size === 1 ? 16 : 8;
  if (size === 1) size = Number(buf.readBigUInt64BE(at + 8));
  else if (!size) size = remaining;
  if (size < bytes || size > remaining) throw Error('Invalid media box size');
  return { type, bytes, size };
}

function* boxes(buf, at = 0) {
  for (let n = 0; at < buf.length; n++) {
    if (n >= 1024) throw Error('Too many media boxes');
    const { type, bytes, size } = header(buf, at, buf.length - at);
    yield { type, index: buf.readUInt32BE(at + 4), data: buf.subarray(at + bytes, at + size) };
    at += size;
  }
}

function child(buf, type) {
  for (const box of boxes(buf)) if (box.type === type) return box.data;
}

// A HEIC can contain many tiles, thumbnails and depth maps. Only the properties
// associated with the primary item describe its displayed size.
function primarySize(prefix) {
  if (prefix.toString('latin1', 4, 12) !== 'ftypheic') return;
  const meta = child(prefix, 'meta').subarray(4);
  const primary = child(meta, 'pitm');
  const props = child(meta, 'iprp');
  const associations = child(props, 'ipma');
  // Handle the common 16-bit item IDs and 7-bit property indices only.
  if (primary.readUInt32BE(0) !== 0 || associations.readUInt32BE(0) !== 0) return;
  const id = primary.readUInt16BE(4);
  const count = associations.readUInt32BE(4);
  let at = 8;
  for (let i = 0; i < count; i++) {
    const item = associations.readUInt16BE(at);
    const length = associations.readUInt8(at + 2);
    at += 3;
    if (item !== id) {
      at += length;
      continue;
    }
    const properties = [...boxes(child(props, 'ipco'))];
    let width, height, rotate = false;
    for (let j = 0; j < length; j++) {
      const index = associations.readUInt8(at + j) & 127;
      const prop = properties[index - 1];
      if (!prop || prop.type === 'clap') return; // Let sharp handle cropping.
      if (prop.type === 'ispe') {
        width = prop.data.readUInt32BE(4);
        height = prop.data.readUInt32BE(8);
      }
      if (prop.type === 'irot') rotate = Boolean(prop.data.readUInt8(0) & 1);
    }
    if (!width || !height || width > 65535 || height > 65535) return;
    return rotate ? { width: height, height: width } : { width, height };
  }
}

function heicSize(prefix) {
  try { return primarySize(prefix); }
  catch { return undefined; } // Incomplete header, use the full file.
}

function duration(mvhd) {
  const version = mvhd[0];
  if (version !== 0 && version !== 1) return;
  const at = version ? 20 : 12;
  const scale = mvhd.readUInt32BE(at);
  const ticks = version ? Number(mvhd.readBigUInt64BE(at + 4)) : mvhd.readUInt32BE(at + 4);
  if (scale && Number.isSafeInteger(ticks) && (version || ticks !== 0xffffffff)) return ticks / scale;
}

// QuickTime stores key names and values in separate lists, joined by a one-based index.
// Other UUIDs in the movie may refer to unrelated assets.
function contentIdentifiers(movie) {
  if (!movie.includes(identifierKey)) return [];
  const meta = child(movie, 'meta');
  if (!meta) return;
  const fields = meta.readUInt32BE(0) === 0 ? meta.subarray(4) : meta;
  const keys = child(fields, 'keys');
  const values = child(fields, 'ilst');
  if (!keys || !values) return;
  let index = 0;
  for (const key of boxes(keys, 8)) {
    index++;
    if (key.type !== 'mdta' || key.data.toString('utf8').replace(/\0+$/, '') !== identifierKey) continue;
    for (const value of boxes(values)) {
      if (value.index !== index) continue;
      const data = child(value.data, 'data');
      const id = data?.toString('utf8', 8).replace(/\0+$/, '');
      if (/^[0-9A-Za-z_-]{16,64}$/.test(id || '')) return [id.toLowerCase()];
    }
  }
}

function parseMovie(movie) {
  let seconds, video;
  for (const {type, data} of boxes(movie)) {
    if (type === 'mvex') return; // Fragmented movie, use the full probe.
    if (type === 'mvhd') seconds = duration(data);
    if (type !== 'trak') continue;
    const media = child(data, 'mdia');
    const handler = child(media, 'hdlr');
    if (!handler || handler.length < 12) return;
    if (handler.toString('latin1', 8, 12) !== 'vide') continue;
    if (video) return;
    const table = child(child(media, 'minf'), 'stbl');
    const descriptions = child(table, 'stsd');
    if (descriptions.readUInt32BE(4) !== 1) return;
    const sample = boxes(descriptions, 8).next().value;
    const codec = codecs.get(sample?.type);
    if (!codec || sample.data.length < 78) return;
    const width = sample.data.readUInt16BE(24);
    const height = sample.data.readUInt16BE(26);
    if (!width || !height) return;
    video = { codec, width, height };
  }
  if (!video || !(seconds > 0)) return;
  const ids = contentIdentifiers(movie);
  if (!ids) return;
  // Match the centisecond precision of the existing FFmpeg log parser.
  const centiseconds = Math.round(Math.round(seconds * 1e6) / 10000);
  return { codec: video.codec, duration: Math.floor(centiseconds / 6000) * 60 + (centiseconds % 6000) / 100,
    width: video.width, height: video.height, contentIdentifiers: ids,
    needsTranscode: video.codec === 'hevc' };
}

async function readMovie(item, durationOnly = false) {
  const file = await open(item.absolutePath, 'r');
  try {
    const buf = Buffer.alloc(48);
    let offset = 0;
    let end = item.size;
    let inMovie = false;
    for (let n = 0; n < 128 && offset + 8 <= end; n++) {
      const { bytesRead } = await file.read(buf, 0, buf.length, offset);
      if (bytesRead < 8) break;
      const block = buf.subarray(0, bytesRead);
      const {type, bytes, size} = header(block, 0, end - offset);
      if (!inMovie && type === 'moov') {
        if (!durationOnly) {
          if (size > 4 * 1024 * 1024) return;
          const movie = Buffer.allocUnsafe(size - bytes);
          const read = await file.read(movie, 0, movie.length, offset + bytes);
          if (read.bytesRead === movie.length) return parseMovie(movie);
          return;
        }
        inMovie = true;
        end = offset + size;
        offset += bytes;
      } else if (inMovie && type === 'mvhd') {
        return duration(block.subarray(bytes, size));
      } else offset += size;
    }
  } finally {
    await file.close();
  }
}

// Unsupported codecs, unusual layouts and short reads all use the existing fallback.
module.exports = {
  heicSize,
  readMovie: (item, durationOnly) => readMovie(item, durationOnly).catch(() => undefined),
};
