const path = require('path');
const fs = require('fs');
const {createHash}=require('crypto');
const sharp=require('../../程序/gallery/node_modules/sharp');
const db=new (require('node:sqlite').DatabaseSync)('../程序/data/libraries.sqlite',{readOnly:true});
const items=require('./sample-index')(db).items;
const layers=[];
(async()=>{
const ids=['7459','7199','7196','6999','6624'];
const suffixes=['full5','sdr8'];
for (const [column,id] of ids.entries()){
  const item=items.find(i=>i.type==='video'&&i.name.endsWith(id+'.MOV'));
  for(const [row,suffix] of suffixes.entries()){
    const hash=createHash('sha1').update(item.cacheSignature+'|video-poster-'+suffix).digest('hex');
    let file=path.join('../程序/cache/gallery/thumbnails',hash+'.jpg');
    if(row===0) {
      const r=require('child_process').spawnSync('../程序/ffmpeg.exe',['-v','error','-ss','0','-i',item.absolutePath,'-map','0:v:0','-frames:v','1','-vf','scale=640:-2','-q:v','2','-c:v','mjpeg','-f','image2pipe','-'],{windowsHide:true,maxBuffer:4e6});
      if(r.status!==0) throw Error(r.stderr.toString());
      file=await sharp(r.stdout).resize(512,512,{fit:'inside'}).jpeg({quality:84}).toBuffer();
    } else if(!fs.existsSync(file))throw Error(file);
    const input=await sharp(file).resize(240,240,{fit:'cover'}).png().toBuffer();
    layers.push({input,top:row*242,left:column*242});
  }
}
await sharp({create:{width:1208,height:482,channels:3,background:'#151515'}}).composite(layers).png().toFile('bench/posters.png');
})();
