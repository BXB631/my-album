const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
process.env.MY_ALBUM_DATA_DIR = fs.mkdtempSync(path.join(__dirname, 'gallery-test-'));
const { setFavorite, selectItems, isFavorite } = require('../../程序/gallery/lib/gallery-view');
const list = [
  {id:'a', name:'alpha', type:'image', livePhoto:true, takenAtMs:0},
  {id:'b', name:'beta', type:'video', takenAtMs:1},
];
const items = key => selectItems(list, key, () => true, true).map(i=>i.id);
try {
  assert.deepEqual(items('all|all|desc|'), ['b','a']);
  assert.deepEqual(items('all|live|desc|'), ['a']);
  assert.deepEqual(items('all|video|asc|be'), ['b']);
  setFavorite('b',true);
  assert(isFavorite('b'));
  assert.deepEqual(items('all|favorites|desc|'), ['b']);
  setFavorite('b',false);
  assert.deepEqual(items('all|favorites|desc|'), []);
} finally {
  const file = path.join(process.env.MY_ALBUM_DATA_DIR, 'favorites.json');
  if(fs.existsSync(file))fs.unlinkSync(file);
  fs.rmdirSync(process.env.MY_ALBUM_DATA_DIR);
}
global.window = {};
require('../../程序/gallery/public/photo-stream');
const {justify,constants} = window.createPhotoStream.geometry;
for (const width of [451, 869, 1057, 1532]) {
  for (const target of [80,165,300]) {
    const ratios = Array.from({length:231},(_,i)=>[1,0.75,4/3,16/9,9/16][i%5]);
    const block={itemStart:0,itemCount:ratios.length};
    justify(block,ratios,width,target);
    for(const [i, cell] of block.cells.entries()){
      assert(Math.abs(cell.w / cell.h - ratios[i]) < 0.001);
      assert(cell.x + cell.w <= width + 0.001);
      if (i && !cell.x) {
        const prev=block.cells[i-1];
        assert(Math.abs(prev.x+prev.w-width)<0.001);
        assert(Math.abs(prev.y+prev.h+constants.GAP-cell.y)<0.001);
      }
    }
  }
}
console.log('Views, favorites and row geometry passed');
