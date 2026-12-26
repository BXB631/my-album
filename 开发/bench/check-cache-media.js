'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const {spawnSync} = require('node:child_process');
const app=path.resolve(__dirname,'../../程序');
const db=new DatabaseSync(path.join(app,'data/libraries.sqlite'),{readOnly:true});
const {items}=require('./sample-index')(db);
db.close();
const temp=fs.mkdtempSync(path.join(__dirname,'cache-fixture-'));
Object.assign(process.env,{MY_ALBUM_CACHE_DIR:temp,MY_ALBUM_DATA_DIR:temp,ALBUM3_VIEWER:path.join(app,'LumeraView.exe'),ALBUM3_DOTNET:'dotnet'});
const media=require('../../程序/gallery/lib/media');
const file=id=>items.find(i=>i.name.endsWith('IMG_'+id));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hashes={};
async function check(){
  for(const id of ['5110.HEIC','5881.HEIC','7359.JPG','7355.PNG']){
    const item=file(id);
    const thumb=await media.getThumbnail(item);
    hashes[id]=sha(fs.readFileSync(thumb));
  }
  for(const id of ['5920.MOV','6455.MOV']){
    const item=file(id);
    const clip=await media.getVideoPlayback(item,true,true);
    assert.notEqual(clip,item.absolutePath);
    const raw=spawnSync(path.join(app,'ffmpeg.exe'),['-v','error','-i',clip,'-map','0:v:0','-f','hash','-hash','sha256','-'],{windowsHide:true});
    assert.equal(raw.status,0);
    hashes[id]=raw.stdout.toString().trim();
  }
  console.log('202607 checksums',hashes);
  const baseline=path.join(__dirname,'cache-before.json');
  if(process.argv.includes('--baseline')) fs.writeFileSync(baseline,JSON.stringify(hashes,null,2),{flag:'wx'});
  else assert.deepEqual(hashes,JSON.parse(fs.readFileSync(baseline)));
}
check().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  if(path.dirname(temp)===__dirname && path.basename(temp).startsWith('cache-fixture-'))fs.rmSync(temp,{recursive:true,force:true});
  process.exit(process.exitCode||0);
});
