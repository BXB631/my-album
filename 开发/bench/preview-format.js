'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const app = path.resolve(__dirname, '../../程序');
const sharp = require('../../程序/gallery/node_modules/sharp');
const dir = fs.mkdtempSync(path.join(__dirname, 'preview-check-'));
process.env.MY_ALBUM_DATA_DIR = path.join(dir, 'data');
process.env.MY_ALBUM_CACHE_DIR = path.join(dir, 'cache');
const media = require('../../程序/gallery/lib/media');

async function check(file) {
  const {size,mtimeMs} = fs.statSync(file);
  const item = {absolutePath:file, extension:path.extname(file).slice(1).toUpperCase(),
    type:'image', cacheSignature:[file,size,mtimeMs].join('|')};
  let failed = false;
  for (const [name, render, limit] of [['thumbnail',media.getThumbnail,512],['preview',media.getPreview,2560]]) {
    try {
      const output = await render(item);
      const {info} = await sharp(output).raw().toBuffer({resolveWithObject:true});
      console.log(name, info.width, info.height);
      assert.ok(Math.max(info.width,info.height) <= limit);
      assert.equal(await render(item), output);
      if (!process.argv[2]) {
        assert.equal(info.height,Math.min(limit,1200));
        assert.equal(info.width,info.height/2);
      }
    } catch (error) {
      failed = true;
      console.error(name,error.message);
    }
  }
  assert.equal(failed,false);
  assert.equal(fs.statSync(file).mtimeMs,mtimeMs);
}

async function main() {
  if (process.argv[2]) {
    process.env.ALBUM3_VIEWER = path.join(app,'LumeraView.exe');
    process.env.ALBUM3_DOTNET = 'dotnet';
    await check(path.resolve(process.argv[2]));
  } else {
    delete process.env.ALBUM3_VIEWER;
    const data = await sharp({create:{width:1200,height:600,channels:3,background:'#184261'}})
      .withMetadata({orientation:6}).jpeg().toBuffer();
    for (const ext of ['HEIC','heif','jpg']) {
      const file = path.join(dir,'sample.'+ext);
      fs.writeFileSync(file,data);
      await check(file);
      assert.deepEqual(fs.readFileSync(file),data);
    }
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>{
  media.clearLibraryCache();
  fs.rmSync(dir,{recursive:true,force:true});
  process.exit(process.exitCode || 0);
});
