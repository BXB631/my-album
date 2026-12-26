const sharp=require('../../程序/gallery/node_modules/sharp');
const color=require('../../程序/gallery/lib/video-color');
const db=new (require('node:sqlite').DatabaseSync)('../程序/data/libraries.sqlite',{readOnly:true});
const v=require('./sample-index')(db);
(async()=>{
for(const id of ['7199','7459','7007']){
 const item=v.items.find(i=>i.type==='video'&&i.name.includes('IMG_'+id));
 const q=sharp('bench/mpv-'+id+(id==='7007'?'.MP4':'.MOV')+'.png');
 const size=await q.metadata();
 const w=Math.round(size.height*(id==='7007'?1170/2532:9/16));
 const b=await q.extract({left:Math.floor((size.width-w)/2),top:0,width:w,height:size.height}).resize(120,204,{fit:'fill'}).removeAlpha().raw().toBuffer();
 const profile=await color.profile(item);
 const hash=require('crypto').createHash('sha1').update(item.cacheSignature+'|video-poster-sdr8').digest('hex');
 const poster='cache/gallery/thumbnails/'+hash+'.jpg';
 const a=await sharp(poster).resize(120,204,{fit:'fill'}).removeAlpha().raw().toBuffer();
 const means=v=>[0,1,2].map(k=>Math.round(v.reduce((s,c,i)=>s+(i%3===k?c:0),0)*3/v.length));
  console.log(id,profile,means(a),means(b),(a.reduce((s,c,i)=>s+Math.abs(c-b[i]),0)/a.length).toFixed(2));
}
})();
