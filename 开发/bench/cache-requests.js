'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const cp=require('node:child_process');
const {setTimeout:wait}=require('node:timers/promises');
const {DatabaseSync}=require('node:sqlite');
const app=path.resolve(__dirname,'../../程序');
const dir=fs.mkdtempSync(path.join(__dirname,'requests-'));
const dbfile=path.join(dir,'libraries.sqlite');
fs.copyFileSync(path.join(app,'data/libraries.sqlite'),dbfile);
const db=new DatabaseSync(dbfile,{readOnly:true});
const {items,root}=require('./sample-index')(db);
db.close();
Object.assign(process.env,{MY_ALBUM_DATA_DIR:dir,MY_ALBUM_CACHE_DIR:dir,MY_ALBUM_DEFAULT_PHOTOS:root,ALBUM3_DOTNET:'dotnet',ALBUM3_VIEWER:path.join(app,'LumeraView.exe')});
const spawn=cp.spawn;
let probes=0, encodes=0, killed=0;
cp.spawn=(exe,args,...rest)=>{
  const child=spawn(exe,args,...rest);
  if(/ffmpeg\.exe$/i.test(exe)) {
    if(args.includes('libx264')){
      encodes++;
      child.once('close',()=>{if(child.killed)killed++});
    } else probes++;
  }
  return child;
};
const {startServer}=require('../../程序/gallery/server');
const media=require('../../程序/gallery/lib/media');
const MediaJobs=require('../../程序/gallery/lib/media-jobs');
const clips=path.join(dir,'videos');
const lookup=id=>items.find(i=>i.name.endsWith('IMG_'+id));
const mp4=i=>crypto.createHash('sha1').update(i.cacheSignature+'|video-sdr6-hover').digest('hex')+'.mp4';
async function until(check){
  for(let i=0;i<400;i++){ if(check())return; await wait(10); }
  assert.fail(check.toString());
}
async function run(){
  const jobs=new MediaJobs(1);
  const a=new AbortController(), b=new AbortController(), c=new AbortController();
  let runs=0;
  const work=async signal=>{runs++;await wait(20);signal.throwIfAborted();return 1;};
  const one=jobs.request('one',a.signal,work);
  const same=jobs.request('one',b.signal,work);
  const stale=jobs.request('two',c.signal,work);
  a.abort();c.abort();
  await Promise.all([assert.rejects(one,{name:'AbortError'}),assert.rejects(stale,{name:'AbortError'})]);
  assert.equal(await same,1);assert.equal(runs,1);assert.equal(jobs.byKey.size,0);
  const session=await media.startLibraryStream({});
  assert.equal(session.root,root);
  assert.equal((await media.viewerList('all|all|asc|')).length,2336);
  fs.mkdirSync(clips);
  const prior=path.join(app,'cache/gallery/videos');
  const warm=items.filter(i=>i.livePhotoCompanion && fs.existsSync(path.join(prior,mp4(i)))).slice(0,7);
  assert(warm.length>0);
  const times=[];
  for(const item of warm){
    const file=path.join(clips,mp4(item));
    fs.copyFileSync(path.join(prior,mp4(item)),file);
    const start=performance.now();
    assert.equal(await media.getVideoPlayback(item,true,true),file);
    times.push(performance.now()-start);
  }
  assert.equal(probes+encodes,0);
  console.log('warm clips',warm.length,'median lookup ms',times.sort((a,b)=>a-b)[Math.floor(times.length/2)].toFixed(2),'probes',probes,'encodes',encodes);
  fs.readdirSync(clips).forEach(name=>fs.unlinkSync(path.join(clips,name)));
  const {port,server}=await startServer({port:0});
  const base='http://127.0.0.1:'+port;
  const uri=id=>base+'/api/video/'+lookup(id).id+'?hover=1&native=1';
  const ac=new AbortController();
  const abandoned=fetch(uri('5920.MOV'),{signal:ac.signal});
  await until(()=>encodes===1);
  ac.abort();
  await assert.rejects(abandoned,{name:'AbortError'});
  await until(()=>killed===1 && fs.readdirSync(clips).length===0);
  console.log('aborted HTTP request stopped ffmpeg, no output left');
  const d=new AbortController();
  const discarded=fetch(uri('6455.MOV'),{signal:d.signal});
  const kept=fetch(uri('6455.MOV'),{headers:{Range:'bytes=0-127'}});
  await until(()=>encodes===2);
  d.abort();
  await assert.rejects(discarded,{name:'AbortError'});
  const response=await kept;
  assert.equal(response.status,206);
  assert.equal((await response.arrayBuffer()).byteLength,128);
  const again=await fetch(uri('6455.MOV'));
  assert.equal(again.status,200);
  const size=(await again.arrayBuffer()).byteLength;
  assert.equal(fs.readdirSync(clips).length,1);assert.equal(encodes,2);assert.equal(killed,1);
  assert.equal((await media.getCacheInfo()).videos.bytes,size);
  console.log('shared transcode, range and repeat OK, size',size);
  const pictures=items.filter(i=>i.extension==='HEIC').slice(0,28);
  const cancel=new AbortController();
  const requests=pictures.map(i=>media.getThumbnail(i,cancel.signal));
  const done=Promise.allSettled(requests);
  await wait(10);
  cancel.abort();
  await done;
  const thumb=await media.getThumbnail(lookup('5881.HEIC'));
  const bytes=fs.statSync(thumb).size;
  const before=await media.getCacheInfo();
  for (const file of await Promise.all(Array.from({length:6},()=>media.getThumbnail(lookup('5881.HEIC')))))assert.equal(file,thumb);
  assert.equal((await media.getCacheInfo()).bytes,before.bytes);
  console.log('28 canceled HEIC tasks, thumbnails left including current', before.thumbnails.files,'24MP thumb',bytes,'repeat +0 bytes');
  assert.equal(before.thumbnails.files,1);
  server.close();
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  media.clearLibraryCache();
  if(path.dirname(dir)===__dirname && path.basename(dir).startsWith('requests-'))fs.rmSync(dir,{recursive:true,force:true});
  process.exit(process.exitCode||0);
});
