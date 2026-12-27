'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(__dirname, 'lumera-index-'));
const current = path.join(dir,'A','同名图库');
const other = path.join(dir,'B','同名图库');
const data = path.join(dir,'data');
process.env.MY_ALBUM_DATA_DIR = data;
process.env.MY_ALBUM_CACHE_DIR = path.join(dir,'cache');
process.env.MY_ALBUM_DEFAULT_PHOTOS = current;
delete process.env.ALBUM3_TOKEN;
const media = require('../../程序/gallery/lib/media');
const index = require('../../程序/gallery/lib/library-index');
const {startServer} = require('../../程序/gallery/server');

async function main() {
  fs.mkdirSync(current,{recursive:true});
  const photo = path.join(current,'sample.png');
  fs.copyFileSync(path.join(__dirname,'../../程序/gallery/assets/icon.png'),photo);
  const {server,port} = await startServer({port:0});
  async function api(route,body,status=200) {
    const response=await fetch('http://127.0.0.1:'+port+'/api/'+route,body && {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)
    });
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result).slice(0,300));
    return result;
  }
  try {
    assert.deepEqual((await api('indexes')).folders,[]);
    const library=await media.getLibrary();
    assert.equal(library.items.length,1);
    const id=library.items[0].id;
    assert.ok(await media.updateFavorite(id,true));
    const thumb=path.join(dir,'cache','thumbnails','a'.repeat(40)+'.jpg');
    fs.mkdirSync(path.dirname(thumb),{recursive:true});
    fs.writeFileSync(thumb,'test');
    await index.save({root:other,total:400,items:Array.from({length:400},(_,i)=>({
      id:'photo-'+i,name:'photo-'+i,takenAtMs:i,type:'image'
    }))});
    const before=await api('indexes');
    const a=before.folders.find(f=>f.current),b=before.folders.find(f=>!f.current);
    assert.equal(a.root,current);
    assert.equal(b.root,other);
    assert.ok(b.bytes>a.bytes && a.bytes>0);
    await api('cache/clear',{kind:'all'});
    assert.ok(!fs.existsSync(thumb));
    assert.deepEqual(await api('indexes'),before);
    fs.writeFileSync(thumb,'test');
    await api('indexes/clear',{root:current,token:b.token},409);
    await api('indexes/clear',{},400);
    assert.deepEqual(await api('indexes'),before);
    assert.equal((await api('indexes/clear',b)).compacted,true);
    assert.ok((await api('indexes')).bytes<before.bytes);
    assert.equal((await media.getLibrary()).items[0].id,id);
    await api('indexes/clear',a);
    assert.equal((await media.getLibrary()).items[0].id,id);
    assert.equal((await media.viewerList('all'))[0].id,id);
    assert.equal((await media.viewerList('all|favorites'))[0].id,id);
    assert.ok(fs.existsSync(thumb));
    assert.equal((await api('indexes')).folders.length,0);
    assert.ok(fs.existsSync(photo));
    await media.getLibrary(true);
    const after=await api('indexes');
    assert.equal(after.folders.length,1);
    assert.notEqual(after.folders[0].token,a.token);
    await api('indexes/clear',a,409);
    console.log('PASS cache isolation, folder selection, compaction, active browsing, rebuild and stale requests');
  } finally {
    media.clearLibraryCache();
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
