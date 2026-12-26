const path = require('node:path');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

let worker;
let pending = Promise.resolve();
let retryAt = 0;

function launch() {
  const child = spawn(process.env.ALBUM3_DOTNET, ['exec', process.env.ALBUM3_VIEWER, '--posters'], {
    cwd: path.join(__dirname, '../..'), windowsHide: true, stdio: ['pipe','pipe','ignore'],
  });
  const lines = createInterface({ input: child.stdout });
  const slot = { child, lines };
  function retire() {
    if (slot !== worker) return;
    worker = null;
    clearTimeout(slot.timer);
    if (slot.reject) {
      retryAt = Date.now() + 10000;
      slot.reject(new Error('无法获取视频帧'));
    }
    child.stdin.end();
    if (slot.reject) child.kill();
  }
  child.once('error', retire);
  child.once('exit', retire);
  child.stdin.on('error', retire);
  lines.on('close', retire);
  slot.retire = retire;
  return slot;
}

function capture(source, output) {
  return new Promise((resolve,reject) => {
    if (!process.env.ALBUM3_VIEWER || Date.now() < retryAt) return resolve(null);
    const slot = worker ??= launch();
    clearTimeout(slot.timer);
    slot.timer = setTimeout(slot.retire, 12000);
    slot.reject = reject;
    slot.lines.once('line', line => {
      if (worker !== slot) return;
      let [w,h,rotation] = line.trim().split(' ').map(Number);
      if (!(w > 0 && h > 0)) return slot.retire();
      if (rotation % 180) [w,h] = [h,w];
      const scale = 512 / Math.max(w,h);
      const width = Math.max(1, Math.round(w * scale));
      const height = Math.max(1, Math.round(h * scale));
      slot.reject = null;
      clearTimeout(slot.timer);
      slot.timer = setTimeout(slot.retire, 15000);
      resolve({width, height, left:Math.floor((512-width)/2), top:Math.floor((512-height)/2)});
    });
    slot.child.stdin.write(source + '|' + output + '\n');
  });
}

module.exports = (source, output) => {
  const next = pending.then(() => capture(source,output));
  pending = next.catch(() => null);
  return next;
};
