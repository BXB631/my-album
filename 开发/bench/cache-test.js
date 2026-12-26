'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'lumera-cache-'));
process.env.MY_ALBUM_DATA_DIR = sandbox;
process.env.MY_ALBUM_CACHE_DIR = sandbox;
const modulePath = require.resolve('../../程序/gallery/lib/media-cache');
const cache = require(modulePath);
const MiB = 1024 * 1024;
const lstat = fsp.lstat;
function sample(group, name, stamp) {
  const file = path.join(sandbox,group,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,Buffer.alloc(100));
  fs.utimesSync(file, stamp, stamp);
  return file;
}
async function check(){
  const first = sample('thumbnails','1'.repeat(40)+'.jpg',1000);
  const second = sample('previews','2'.repeat(40)+'.jpg',2000);
  const recent = sample('videos','3'.repeat(40)+'.mp4',3000);
  const unknown = sample('thumbnails','original.jpg',1000);
  const db = sample('','index.sqlite',1000);
  // Weigh each 100-byte fixture as 100 MiB without allocating the space.
  fsp.lstat = async (...args) => {
    const st = await lstat(...args);
    if (st.isFile()) st.size *= MiB;
    return st;
  };
  const initial = await cache.info();
  assert.equal(initial.bytes,300*MiB);
  assert.equal(initial.limit,1024);
  assert.throws(()=>cache.setLimit(1));
  assert.throws(()=>cache.clear('../'));
  const reader = Object.assign(new EventEmitter(), {sendFile(file,options){
    assert.equal(file, first);
    assert.equal(options.headers['Cache-Control'], 'no-store');
  }});
  cache.send(reader,first);
  const trimmed = await cache.setLimit(256);
  assert.equal(trimmed.bytes,200*MiB);
  assert(!fs.existsSync(second) && fs.existsSync(first) && fs.existsSync(recent));
  assert.equal((await cache.clear('thumbnails')).skipped,1);
  reader.emit('close');
  assert.equal((await cache.clear('thumbnails')).bytes,100*MiB);
  assert.equal((await cache.clear('all')).bytes,0);
  assert(fs.existsSync(db) && fs.existsSync(unknown));
  const thumb = sample('thumbnails','5'.repeat(40)+'.jpg',1000);
  const clip1 = sample('videos','6'.repeat(40)+'.mp4',2000);
  assert.equal((await cache.info()).bytes,200*MiB);
  const clip2 = sample('videos','7'.repeat(40)+'.mp4',3000);
  assert.equal((await cache.info()).bytes,200*MiB);
  assert(fs.existsSync(thumb) && !fs.existsSync(clip1) && fs.existsSync(clip2));
  await cache.clear('all');
  const protectedClip = sample('videos','8'.repeat(40)+'.mp4',1000);
  const older = sample('videos','9'.repeat(40)+'.mp4',2000);
  sample('videos','a'.repeat(40)+'.mp4',3000);
  await cache.lookup(protectedClip);
  assert.equal((await cache.info()).bytes,200*MiB);
  assert(fs.existsSync(protectedClip) && !fs.existsSync(older));
  delete require.cache[modulePath];
  assert.equal((await require(modulePath).info()).limit,256);
  console.log('PASS quota, active reader, selective and full clear, unrelated files, persistence');
}
check().finally(()=>{
  fsp.lstat = lstat;
  if(path.dirname(sandbox) === path.resolve(os.tmpdir()) && path.basename(sandbox).startsWith('lumera-cache-'))
    fs.rmSync(sandbox,{recursive:true,force:true});
});
