// 2.1 回归测试。只使用临时图库，不读取用户设置。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { setTimeout: wait } = require('node:timers/promises');
const runtime = path.resolve(__dirname, '..', 'test-runtime');
fs.mkdirSync(runtime, { recursive: true });
const root = fs.mkdtempSync(path.join(runtime, 'loading-tests-'));
const data = path.join(root, 'data');
const cache = path.join(root, 'cache');
const a = path.join(root, 'A');
const b = path.join(root, 'B');
for (const dir of [data, cache, a, b]) fs.mkdirSync(dir);
Object.assign(process.env, {
  MY_ALBUM_DATA_DIR: data, MY_ALBUM_CACHE_DIR: cache, MY_ALBUM_DEFAULT_PHOTOS: a,
});
const media = require('../lib/media');
const store = require('../lib/library-index');
const { setPhotoRoot } = require('../lib/settings');

async function change(dir) {
  await setPhotoRoot(dir);
  media.clearLibraryCache();
}

async function run() {
  const file = path.join(a, 'image.jpg');
  const jpg = await sharp({ create: { width: 80, height: 50, channels: 3, background: 'red' } }).jpeg().toBuffer();
  fs.writeFileSync(file, jpg);
  const fd = fs.openSync(file, 'r+');
  await media.getLibrary();
  const before = (await media.getStreamItems()).items[0];
  assert.equal(before.width, 80);
  await media.getThumbnail(await media.getItemById(before.id));
  const blue = await sharp(jpg).resize(400).negate().jpeg().toBuffer();
  fs.writeSync(fd, blue);
  fs.closeSync(fd);
  await media.getLibrary(true);
  const after = (await media.getStreamItems()).items[0];
  assert.equal(after.width, 400);
  assert.notEqual(after.thumbUrl, before.thumbUrl);
  assert.notEqual(after.previewUrl, before.previewUrl);
  console.log('✓ 原地覆盖后刷新可更新元数据和浏览器缓存地址');

  const snapshot = await store.load(a);
  const legacy = path.join(data, 'library-index.json');
  fs.writeFileSync(legacy, JSON.stringify(snapshot));
  media.clearLibraryCache();
  // 隔离本轮生成的索引，模拟首次升级时只有 2.0 JSON。
  fs.renameSync(store.indexPath(a), path.join(root, 'initial-index'));
  assert.equal((await media.getStreamSummary()).fromIndex, true);
  assert.ok(fs.existsSync(store.indexPath(a)));
  assert.ok(fs.existsSync(legacy));
  fs.renameSync(legacy, path.join(root, 'legacy-copy'));
  fs.writeFileSync(path.join(b, 'other.jpg'), jpg);
  await change(b);
  await media.getLibrary();
  await change(a);
  assert.equal((await media.getStreamSummary()).fromIndex, true);
  assert.equal((await media.getStreamItems()).items[0].width, 400);
  assert.equal((await store.load(b)).items[0].name, 'other.jpg');
  console.log('✓ 旧索引迁移、保留原文件、切回图库独立命中');

  const port = path.join(cache, 'server.port');
  fs.writeFileSync(port, '3007');
  fs.writeFileSync(path.join(cache, 'server.log'), 'running');
  assert.equal((await media.clearCache('all')).bytes, 0);
  assert.equal(fs.readFileSync(port, 'utf8'), '3007');
  assert.equal(fs.readFileSync(path.join(cache, 'server.log'), 'utf8'), 'running');
  console.log('✓ 清理全部缓存保留运行端口和日志');

  for (let i = 0; i < 80; i++) {
    const folder = path.join(b, String(i));
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'photo.jpg'), jpg);
  }
  await change(b);
  assert.equal((await media.startLibraryStream({ force: true })).phase, 'scanning');
  assert.ok(media.cancelCurrentScan());
  await assert.rejects(media.getLibrary(), { code: 'SCAN_CANCELED' });
  await wait(50);
  assert.equal((await media.getStreamSummary()).phase, 'canceled');
  assert.equal((await store.load(b)).items.length, 1);
  assert.equal((await media.getLibrary(true)).items.length, 81);
  console.log('✓ 遍历多级目录时停止不崩溃、不覆盖完整索引、可恢复');

  for (const page of ['index.html', 'map.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
    assert.ok(html.includes('src="/desktop-session.js"'));
  }
  console.log('✓ 相册和地图均加载桌面窗口连接脚本');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
