// node tools/bench-loading.js [待测版本的源码目录]。每次用新进程、新索引、相同的合成图。
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const sharp = require('sharp');
const project = path.resolve(process.argv.slice(2).find(arg => arg !== '--exif') || path.join(__dirname, '..'));
const runtime = path.join(__dirname, '..', 'test-runtime', 'loading');
const photos = path.join(runtime, 'A');
const other = path.join(runtime, 'B');
fs.mkdirSync(runtime, { recursive: true });
const run = fs.mkdtempSync(path.join(runtime, 'run-'));
Object.assign(process.env, {
  MY_ALBUM_DEFAULT_PHOTOS: photos,
  MY_ALBUM_DATA_DIR: path.join(run, 'data'),
  MY_ALBUM_CACHE_DIR: path.join(run, 'cache'),
});
const load = (file) => require(path.join(project, file));
const media = load('lib/media');
const clock = () => performance.now();
const times = { version: load('package.json').version };

// 单独测超过 JPEG 头部读取上限的 1200 万像素照片，同时验证拍摄信息。
async function measureExif() {
  const folder = path.join(runtime, 'exif');
  fs.mkdirSync(folder, { recursive: true });
  const first = path.join(folder, '0.jpg');
  const jpeg = fs.existsSync(first) ? fs.readFileSync(first) : await sharp({
    create: { width: 4032, height: 3024, channels: 3, noise: { type: 'gaussian', mean: 120, sigma: 5 } },
  }).withExif({
    IFD0: { Make: 'Test', Model: 'Bench' }, IFD2: { DateTimeOriginal: '2025:01:02 12:30:00' },
  }).jpeg({ quality: 76 }).toBuffer();
  for (let i = 0; i < 300; i++) {
    const file = path.join(folder, i + '.jpg');
    if (!fs.existsSync(file)) fs.writeFileSync(file, jpeg);
  }
  await load('lib/settings').setPhotoRoot(folder);
  const start = clock();
  const { items } = await media.getLibrary();
  times.exifMs = Math.round(clock() - start);
  if (items.length !== 300 || items.some(item => item.width !== 4032 || item.height !== 3024 ||
      item.dateSource !== 'exif' || !item.device?.includes('Bench'))) throw Error('Invalid EXIF metadata');
  console.log(JSON.stringify(times));
}

async function measure() {
  if (process.argv.includes('--exif')) return measureExif();
  const jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#3399cc' } }).jpeg().toBuffer();
  for (const [dir, count] of [[photos, 3000], [other, 60]]) {
    for (let i = 0; i < count; i++) {
      const folder = path.join(dir, '2025', String(202501 + i % 6));
      const file = path.join(folder, 'IMG_' + i + '.jpg');
      if (!fs.existsSync(file)) {
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(file, jpeg);
      }
    }
  }
  const { server, port } = await load('server').startServer({ port: 0 });
  async function get(url) {
    const r = await fetch('http://127.0.0.1:' + port + url);
    if (!r.ok) throw Error(url + ' ' + r.status);
    return r;
  }
  try {
    await get('/api/health').then(r => r.json());
    let t = clock();
    const scan = media.getLibrary().then(library => {
      if (library.items.length !== 3000) throw Error('Unexpected count');
      times.coldMs = Math.round(clock() - t);
    });
    for (;;) {
      const { items } = await (await get('/api/library/items?limit=1')).json();
      if (items[0]) {
        await (await get(items[0].thumbUrl)).arrayBuffer();
        times.firstThumbMs = Math.round(clock() - t);
        break;
      }
      if (clock() - t > 30000) throw Error('First thumbnail timeout');
      await wait(20);
    }
    await scan;
    media.clearLibraryCache();
    t = clock();
    const summary = await media.getStreamSummary();
    times.warmMs = Math.round(clock() - t);
    if (!summary.fromIndex) throw Error('Missing index');
    async function select(root) {
      await load('lib/settings').setPhotoRoot(root);
      media.clearLibraryCache();
      // 换库后读已有索引。旧版只保存最后一个图库，切回 A 时会发生索引未命中。
      await media.getLibrary();
    }
    await select(other);
    t = clock();
    await select(photos);
    times.switchBackMs = Math.round(clock() - t);
    t = clock();
    await media.getLibrary(true);
    times.refreshMs = Math.round(clock() - t);
    const samples = path.join(require('./workspace'), 'testmedia');
    if (fs.existsSync(samples)) {
      t = clock();
      await select(samples);
      times.mixedMs = Math.round(clock() - t);
      times.mixedCount = (await media.getLibrary()).items.length;
      times.heic = [];
      for (const name of fs.readdirSync(samples).filter(n => /\.heic$/i.test(n)).sort().slice(0, 3)) {
        const item = { type: 'image', extension: 'HEIC', absolutePath: path.join(samples, name), cacheSignature: name };
        t = clock();
        await media.getThumbnail(item);
        const thumbMs = Math.round(clock() - t);
        await media.getPreview(item);
        times.heic.push({ thumbMs, pairMs: Math.round(clock() - t) });
      }
    }
    console.log(JSON.stringify(times));
  } finally {
    server.close();
    load('lib/heic-pool').shutdownHeicPool();
  }
}
measure().catch(error => { console.error(error); process.exitCode = 1; });
