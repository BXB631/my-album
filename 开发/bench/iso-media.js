'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { heicSize, readMovie } = require('../../程序/gallery/lib/iso-media');
const duration = require('../../程序/gallery/lib/video-duration');

function word(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value);
  return b;
}
function box(type, ...parts) {
  const data = Buffer.concat(parts);
  return Buffer.concat([word(data.length + 8), Buffer.from(type), data]);
}

const extents = (w, h) => box('ispe', word(0), word(w), word(h));
function photo(transform) {
  const props = box('ipco', extents(512, 512), extents(4032, 3024), transform);
  const items = box('ipma', word(0), word(2), Buffer.from([0,1,1,1, 0,9,2,2,131]));
  return Buffer.concat([
    box('ftyp', Buffer.from('heic')),
    box('meta', word(0), box('pitm', word(0), Buffer.from([0,9])), box('iprp', props, items)),
  ]);
}
const portrait = photo(box('irot', Buffer.from([3])));
assert.deepEqual(heicSize(portrait), {width:3024,height:4032});
assert.deepEqual(heicSize(photo(box('irot', Buffer.from([2])))), {width:4032,height:3024});
assert.equal(heicSize(photo(box('clap'))), undefined);
for (let n = 0; n < portrait.length; n++) assert.equal(heicSize(portrait.subarray(0,n)), undefined);

function track(codec) {
  const sample = Buffer.alloc(78);
  sample.writeUInt16BE(1920, 24);
  sample.writeUInt16BE(1080, 26);
  const stsd = box('stsd', word(0), word(1), box(codec, sample));
  const handler = box('hdlr', Buffer.alloc(8), Buffer.from('vide'));
  return box('trak', box('mdia', handler, box('minf', box('stbl', stsd))));
}
const mvhd = box('mvhd', Buffer.alloc(12), word(1000), word(2445));
const key = box('mdta', Buffer.from('com.apple.quicktime.content.identifier'));
const id = '11111111-2222-3333-4444-ABCDEF987654';
const keys = box('keys', word(0), word(2), box('mdta', Buffer.from('other')), key);
const values = box('ilst', box(word(1), box('data', Buffer.alloc(8), Buffer.from('unrelated'))),
  box(word(2), box('data', Buffer.alloc(8), Buffer.from(id))));
const meta = box('meta', keys, values);
async function main() {
  const dir = fs.mkdtempSync(path.join(__dirname, 'iso-test-'));
  const absolutePath = path.join(dir, 'sample.mov');
  function write(...parts) {
    const data = Buffer.concat(parts);
    fs.writeFileSync(absolutePath, data);
    return {absolutePath,size:data.length,extension:'MOV'};
  }
  try {
    const mdat = Buffer.concat([word(1), Buffer.from('mdat'), word(0), word(48), Buffer.alloc(32)]);
    const item = write(mdat, box('moov', mvhd, track('hvc1'), meta));
    assert.equal(await duration(item), 2.445);
    assert.deepEqual(await readMovie(item), {codec:'hevc',duration:2.45,width:1920,height:1080,
      contentIdentifiers:[id.toLowerCase()],needsTranscode:true});
    const plain = await readMovie(write(box('moov', mvhd, track('avc1')), mdat));
    assert.equal(plain.codec, 'h264');
    assert.equal(plain.needsTranscode, false);
    assert.deepEqual(plain.contentIdentifiers, []);
    for (const bad of [
      box('moov', mvhd, track('avc1'), track('hvc1')),
      box('moov', mvhd, track('avc1'), box('mvex')),
      box('moov', mvhd, track('av01')),
      box('moov', mvhd, track('hvc1'), box('meta', keys)),
      box('moov', mvhd, track('avc1')).subarray(0, -1),
      Buffer.concat([word(3), Buffer.from('moov')]),
      Buffer.concat([word(1), Buffer.from('moov'), Buffer.alloc(8,255)]),
    ]) assert.equal(await readMovie(write(bad)), undefined);
    console.log('PASS HEIC primary size, rotation, movie timing, codecs, Live Photo ID and fallbacks');
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(error => {console.error(error);process.exitCode=1;});
