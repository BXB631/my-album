'use strict';
const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const stream=fs.readFileSync(require.resolve('../../程序/gallery/public/photo-stream'),'utf8');
const context={window:{addEventListener(){},scrollY:0},document:{createElement(){return {};}},
  clearTimeout,setTimeout};
vm.runInNewContext(stream.replace('      start,\n      refresh()', '      start, enqueueThumb, pumpThumbs, thumbQueue,\n      refresh()'),context);
const api=context.window.createPhotoStream({gallery:{replaceChildren(){},dataset:{}}});
function enqueue(index,priority=index,version=1) {
  const image=Object.assign(new EventTarget(),{isConnected:true, removeAttribute(){delete this.src;}});
  api.getState().items[index]={id:String(index),thumbUrl:'thumb/'+index+'?v='+version};
  api.enqueueThumb(index,{querySelector:()=>image},priority);
  return image;
}
for (let i=6;i<13;i++){
  const first=enqueue(i);
  api.pumpThumbs();
  first.dispatchEvent(new Event('load'));
}
const cards=Array.from({length:13},(_,i)=>enqueue(i,i,i===6?2:1));
api.pumpThumbs();
assert.deepEqual(cards.map((img,i)=>img.src?i:null).filter(x=>x!==null),[0,1,2,3,7,8,9,10]);
cards[7].dispatchEvent(new Event('load'));
assert(cards[11].src);
assert(!cards[6].src);
for(const job of api.thumbQueue.values())if(job.running)job.finish();
console.log('PASS four cold slots + four visible revisits, source version change excluded');

