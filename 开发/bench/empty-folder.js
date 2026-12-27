'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {DatabaseSync} = require('node:sqlite');
const dir = fs.mkdtempSync(path.join(__dirname,'empty-folder-'));
const root = path.join(dir,'图库');
const month = path.join(root,'2026','202611');
const data = path.join(dir,'data');
Object.assign(process.env,{MY_ALBUM_DEFAULT_PHOTOS:root,MY_ALBUM_DATA_DIR:data,MY_ALBUM_CACHE_DIR:path.join(dir,'cache')});
const media = require('../../程序/gallery/lib/media');
const {setPhotoRoot} = require('../../程序/gallery/lib/settings');
const sample = path.join(__dirname,'../../程序/gallery/assets/icon.png');
const stamp = new Date('2026-01-10T14:03:04Z');
const first = path.join(month,'2026_11_01_10_00_00_a.png');
const second = path.join(month,'2026_11_02_10_00_00_b.png');

async function reopen(expected, hit) {
  fs.utimesSync(month,stamp,stamp);
  await setPhotoRoot(root);
  media.clearLibraryCache();
  const library = await media.getLibrary();
  assert.deepEqual(library.items.map(item=>item.absolutePath),expected);
  assert.equal((await media.getStreamSummary()).fromIndex,hit);
}

async function main() {
  fs.mkdirSync(month,{recursive:true});
  const old = path.join(root,'2026_10_01_10_00_00_old.png');
  fs.copyFileSync(sample,old);
  await reopen([old],false);
  await reopen([old],true);
  // Simulate a pre-upgrade catalog with only directory timestamps.
  const db = new DatabaseSync(path.join(data,'libraries.sqlite'));
  try {
    db.prepare("UPDATE catalogs SET header=json_remove(header,'$.mediaSignature') WHERE root=?").run(root);
  } finally { db.close(); }
  await reopen([old],true);
  fs.copyFileSync(sample,first);
  await reopen([old,first],false);
  await reopen([old,first],true);
  fs.renameSync(first,second);
  await reopen([old,second],false);
  fs.copyFileSync(sample,first);
  await reopen([old,first,second],false);
  fs.unlinkSync(second);
  await reopen([old,first],false);
  await reopen([old,first],true);
  console.log('PASS unchanged folder timestamps: legacy index, empty subfolder, additions, rename, removal and reuse');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  media.clearLibraryCache();
  fs.rmSync(dir,{recursive:true,force:true});
});
