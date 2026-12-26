const { spawn } = require('node:child_process');
const path = require('node:path');
const sharp = require('sharp');
const pool = [];
const queue = [];

function packet(file) {
  const name = Buffer.from(file, 'utf8');
  const length = [];
  for (let n = name.length; ; n >>>= 7) {
    length.push((n & 127) | (n >= 128 ? 128 : 0));
    if (n < 128) break;
  }
  return Buffer.concat([Buffer.from(length), name, Buffer.from([1, 1])]);
}

function launch() {
  const child = spawn(process.env.ALBUM3_DOTNET, ['exec', process.env.ALBUM3_VIEWER, '--worker'], {
    windowsHide:true, stdio:['pipe','pipe','ignore'], cwd:path.join(__dirname,'../..')
  });
  const slot = {child, task:null, timer:null};
  pool.push(slot);
  let data, size, width, height;
  function retire() {
    const i=pool.indexOf(slot);
    if (i<0) return;
    pool.splice(i,1);
    clearTimeout(slot.timer);
    if (slot.task) slot.task.reject(new Error('无法读取内置预览'));
    child.stdin.end();
    child.kill();
    pump();
  }
  child.on('error',retire);
  child.on('exit',retire);
  child.stdin.on('error',retire);
  child.stdout.on('error',retire);
  child.stdout.on('data',chunk=>{
    if (!slot.task || !pool.includes(slot)) return;
    if (!data) {data=Buffer.alloc(8);size=0;}
    while (chunk.length) {
      const count=Math.min(data.length-size,chunk.length);
      chunk.copy(data,size,0,count);
      chunk=chunk.subarray(count);
      size+=count;
      if (size!==data.length) return;
      if (!width) {
        width=data.readInt32LE(0);
        height=data.readInt32LE(4);
        if (width<1 || height<1 || width>2048 || height>2048) return retire();
        data=Buffer.allocUnsafe(width*height*4);
        size=0;
      } else {
        for (let i=0;i<data.length;i+=4) {
          const blue=data[i];data[i]=data[i+2];data[i+2]=blue;
        }
        slot.task.resolve(sharp(data,{raw:{width,height,channels:4}}));
        slot.task=null;data=null;width=0;
        clearTimeout(slot.timer);
        slot.timer=setTimeout(retire,30000);
        pump();
      }
    }
  });
  slot.retire=retire;
  return slot;
}

function pump(){
  while(queue.length){
    const slot=pool.find(s=>!s.task) || (pool.length<3 && launch());
    if(!slot) return;
    clearTimeout(slot.timer);
    slot.task=queue.shift();
    slot.timer=setTimeout(slot.retire,6000);
    slot.child.stdin.write(packet(slot.task.file));
  }
}

module.exports = file => new Promise((resolve,reject)=>{
  queue.push({file,resolve,reject});
  pump();
});
