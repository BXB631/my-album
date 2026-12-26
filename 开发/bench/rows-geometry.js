'use strict';
const assert=require('node:assert/strict');
global.window={};
require('../../程序/gallery/public/photo-stream');
const {computeMetrics,justify,rowSlice,scrollPlan,buildBlocks,blockTops,findWindow}=window.createPhotoStream.geometry;
let tests=0;
for(const width of [355,771,1048,1653])for(const target of [80,165,300]){
  const m=computeMetrics(width,width,target);
  for(const count of [1,7,325])for(const natural of [false,true]){
    const block={itemStart:7,itemCount:count};
    if (natural)justify(block,Array.from({length:count+7},(_,i)=>[1,0.5,1.75,0.82,1.25,3][i%6]),width,target);
    const bounds=Array.from({length:count},(_,i)=>block.cells?.[i]||{y:Math.floor(i/m.columns)*m.rowHeight,h:m.cell});
    const last=bounds.at(-1);
    for(let i=-4;i<=104;i++){
      const from=(last.y+last.h)*i/100;
      const to=from+500;
      const {first,end}=rowSlice(block,m,from,to);
      const expected=bounds.flatMap(({y,h},k)=>y<to&&y+h>from?[k]:[]);
      assert.deepEqual(Array.from({length:end-first},(_,k)=>first+k),expected,JSON.stringify({width,target,natural,from,to,i,m,count,first,end,last}));
      tests++;
    }
  }
}
const m=computeMetrics(820,1024,165);
const blocks=buildBlocks({days:[{key:'one',count:100000,itemStart:0},{key:'two',count:10,itemStart:100000}],total:100010,...m});
const tops=blockTops(blocks);
for(const v of [-40,-3,-0.5,0,0.5,3,40]){
  const p=scrollPlan(v,m.rowHeight);
  assert(p.before+p.after<=6);
  assert(p.lead*v>=0 && Math.abs(p.lead)<=4*m.rowHeight);
  if(v)assert.equal(Math.sign(p.after-p.before),Math.sign(v));
  const from=m.rowHeight*15000-p.before*m.rowHeight;
  const to=m.rowHeight*15000+600+p.after*m.rowHeight;
  const {first,end}=rowSlice(blocks[0],m,from,to);
  assert(end-first<=11*m.columns);
}
assert.deepEqual(findWindow(tops,blocks,tops[1]-100,tops[1]+100),{start:0,end:2});
console.log(tests,'row intersections OK, 100k square day, direction and boundaries OK');
