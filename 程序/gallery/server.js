const path = require('node:path');
const express = require('express');
const {
  getLibrary,
  clearLibraryCache,
  cancelCurrentScan,
  getCacheInfo,
  indexUsage,
  clearIndex,
  clearCache,
  getThumbnail,
  getPreview,
  getVideoPlayback,
  getItemById,
  startLibraryStream,
  getStreamSummary,
  getStreamDays,
  getStreamItems,
  getStreamNeighbors,
  getStreamItemsByIds,
  toPublicItem,
} = require('./lib/media');
const { getSourceInfo, setPhotoRoot } = require('./lib/settings');
const { pickFolder } = require('./lib/folder-picker');
const { openOriginal } = require('./lib/launcher');

const cache = require('./lib/media-cache');
const app = express();
if (process.env.ALBUM3_TOKEN) {
  app.use((req, res, next) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        req.headers['x-album-session'] !== process.env.ALBUM3_TOKEN) {
      return res.sendStatus(403);
    }
    next();
  });
  const { isFavorite } = require('./lib/gallery-view');
  app.get('/api/desktop/file', async (req,res,next) => {
    try {
      const item=await getItemById(req.query.id);
      if(!item) return res.sendStatus(404);
      res.set('Cache-Control','no-store').type('text/plain').send(item.absolutePath);
    } catch(error) { next(error); }
  });
  app.get('/api/desktop/info', async (req, res) => {
    const item = await getItemById(req.query.id);
    if (!item) return res.sendStatus(404);
    const companion = item.liveVideoId && await getItemById(item.liveVideoId);
    res.set('Cache-Control','no-store').type('text/plain').send(
      await require('./lib/viewer-details')(item, companion?.absolutePath));
  });
  app.get('/api/desktop/list', async (req, res) => {
    const media = require('./lib/media');
    const page = await media.viewerPage(req.query);
    if (!page) return res.sendStatus(404);
    const {index,total,start,token,items} = page;
    const rows = items.map(x => [x.id,x.liveVideoId || '',isFavorite(x.id)?1:0,media.thumbnailName(x)].join(':'));
    res.set('Cache-Control','no-store').type('text/plain').send(
      [index,total,start,token].join(':') + '\n' + rows.join('\n'));
  });
}
let folderPickerBusy = false;

let lastPageRequestAt = 0;
let windows = 0;
let exitTimer;
app.get('/api/desktop-session', (req, res) => {
  if (process.env.MY_ALBUM_DESKTOP !== '1') {
    return res.sendStatus(204);
  }
  lastPageRequestAt = Date.now();
  clearTimeout(exitTimer);
  windows++;
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  res.once('close', () => {
    if (--windows === 0) {
      exitTimer = setTimeout(() => process.exit(0), 8000);
    }
  });
  res.write('retry: 1000\n\n');
});

app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' }));

app.get('/api/health', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    ok: true,
    version: require('./package.json').version,
    pid: process.pid,
    lastPageAt: lastPageRequestAt,
  });
});

function toPublicLibrary(library, source) {
  const items = library.items.map(toPublicItem);
  const imageCount = items.filter((item) => item.type === 'image').length;
  const videoCount = items.length - imageCount;

  return {
    total: items.length,
    imageCount,
    videoCount,
    root: library.root,
    source,
    folders: library.folders,
    uncategorizedCount: library.uncategorizedCount,
    scannedAt: library.scannedAt,
    items,
  };
}

app.get('/api/source', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getSourceInfo());
  } catch (error) {
    next(error);
  }
});

app.post('/api/folder/select', async (req, res, next) => {
  if (folderPickerBusy) {
    res.status(409).json({ error: '文件夹选择窗口已经打开了' });
    return;
  }

  folderPickerBusy = true;

  try {
    const currentSource = await getSourceInfo();
    const result = await pickFolder({
      initialPath: currentSource.exists ? currentSource.path : '',
    });

    if (result.canceled) {
      res.json({ canceled: true, source: currentSource });
      return;
    }

    const source = await setPhotoRoot(result.path);
    clearLibraryCache();
    res.json({ canceled: false, source });
  } catch (error) {
    next(error);
  } finally {
    folderPickerBusy = false;
  }
});

app.put('/api/source', async (req, res, next) => {
  try {
    const source = await setPhotoRoot(req.body?.path);
    clearLibraryCache();
    res.json({ source });
  } catch (error) {
    next(error);
  }
});

app.post('/api/scan/cancel', (req, res) => {
  res.json({ canceled: cancelCurrentScan() });
});

app.get('/api/cache', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getCacheInfo());
  } catch (error) {
    next(error);
  }
});

app.get('/api/indexes', async (req,res,next) => {
  try { res.set('Cache-Control','no-store').json(await indexUsage()); }
  catch (error) { next(error); }
});

app.post('/api/indexes/clear', (req,res,next) => {
  const {root,token} = req.body || {};
  if (typeof root!=='string' || !root || typeof token!=='string' || !token)
    return res.status(400).json({error:'请选择要清理的文件夹索引。'});
  try { res.json(clearIndex(root,token)); }
  catch (error) { next(error); }
});

app.put('/api/cache/limit', async (req, res, next) => {
  try {
    res.json(await cache.setLimit(req.body?.limit));
  } catch (error) { next(error); }
});

app.post('/api/cache/clear', async (req, res, next) => {
  try {
    const kind = req.body?.kind;
    const cache = await clearCache(kind);
    res.json(cache);
  } catch (error) {
    next(error);
  }
});

function readFolderQuery(req) {
  const value = req.query.folder;
  return typeof value === 'string' && value ? value : 'all';
}

app.post('/api/library/favorite', async (req, res) => {
  const { id, enabled } = req.body || {};
  if (typeof id !== 'string' || typeof enabled !== 'boolean') return res.sendStatus(400);
  const found = await require('./lib/media').updateFavorite(id, enabled);
  res.sendStatus(found ? 204 : 404);
});

app.get('/api/library/summary', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');

    if (req.query.refresh === '1') {
      await startLibraryStream({ force: true });
    }

    const summary = await getStreamSummary(readFolderQuery(req), {
      foldersToken:
        typeof req.query.foldersToken === 'string'
          ? req.query.foldersToken
          : null,
    });
    summary.source = await getSourceInfo();
    res.json(summary);
  } catch (error) {
    next(error);
  }
});

app.get('/api/library/days', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await getStreamDays(readFolderQuery(req),req.query.ratios !== '0'));
  } catch (error) {
    next(error);
  }
});

app.get('/api/library/items', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(
      await getStreamItems({
        offset: Number(req.query.offset) || 0,
        limit: Number(req.query.limit) || 200,
        filter: readFolderQuery(req),
      })
    );
  } catch (error) {
    next(error);
  }
});

app.get('/api/duration/:id', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);
    if (!item || item.type !== 'video' || item.livePhotoCompanion) return res.sendStatus(404);
    const seconds = await require('./lib/video-duration')(item);
    res.set('Cache-Control', seconds > 0 && req.query.v ? 'private, max-age=31536000, immutable' : 'no-store');
    res.json(seconds);
  } catch (error) {
    next(error);
  }
});

app.get('/api/library/neighbors/:id', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    const result = await getStreamNeighbors(
      req.params.id,
      readFolderQuery(req)
    );

    if (!result) {
      res.status(404).json({ error: '这个项目还没有准备好' });
      return;
    }

    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.get('/api/library/items-by-ids', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ items: await getStreamItemsByIds(req.query.ids || '') });
  } catch (error) {
    next(error);
  }
});

app.get('/api/photos', async (req, res, next) => {
  try {
    const library = await getLibrary(req.query.refresh === '1');
    const source = await getSourceInfo();

    res.set('Cache-Control', 'no-store');
    res.json(toPublicLibrary(library, source));
  } catch (error) {
    next(error);
  }
});

app.post('/api/open/:id', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);

    if (!item) {
      res.status(404).json({ error: '没有找到这个文件' });
      return;
    }

    const result = await openOriginal(item,req.query.action);
    res.json({ opened: true, ...result });
  } catch (error) {
    next(error);
  }
});

function mediaSignal(res) {
  const controller = new AbortController();
  if (res.destroyed) controller.abort();
  else res.once('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
}

app.get('/api/thumb/:id', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);

    if (!item) {
      res.status(404).json({ error: '没有找到这个项目的缩略图' });
      return;
    }

    const thumbnailPath = await getThumbnail(item, mediaSignal(res));
    cache.send(res, thumbnailPath);
  } catch (error) {
    next(error);
  }
});

app.get('/api/preview/:id', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);

    if (!item || item.type !== 'image') {
      res.status(404).json({ error: '没有找到这个项目的预览图' });
      return;
    }

    const previewPath = await getPreview(item, mediaSignal(res));
    cache.send(res, previewPath);
  } catch (error) {
    next(error);
  }
});

app.get('/api/video/:id', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);

    if (!item || item.type !== 'video') {
      res.status(404).json({ error: '没有找到这个视频' });
      return;
    }

    const videoPath = await getVideoPlayback(item, req.query.hover === '1' && !!item.livePhotoCompanionOf, req.query.native === '1', mediaSignal(res));
    if (res.destroyed) return;
    if (videoPath === item.absolutePath) res.set('Cache-Control', 'no-store').sendFile(videoPath);
    else cache.send(res, videoPath);
  } catch (error) {
    next(error);
  }
});

app.get('/api/file/:id', async (req, res, next) => {
  try {
    const item = await getItemById(req.params.id);

    if (!item) {
      res.status(404).json({ error: '没有找到这个文件' });
      return;
    }

    res.set('Cache-Control', 'no-store').sendFile(item.absolutePath);
  } catch (error) {
    next(error);
  }
});

app.use(
  '/vendor/leaflet',
  express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), {
    maxAge: '7d',
    immutable: true,
  })
);

app.use(
  '/vendor/leaflet-markercluster',
  express.static(
    path.join(__dirname, 'node_modules', 'leaflet.markercluster', 'dist'),
    {
      maxAge: '7d',
      immutable: true,
    }
  )
);

app.use(express.static(path.join(__dirname, 'public')));

app.use(
  '/assets',
  express.static(path.join(__dirname, 'assets'), { maxAge: '7d' })
);

app.use((error, req, res, next) => {
  if (res.destroyed) return;
  const status = Number(error.status) || 500;

  if (error.code !== 'SCAN_CANCELED' && status >= 500) {
    console.error(error);
  }

  if (res.headersSent) {
    next(error);
    return;
  }

  if (req.path.startsWith('/api/')) {
    const message =
      status >= 500
        ? `服务器读取照片时出错了：${error.message || '未知原因'}`
        : error.message;

    res.status(status).json({ error: message });
    return;
  }

  res.status(status >= 500 ? 500 : status).send(
    status >= 500 ? '服务器出错了' : error.message
  );
});

function startServer({ port = 3000, host = '127.0.0.1' } = {}) {
  cache.schedule();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, (error) => {
      if (error) return reject(error);
      const address = server.address();
      resolve({
        app,
        server,
        port: typeof address === 'object' && address ? address.port : port,
      });
    });

    server.once('error', reject);
  });
}

function openBrowser(url) {
  const { spawn } = require('node:child_process');

  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }

    return true;
  } catch {
    return false;
  }
}

if (require.main === module) {
  require('./lib/log-file').startFileLog(process.env.MY_ALBUM_LOG_FILE);

  const {
    CACHE_DIR,
    DATA_DIR,
    INSTALL_DIR,
    PATH_NOTES,
  } = require('./lib/app-paths');
  const port = Number(process.env.PORT) || 3000;

  for (const note of PATH_NOTES) {
    console.warn(`  ⚠ ${note}`);
  }

  startServer({ port })
    .then(({ port: actualPort }) => {
      const url = `http://localhost:${actualPort}`;
      console.log('');
      console.log('  我的相册已启动');
      console.log(`  在浏览器里打开：${url}`);
      console.log(`  缓存目录：${CACHE_DIR}`);
      console.log(`  索引目录：${DATA_DIR}`);

      if (INSTALL_DIR) {
        console.log(`  安装目录：${INSTALL_DIR}`);
      }

      console.log('  停止服务：按 Ctrl + C');
      console.log('');

      if (process.env.MY_ALBUM_OPEN_BROWSER === '1' && !openBrowser(url)) {
        console.log(`  自动打开浏览器失败，请手动访问：${url}`);
      }
    })
    .catch((error) => {
      console.error('启动相册失败：', error);
      process.exitCode = 1;
    });
}

module.exports = { app, startServer };

