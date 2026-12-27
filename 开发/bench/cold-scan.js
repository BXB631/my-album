'use strict';
// Run in a fresh process per measurement. Never use the installed SQLite database.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const source = path.resolve(process.argv[2] || path.join(__dirname, '../../../我的相册/testmedia/202607'));
if (!fs.statSync(source).isDirectory()) throw Error('Expected a sample folder');
const dir = fs.mkdtempSync(path.join(__dirname, 'cold-scan-'));
process.env.MY_ALBUM_DEFAULT_PHOTOS = source;
process.env.MY_ALBUM_DATA_DIR = path.join(dir, 'data');
process.env.MY_ALBUM_CACHE_DIR = path.join(dir, 'cache');

let probes = 0;
const child = require('node:child_process');
const spawn = child.spawn;
child.spawn = function(file, ...args) {
  if (/ffmpeg\.exe$/i.test(file)) probes++;
  return spawn(file, ...args);
};
const index = require('../../程序/gallery/lib/library-index');
const media = require('../../程序/gallery/lib/media');
const save = index.save;
let writeMs, snapshot;
index.save = async (data, check) => {
  snapshot = data;
  const t = performance.now();
  await save(data, check);
  writeMs = Math.round(performance.now() - t);
};

async function main() {
  const t = performance.now();
  const elapsed = () => Math.round(performance.now() - t);
  await media.startLibraryStream();
  let firstBatchMs;
  const timer = setInterval(async () => {
    if ((await media.getStreamSummary()).available > 0) {
      firstBatchMs = elapsed();
      clearInterval(timer);
    }
  }, 10);
  try {
    await media.getLibrary();
    const readyMs = elapsed();
    if (writeMs == null) throw Error('Missing index');
    const hash = createHash('sha256');
    const files = snapshot.items.slice().sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    for (const file of files) hash.update(JSON.stringify(file));
    console.log({files:files.length, visible:snapshot.total, videos:snapshot.videoCount,
      live:files.filter(i=>i.livePhoto).length, firstBatchMs, readyMs, writeMs, probes,
      metadata:hash.digest('hex')});
  } finally {
    clearInterval(timer);
  }
}
main().catch(error=>{console.error(error); process.exitCode=1;}).finally(()=>{
  media.clearLibraryCache();
  fs.rmSync(dir,{recursive:true,force:true});
});
