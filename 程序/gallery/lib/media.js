const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const sharp = require('sharp');
const exifr = require('exifr');
const MP4Box = require('mp4box');
const { readMovie, heicSize } = require('./iso-media');
const { heicSource, clearHeicSources } = require('./heic-source');
const { getPhotoRoot } = require('./settings');
const {
  parseYearMonth,
  parseYearMonthFromAbsolute,
} = require('./path-tags');
const { getCity } = require('./city-lookup');
const { CACHE_DIR } = require('./app-paths');
const cache = require('./media-cache');

const { selectItems, isFavorite, setFavorite } = require('./gallery-view');
const capturePoster = require('./video-poster');
const videoColor = require('./video-color');
const libraryIndex = require('./library-index');
const LIBRARY_INDEX_VERSION = 4;
const LIVE_PHOTO_INDEX_VERSION = 4;
const THUMBS_DIR = path.join(CACHE_DIR, 'thumbnails');
const PREVIEWS_DIR = path.join(CACHE_DIR, 'previews');
const VIDEOS_DIR = path.join(CACHE_DIR, 'videos');
const THUMBNAIL_CACHE_VERSION = '4';
const THUMBNAIL_VERSION_FILE = path.join(
  THUMBS_DIR,
  '.thumbnail-version'
);

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.heic',
  '.heif',
  '.avif',
  '.tif',
  '.tiff',
  '.bmp',
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
  '.avi',
  '.mkv',
]);

const LIVE_PHOTO_IMAGE_EXTENSIONS = new Set([
  '.heic',
  '.heif',
  '.hif',
  '.jpg',
  '.jpeg',
]);
const LIVE_PHOTO_VIDEO_EXTENSIONS = new Set(['.mov']);
const LIVE_PHOTO_HEADER_BYTES = 256 * 1024;
const LIVE_PHOTO_TAIL_BYTES = 256 * 1024;
const CONTENT_IDENTIFIER_MARKER = 'com.apple.quicktime.content.identifier';
const CONTENT_IDENTIFIER_PATTERN =
  /[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/g;

const MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.avif': 'image/avif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.avi': 'video/x-msvideo',
  '.mkv': 'video/x-matroska',
};

let libraryCache = null;
let sourceGeneration = 0;
let activeScan = null;
let indexLoadPromise = null;
let indexLoadRoot = null;
let thumbnailCacheReady = null;
const MediaJobs = require('./media-jobs');
const thumbnailJobs = new MediaJobs(3);
const previewJobs = new MediaJobs(2);
const videoThumbnailJobs = new MediaJobs(1);
const videoJobs = new MediaJobs(2);
const { setTimeout: wait } = require('node:timers/promises');
const videoInfoCache = new Map();
const itemMetadataCache = new Map();
const ITEM_METADATA_CACHE_LIMIT = 4000;
const SCAN_CONCURRENCY = 8;

const FFMPEG_PATH = (() => {
  try {
    return path.join(
      path.dirname(
        require.resolve('@ffmpeg-installer/win32-x64/package.json')
      ),
      'ffmpeg.exe'
    );
  } catch {
    return null;
  }
})();

function encodeId(relativePath) {
  return Buffer.from(relativePath, 'utf8').toString('base64url');
}

function toPublicItem(item) {
  if (!item) {
    return null;
  }

  const {
    cacheSignature,
    takenAtMs,
    needsTranscode,
    liveIdentifiers,
    contentIdentifiers,
    ...publicItem
  } = item;
  const modified = cacheSignature ? cacheSignature.slice(cacheSignature.lastIndexOf('|') + 1) : Date.parse(item.modifiedAt);
  publicItem.favorite = isFavorite(item.id);
  const version = 'local6-' + item.size + '-' + modified;
  publicItem.thumbUrl = '/api/thumb/' + item.id + '?v=' + (item.type === 'video' ? 'sdr8-' : '') + version;
  if (item.previewUrl) publicItem.previewUrl = '/api/preview/' + item.id + '?v=' + version;
  return publicItem;
}

function localDayKey(takenAtMs) {
  if (!Number.isFinite(takenAtMs)) {
    return 'unknown';
  }

  const date = new Date(takenAtMs);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function createScanCanceledError() {
  const error = new Error('扫描已停止');
  error.code = 'SCAN_CANCELED';
  error.status = 499;
  return error;
}

function throwIfScanCanceled(scanState) {
  if (scanState?.canceled) {
    throw createScanCanceledError();
  }
}

function cancelCurrentScan() {
  if (!activeScan) {
    return false;
  }

  activeScan.canceled = true;
  return true;
}

function parseDateFromFilename(filename) {
  const match = filename.match(
    /(\d{4})[_-](\d{2})[_-](\d{2})[ _-](\d{2})[_-](\d{2})[_-](\d{2})/
  );

  if (!match) {
    return null;
  }

  const [, year, month, day, hour, minute, second] = match.map(Number);
  const date = new Date(year, month - 1, day, hour, minute, second);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

function asValidDate(value) {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function collectFiles(directory, scanState) {
  let entries;

  throwIfScanCanceled(scanState);

  try {
    entries = await fsp.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'SCAN_CANCELED') {
      throw error;
    }

    console.warn(`跳过无法读取的文件夹：${directory}`, error.message);
    return [];
  }

  const files = [];

  for (const entry of entries) {
    throwIfScanCanceled(scanState);

    if (entry.name.startsWith('.')) {
      continue;
    }

    const absolutePath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      files.push(...(await collectFiles(absolutePath, scanState)));
    } else if (entry.isFile()) {
      files.push(absolutePath);
    }
  }

  return files;
}

async function imageHeader(file, limit) {
  const handle = await fsp.open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(limit);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function readImageMetadata(absolutePath, size, checkLive) {
  const result = {
    exif: {},
    width: null,
    height: null,
  };

  try {
    let metadata;
    // Most phone photos store dimensions near the start. Keep path-based EXIF
    // reads so offsets outside this prefix still resolve correctly.
    if (/\.(jpe?g|heic|heif)$/i.test(absolutePath)) {
      const heic = /\.hei[cf]$/i.test(absolutePath);
      const limit = heic && !checkLive ? 64 * 1024 : LIVE_PHOTO_HEADER_BYTES;
      const header = await imageHeader(absolutePath, Math.min(size, limit)).catch(() => null);
      if (header?.length) {
        if (checkLive) result.liveIdentifiers = imageIdentifiers(header);
        // Never send a truncated HEIC to the native decoder.
        if (heic) metadata = heicSize(header);
        else if (header[0] === 0xff && header[1] === 0xd8) {
          metadata = await sharp(header).metadata().catch(() => null);
        }
      }
    }
    if (!metadata?.width || !metadata?.height) metadata = await sharp(absolutePath).metadata();
    result.width = metadata.width || null;
    result.height = metadata.height || null;
    if (metadata.format === 'jpeg' && !metadata.exif && !metadata.xmp && !metadata.iptc) return result;
  } catch {
  }

  try {
    result.exif =
      (await exifr.parse(absolutePath, {
        pick: [
          'DateTimeOriginal',
          'CreateDate',
          'ModifyDate',
          'Make',
          'Model',
          'LensModel',
          'ExifImageWidth',
          'ExifImageHeight',
          'GPSLatitude',
          'GPSLongitude',
          'latitude',
          'longitude',
        ],
      })) || {};
  } catch {
  }

  return result;
}

function getDeviceName(exif) {
  const make = typeof exif.Make === 'string' ? exif.Make.trim() : '';
  const model = typeof exif.Model === 'string' ? exif.Model.trim() : '';

  if (make && model && !model.toLowerCase().startsWith(make.toLowerCase())) {
    return `${make} ${model}`;
  }

  return model || make || null;
}

async function probeVideoWithFfmpeg(absolutePath) {
  if (!FFMPEG_PATH) {
    return null;
  }

  const tempDir = await fsp.mkdtemp(
    path.join(os.tmpdir(), 'album-video-probe-')
  );
  const logPath = path.join(tempDir, 'probe.log');
  const logFd = fs.openSync(logPath, 'w');

  try {
    const child = spawn(
      FFMPEG_PATH,
      ['-hide_banner', '-i', absolutePath],
      {
        windowsHide: true,
        stdio: ['ignore', 'ignore', logFd],
      }
    );

    const exitCode = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('视频信息读取超时'));
      }, 10000);

      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });

    if (exitCode !== 0 && exitCode !== 1) {
      return null;
    }

    const log = await fsp.readFile(logPath, 'utf8');
    const durationMatch = log.match(
      /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/
    );
    const videoLine = log
      .split(/\r?\n/)
      .find((line) => /Stream #.*Video:/.test(line));

    if (!videoLine) {
      return null;
    }

    const codecMatch = videoLine.match(/Video:\s*([^\s,(]+)/i);
    const dimensionMatch = videoLine.match(/(\d{2,5})x(\d{2,5})/);
    const codec = codecMatch ? codecMatch[1].toLowerCase() : null;
    const duration = durationMatch
      ? Number(durationMatch[1]) * 3600 +
        Number(durationMatch[2]) * 60 +
        Number(durationMatch[3])
      : null;
    const identifierMatch = log.match(
      /com\.apple\.quicktime\.content\.identifier:\s*([0-9A-Za-z_-]{16,64})/
    );

    return {
      codec,
      duration: Number.isFinite(duration) ? duration : null,
      width: dimensionMatch ? Number(dimensionMatch[1]) : null,
      height: dimensionMatch ? Number(dimensionMatch[2]) : null,
      contentIdentifiers: identifierMatch
        ? [identifierMatch[1].toLowerCase()]
        : [],
      needsTranscode:
        !codec ||
        !/^(h264|avc1|vp8|vp9|av01|av1)$/i.test(codec),
    };
  } catch {
    return null;
  } finally {
    try {
      fs.closeSync(logFd);
    } catch {
    }

    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function readVideoMetadata(absolutePath, signature, extension, fileSize) {
  if (videoInfoCache.has(signature)) {
    return videoInfoCache.get(signature);
  }

  const infoPromise = (async () => {
    if (extension === '.mov' || extension === '.mp4' || extension === '.m4v') {
      const movie = await readMovie({ absolutePath, size: fileSize });
      if (movie) return movie;
    }
    const probed = await probeVideoWithFfmpeg(absolutePath);

    if (probed) {
      return probed;
    }

    let info = null;

    if (fileSize <= 300 * 1024 * 1024) {
      try {
        const buffer = await fsp.readFile(absolutePath);

        info = await new Promise((resolve) => {
          const file = MP4Box.createFile();
          let finished = false;
          let timer = null;

          const finish = (value) => {
            if (finished) {
              return;
            }

            finished = true;

            if (timer) {
              clearTimeout(timer);
            }

            resolve(value);
          };

          timer = setTimeout(() => finish(null), 5000);
          file.onReady = (parsedInfo) => finish(parsedInfo);
          file.onError = () => finish(null);

          const originalConsoleError = console.error;

          console.error = (...args) => {
            if (args.some((arg) => String(arg).includes('BoxParser'))) {
              return;
            }

            originalConsoleError(...args);
          };

          try {
            const arrayBuffer = buffer.buffer.slice(
              buffer.byteOffset,
              buffer.byteOffset + buffer.byteLength
            );
            arrayBuffer.fileStart = 0;
            file.appendBuffer(arrayBuffer);
            file.flush();
          } catch {
            finish(null);
          } finally {
            console.error = originalConsoleError;
          }
        });
      } catch {
      }
    }

    const videoTrack = info?.tracks?.find((track) => track.type === 'video');
    const codec = videoTrack?.codec || null;
    const duration =
      videoTrack?.timescale && videoTrack?.duration
        ? videoTrack.duration / videoTrack.timescale
        : info?.timescale && info?.duration
          ? info.duration / info.timescale
          : null;
    const containerNeedsTranscode = ['.mov', '.avi', '.mkv'].includes(
      extension
    );
    const needsTranscode =
      /^(hvc1|hev1)/i.test(codec || '') ||
      containerNeedsTranscode ||
      (!codec && extension !== '.webm');

    return {
      codec,
      duration: Number.isFinite(duration) ? duration : null,
      width: videoTrack?.video?.width || null,
      height: videoTrack?.video?.height || null,
      contentIdentifiers: [],
      needsTranscode,
    };
  })();

  videoInfoCache.set(signature, infoPromise);

  try {
    return await infoPromise;
  } catch {
    videoInfoCache.delete(signature);
    return {
      codec: null,
      duration: null,
      width: null,
      height: null,
      contentIdentifiers: [],
      needsTranscode: extension !== '.webm',
    };
  }
}

function fileStemKey(name) {
  return path.parse(name).name.toLowerCase();
}

function videoStemKeys(name) {
  const stem = fileStemKey(name);
  const suffix = '_hevc';

  if (stem.endsWith(suffix) && stem.length > suffix.length) {
    return [stem, stem.slice(0, -suffix.length)];
  }

  return [stem];
}

function planLivePhotoPairs(names) {
  const imagesByStem = new Map();
  const videosByStem = new Map();

  for (const name of [...names].sort()) {
    const extension = path.extname(name).toLowerCase();

    if (LIVE_PHOTO_IMAGE_EXTENSIONS.has(extension)) {
      const stem = fileStemKey(name);

      if (!imagesByStem.has(stem)) {
        imagesByStem.set(stem, name);
      }
    } else if (LIVE_PHOTO_VIDEO_EXTENSIONS.has(extension)) {
      const ownStem = fileStemKey(name);

      for (const stem of videoStemKeys(name)) {
        if (!videosByStem.has(stem)) {
          videosByStem.set(stem, []);
        }

        videosByStem.get(stem).push({ name, exact: stem === ownStem });
      }
    }
  }

  const imageCompanion = new Map();
  const companionImage = new Map();

  for (const [stem, imageName] of imagesByStem) {
    const candidates = (videosByStem.get(stem) || [])
      .filter((candidate) => !companionImage.has(candidate.name))
      .sort((a, b) => {
        if (a.exact !== b.exact) {
          return a.exact ? -1 : 1;
        }

        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });

    if (!candidates.length) {
      continue;
    }

    imageCompanion.set(imageName, candidates[0].name);
    companionImage.set(candidates[0].name, imageName);
  }

  return { imageCompanion, companionImage };
}

function imageIdentifiers(header) {
  const found = header.toString('latin1').match(CONTENT_IDENTIFIER_PATTERN) || [];
  return [...new Set(found.map(value => value.toLowerCase()))];
}

async function readImageContentIdentifiers(absolutePath) {
  try {
    return imageIdentifiers(await imageHeader(absolutePath, LIVE_PHOTO_HEADER_BYTES));
  } catch {
    return [];
  }
}

async function readVideoContentIdentifiers(absolutePath) {
  let handle;

  try {
    handle = await fsp.open(absolutePath, 'r');
  } catch {
    return [];
  }

  try {
    const stat = await handle.stat();
    const size = Math.min(LIVE_PHOTO_TAIL_BYTES, stat.size);
    const offset = Math.max(0, stat.size - size);
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, offset);
    const text = buffer.subarray(0, bytesRead).toString('latin1');

    if (!text.includes(CONTENT_IDENTIFIER_MARKER)) {
      return [];
    }

    const found = text.match(CONTENT_IDENTIFIER_PATTERN) || [];
    return [...new Set(found.map((value) => value.toLowerCase()))];
  } catch {
    return [];
  } finally {
    await handle.close().catch(() => {});
  }
}

function applyLivePhotoFields(item, companionVideo) {
  const companionId = companionVideo
    ? companionVideo.id || encodeId(companionVideo.absolutePath)
    : null;

  item.livePhoto = Boolean(companionId);
  item.liveVideoId = companionId;
  item.liveVideoName = companionVideo ? companionVideo.name : null;
  item.liveVideoUrl = companionId ? `/api/video/${companionId}` : null;
  item.liveVideoDuration =
    companionVideo && Number.isFinite(companionVideo.duration)
      ? companionVideo.duration
      : null;
  item.liveVideoSize = companionVideo ? companionVideo.size || null : null;
  item.liveVideoCodec = companionVideo?.videoCodec || null;

  return item;
}

function clearLivePhotoFields(item) {
  item.livePhoto = false;
  item.liveVideoId = null;
  item.liveVideoName = null;
  item.liveVideoUrl = null;
  item.liveVideoDuration = null;
  item.liveVideoSize = null;
  return item;
}

function markLivePhotoCompanion(item, image) {
  item.livePhotoCompanion = true;
  item.livePhotoCompanionOf = image ? image.id || encodeId(image.absolutePath) : null;
  return item;
}

function identifiersOverlap(imageIdentifiers, videoIdentifiers) {
  const images = Array.isArray(imageIdentifiers) ? imageIdentifiers : [];
  const videos = Array.isArray(videoIdentifiers) ? videoIdentifiers : [];

  if (!images.length || !videos.length) {
    return true;
  }

  return videos.some((identifier) => images.includes(identifier));
}

async function linkLivePhotoCompanions(session) {
  const restored = [];
  const imagesById = new Map();

  for (const item of session.byId.values()) {
    if (item.type === 'image' && item.livePhoto) {
      imagesById.set(item.id, item);
    }
  }

  for (const image of imagesById.values()) {
    const companion = session.byId.get(image.liveVideoId);
    let videoIdentifiers = companion?.contentIdentifiers || [];

    if (
      companion &&
      !videoIdentifiers.length &&
      image.liveIdentifiers?.length
    ) {
      videoIdentifiers = await readVideoContentIdentifiers(
        companion.absolutePath
      );

      if (videoIdentifiers.length) {
        companion.contentIdentifiers = videoIdentifiers;
      }
    }

    const mismatch = !identifiersOverlap(
      image.liveIdentifiers,
      videoIdentifiers
    );

    if (!companion || companion.livePhotoCompanionOf !== image.id || mismatch) {
      if (companion) {
        companion.livePhotoCompanion = false;
        companion.livePhotoCompanionOf = null;
        restored.push(companion);
      }

      clearLivePhotoFields(image);
      continue;
    }

    applyLivePhotoFields(image, companion);
  }

  for (const item of session.byId.values()) {
    if (!item.livePhotoCompanion) {
      continue;
    }

    const image = session.byId.get(item.livePhotoCompanionOf);

    if (!image || !image.livePhoto || image.liveVideoId !== item.id) {
      item.livePhotoCompanion = false;
      item.livePhotoCompanionOf = null;

      if (!restored.includes(item)) {
        restored.push(item);
      }
    }
  }

  return restored;
}

async function relinkLivePhotosInItems(items) {
  const groups = new Map();

  for (const item of items) {
    const key = item.folderPath || '';

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key).push(item);
  }

  const visible = [];
  const companions = [];

  for (const group of groups.values()) {
    const byName = new Map(group.map((item) => [item.name, item]));
    const { imageCompanion, companionImage } = planLivePhotoPairs(
      group.map((item) => item.name)
    );

    const paired = new Map();
    const rejected = new Set();

    for (const [imageName, videoName] of imageCompanion) {
      const image = byName.get(imageName) || null;
      const companion = byName.get(videoName) || null;
      const imageIdentifiers = image
        ? await readImageContentIdentifiers(image.absolutePath)
        : [];
      const videoIdentifiers = companion
        ? await readVideoContentIdentifiers(companion.absolutePath)
        : [];

      if (image && imageIdentifiers.length) {
        image.liveIdentifiers = imageIdentifiers;
      }

      if (companion && videoIdentifiers.length) {
        companion.contentIdentifiers = videoIdentifiers;
      }

      if (!identifiersOverlap(imageIdentifiers, videoIdentifiers)) {
        rejected.add(videoName);
        continue;
      }

      paired.set(imageName, videoName);
    }

    for (const item of group) {
      const companionName = paired.get(item.name);

      if (companionName) {
        applyLivePhotoFields(item, byName.get(companionName) || null);
        visible.push(item);
        continue;
      }

      const imageName = companionImage.get(item.name);

      if (imageName && !rejected.has(item.name)) {
        markLivePhotoCompanion(item, byName.get(imageName) || null);
        companions.push(item);
        continue;
      }

      clearLivePhotoFields(item);
      visible.push(item);
    }
  }

  return { items: visible, companions };
}

function canReuse(item, file, stat, liveInfo) {
  return item?.absolutePath === file &&
    item.cacheSignature === [file, stat.size, stat.mtimeMs].join('|') &&
    (!liveInfo?.companionVideoPath || item.livePhoto);
}

async function buildItem(
  absolutePath,
  root,
  scanState,
  reusableItem = null,
  liveInfo = null,
  stat,
  basic = false
) {
  throwIfScanCanceled(scanState);

  const filename = path.basename(absolutePath);
  const extension = path.extname(filename).toLowerCase();
  const isImage = IMAGE_EXTENSIONS.has(extension);
  const isVideo = VIDEO_EXTENSIONS.has(extension);

  if (!isImage && !isVideo) {
    return null;
  }

  const isLivePhotoImage = Boolean(liveInfo?.companionVideoPath);
  const isLivePhotoCompanion = Boolean(liveInfo?.companionImagePath);

  const signature = `${absolutePath}|${stat.size}|${stat.mtimeMs}`;

  if (canReuse(reusableItem, absolutePath, stat, liveInfo)) {
    reusableItem = { ...reusableItem };
    if (isLivePhotoImage) {
      applyLivePhotoFields(reusableItem, { absolutePath: liveInfo.companionVideoPath, name: liveInfo.companionVideoName });
    } else if (isLivePhotoCompanion) {
      markLivePhotoCompanion(reusableItem, { absolutePath: liveInfo.companionImagePath });
    } else {
      clearLivePhotoFields(reusableItem);
      reusableItem.livePhotoCompanion = false;
      reusableItem.livePhotoCompanionOf = null;
    }

    return reusableItem;
  }

  const relativePath = path.relative(root, absolutePath).split(path.sep).join('/');
  const relativeDirectory = path.posix.dirname(relativePath);
  const folderPath = relativeDirectory === '.' ? '' : relativeDirectory;
  const tags = parseYearMonth(relativePath) || parseYearMonthFromAbsolute(absolutePath);
  const type = isImage ? 'image' : 'video';
  const filenameDate = parseDateFromFilename(filename);

  let imageMetadata;
  let videoMetadata;
  let liveIdentifiers;
  const cachedMetadata = itemMetadataCache.get(signature);

  if (basic) {
    imageMetadata = { exif: {} };
    videoMetadata = { codec: null, duration: null };
    liveIdentifiers = [];
  } else if (cachedMetadata && (!isLivePhotoImage || cachedMetadata.checkedLive)) {
    imageMetadata = cachedMetadata.imageMetadata;
    videoMetadata = cachedMetadata.videoMetadata;
    liveIdentifiers = cachedMetadata.liveIdentifiers || [];
  } else {
    imageMetadata = isImage
      ? await readImageMetadata(absolutePath, stat.size, isLivePhotoImage)
      : { exif: {}, width: null, height: null };
    throwIfScanCanceled(scanState);

    videoMetadata = isVideo
      ? await readVideoMetadata(absolutePath, signature, extension, stat.size)
      : {
          codec: null,
          duration: null,
          width: null,
          height: null,
          needsTranscode: false,
        };
    throwIfScanCanceled(scanState);

    liveIdentifiers = isLivePhotoImage
      ? imageMetadata.liveIdentifiers ?? await readImageContentIdentifiers(absolutePath)
      : [];
    throwIfScanCanceled(scanState);

    if (itemMetadataCache.size >= ITEM_METADATA_CACHE_LIMIT) {
      itemMetadataCache.clear();
    }

    itemMetadataCache.set(signature, {
      checkedLive: isLivePhotoImage,
      imageMetadata,
      videoMetadata,
      liveIdentifiers,
    });
  }

  const exifDate = asValidDate(
    imageMetadata.exif.DateTimeOriginal ||
      imageMetadata.exif.CreateDate ||
      imageMetadata.exif.ModifyDate
  );
  const takenAt = exifDate || filenameDate || stat.mtime;
  const rawLatitude = imageMetadata.exif.latitude;
  const rawLongitude = imageMetadata.exif.longitude;
  const latitude = typeof rawLatitude === 'number' ? rawLatitude : NaN;
  const longitude = typeof rawLongitude === 'number' ? rawLongitude : NaN;
  const city =
    Number.isFinite(latitude) && Number.isFinite(longitude)
      ? getCity(latitude, longitude)
      : null;
  const id = encodeId(absolutePath);
  const year = tags ? tags.year : null;
  const month = tags ? tags.month : null;

  const item = {
    id,
    name: filename,
    relativePath,
    folderPath,
    absolutePath,
    year,
    month,
    monthKey: tags ? tags.monthKey : null,
    yearLabel: year ? `${year} 年` : null,
    monthLabel: month ? `${month} 月` : null,
    type,
    mime: MIME_TYPES[extension] || 'application/octet-stream',
    extension: extension.slice(1).toUpperCase(),
    size: stat.size,
    width:
      imageMetadata.width ||
      imageMetadata.exif.ExifImageWidth ||
      videoMetadata.width ||
      null,
    height:
      imageMetadata.height ||
      imageMetadata.exif.ExifImageHeight ||
      videoMetadata.height ||
      null,
    duration: videoMetadata.duration,
    videoCodec: videoMetadata.codec,
    takenAt: takenAt.toISOString(),
    takenAtMs: takenAt.getTime(),
    modifiedAt: stat.mtime.toISOString(),
    dateSource: exifDate ? 'exif' : filenameDate ? 'filename' : 'file',
    device: isImage ? getDeviceName(imageMetadata.exif) : null,
    lens:
      isImage && imageMetadata.exif.LensModel
        ? imageMetadata.exif.LensModel
        : null,
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
    city,
    thumbUrl: `/api/thumb/${id}?v=3`,
    previewUrl: isImage ? `/api/preview/${id}` : null,
    videoUrl: isVideo ? `/api/video/${id}` : null,
    fileUrl: `/api/file/${id}`,
    cacheSignature: signature,
    needsTranscode: videoMetadata.needsTranscode,
    livePhoto: isLivePhotoImage,
    liveVideoId: null,
    liveVideoName: null,
    liveVideoUrl: null,
    liveVideoDuration: null,
    liveVideoSize: null,
    livePhotoCompanion: isLivePhotoCompanion || undefined,
    livePhotoCompanionOf: null,
    liveIdentifiers: liveIdentifiers.length ? liveIdentifiers : undefined,
    contentIdentifiers:
      isVideo && videoMetadata.contentIdentifiers?.length
        ? videoMetadata.contentIdentifiers
        : undefined,
  };

  if (isLivePhotoImage) {
    applyLivePhotoFields(item, {
      absolutePath: liveInfo.companionVideoPath,
      name: liveInfo.companionVideoName,
    });
    item.liveIdentifiers = liveIdentifiers.length ? liveIdentifiers : undefined;
  } else if (isLivePhotoCompanion) {
    markLivePhotoCompanion(item, { absolutePath: liveInfo.companionImagePath });
  }

  return item;
}

function buildFolderTree(items) {
  const years = new Map();
  let uncategorizedCount = 0;

  for (const item of items) {
    if (!item.year) {
      uncategorizedCount += 1;
      continue;
    }

    if (!years.has(item.year)) {
      years.set(item.year, {
        year: item.year,
        key: `year-${item.year}`,
        label: `${item.year} 年`,
        count: 0,
        months: new Map(),
      });
    }

    const year = years.get(item.year);
    year.count += 1;

    if (item.month && item.monthKey) {
      if (!year.months.has(item.monthKey)) {
        year.months.set(item.monthKey, {
          month: item.month,
          key: item.monthKey,
          label: `${item.month} 月`,
          count: 0,
        });
      }

      year.months.get(item.monthKey).count += 1;
    }
  }

  const folders = [...years.values()]
    .sort((a, b) => a.year - b.year)
    .map((year) => ({
      ...year,
      months: [...year.months.values()].sort(
        (a, b) => a.month - b.month
      ),
    }));

  return { folders, uncategorizedCount };
}

function isMediaName(name) {
  const ext = path.extname(name).toLowerCase();
  return IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext);
}

function mediaSignature(paths) {
  return crypto.createHash('sha256').update(paths.sort().join('\0')).digest('hex');
}

async function buildDirectorySignature(root, previous) {
  const entries = [];
  const files = [];

  async function walk(directory) {
    let stat;
    let directoryEntries;

    try {
      stat = await fsp.stat(directory);
      directoryEntries = await fsp.readdir(directory, {
        withFileTypes: true,
      });
    } catch {
      return;
    }

    const relative = path.relative(root, directory) || '.';
    entries.push(`${relative}|${stat.mtimeMs}`);

    for (const entry of directoryEntries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        await walk(path.join(directory, entry.name));
      } else if (previous && entry.isFile() && isMediaName(entry.name)) {
        files.push(path.join(directory, entry.name));
      }
    }
  }

  await walk(root);

  if (!entries.length) {
    return null;
  }

  // Imports can preserve directory mtimes. Reuse the names from readdir
  // rather than opening or statting every photo on each launch.
  if (previous) {
    const expected = previous.catalog?.mediaSignature;
    if (expected) {
      if (mediaSignature(files) !== expected) return null;
    } else {
      // Older snapshots have no name digest. Include hidden Live Photo MOVs.
      const count = previous.catalog?.files ?? previous.byId.size;
      if (files.length !== count || !files.every(file => previous.byId.has(encodeId(file)))) return null;
    }
  }
  entries.sort();
  return crypto
    .createHash('sha1')
    .update(entries.join('\n'))
    .digest('hex');
}

const MAX_STREAM_PAGE = 512;

let stream = null;
let streamStart = null;

let revisionCounter = 0;

function nextRevision() {
  revisionCounter += 1;
  return revisionCounter;
}

function createStreamSession(root) {
  return {
    root,
    revision: nextRevision(),
    phase: 'idle',
    order: 'scan',
    slots: [],
    byId: new Map(),
    discovered: 0,
    available: 0,
    filled: 0,
    view: { items: [], days: [], indexById: new Map() },
    views: new Map(),
    scanFoldersCache: null,
    scanViews: new Map(),
    folders: [],
    uncategorizedCount: 0,
    scannedAt: null,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
    library: null,
    task: null,
    scanState: null,
    fromIndex: false,
    signature: null,
  };
}

function buildDays(items) {
  const days = [];
  let current = null;
  const cityCounts = new Map();

  let index = -1;
  for (const item of items) {
    index++;
    const key = localDayKey(item.takenAtMs);

    if (!current || current.key !== key) {
      if (current) {
        current.city = pickMainCity(cityCounts);
      }

      cityCounts.clear();
      current = { key, count: 0, itemStart: index, city: null };
      days.push(current);
    }

    current.count += 1;

    if (item.city) {
      cityCounts.set(item.city, (cityCounts.get(item.city) || 0) + 1);
    }
  }

  if (current) {
    current.city = pickMainCity(cityCounts);
  }

  return days;
}

function pickMainCity(cityCounts) {
  let mainCity = null;
  let mainCount = 0;

  for (const [city, count] of cityCounts) {
    if (count > mainCount) {
      mainCity = city;
      mainCount = count;
    }
  }

  return mainCity;
}

function createView(items) {
  return {
    items,
    days: buildDays(items),
    indexById: new Map(items.map((item, index) => [item.id, index])),
  };
}

function matchesFolder(item, filter) {
  if (filter === 'unclassified') {
    return !item.year;
  }

  if (filter.startsWith('year-')) {
    return item.year === Number(filter.slice(5));
  }

  return item.monthKey === filter;
}

function resolveView(session, filter) {
  const key = typeof filter === 'string' && filter ? filter : 'all';

  if (session.phase !== 'ready') {
    return {
      key,
      ready: false,
      view: {
        items:
          key === 'all' ? session.slots : getScanFilteredItems(session, key),
        days: [],
        indexById: session.byId,
      },
    };
  }

  if (key === 'all') {
    return { key, view: session.view, ready: true };
  }

  if (!session.views.has(key)) {
    if (session.views.size >= 4) session.views.delete(session.views.keys().next().value);
    session.views.set(
      key,
      session.catalog ? session.catalog.view(key) : createView(selectItems(session.view.items, key, matchesFolder, true))
    );
  }

  return { key, view: session.views.get(key), ready: true };
}

function publishLibrary(session, library, { fromIndex = false } = {}) {
  session.catalog = library.catalog;
  session.scanViews.clear();
  session.scanFoldersCache = null;
  session.slots = [];
  const items = library.items || [];
  session.view = session.catalog ? session.catalog.view('all') : createView(items);
  session.discovered = session.filled = session.view.items.length;
  session.byId = session.catalog || library.byId || new Map(items.map(item => [item.id,item]));
  session.views = new Map();
  session.folders = Array.isArray(library.folders) ? library.folders : [];
  session.uncategorizedCount = Number(library.uncategorizedCount) || 0;
  session.scannedAt = library.scannedAt || new Date().toISOString();
  session.library = library;
  session.signature = library.treeSignature || null;
  session.phase = 'ready';
  session.order = 'date';
  session.fromIndex = fromIndex;
  session.finishedAt = Date.now();
  session.revision = nextRevision();
}

async function runStreamingScan(session, previousLibrary) {
  const scanState = { canceled: false };
  session.scanState = scanState;
  activeScan = scanState;

  const reusableItems = previousLibrary?.catalog
    ? {size:previousLibrary.catalog.files, get:file=>previousLibrary.catalog.get(encodeId(file))}
    : new Map(Array.from(previousLibrary?.byId?.values() || [], item=>[item.absolutePath,item]));

  const pending = [];
  let nextJob = 0;
  let unchanged = Boolean(previousLibrary);
  const signatureEntries = [];
  let waiters = [];
  let discoveryDone = false;

  const wake = () => {
    const current = waiters;
    waiters = [];
    for (const resolve of current) {
      resolve();
    }
  };

  let batch = [];
  async function flushBatch() {
    const jobs = batch;
    batch = [];
    await Promise.all(jobs.map(async job => {
      const { absolutePath, liveInfo, index } = job;
      let stat;
      try {
        stat = await fsp.stat(absolutePath);
      } catch {
        unchanged = false;
        return;
      }
      throwIfScanCanceled(scanState);
      const old = reusableItems.get(absolutePath);
      const reuse = canReuse(old, absolutePath, stat, liveInfo);
      const item = await buildItem(absolutePath, session.root, scanState, old, liveInfo, stat, true);
      if (!item) return;
      session.byId.set(item.id, item);
      if (!job.companion) {
        session.slots[index] = item;
        session.available++;
      }
      if (reuse) {
        if (!job.companion) session.filled++;
      } else {
        unchanged = false;
        pending.push({ ...job, stat });
      }
    }));
    wake();
  }

  async function discover(directory) {
    throwIfScanCanceled(scanState);

    let stat;
    let entries;

    try {
      stat = await fsp.stat(directory);
      entries = await fsp.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'SCAN_CANCELED') {
        throw error;
      }

      console.warn(`跳过无法读取的文件夹：${directory}`, error.message);
      return;
    }

    signatureEntries.push(
      `${path.relative(session.root, directory) || '.'}|${stat.mtimeMs}`
    );

    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    const { imageCompanion, companionImage } = planLivePhotoPairs(
      entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
    );

    for (const entry of entries) {
      throwIfScanCanceled(scanState);
      if (batch.length >= 48) await flushBatch();

      if (entry.name.startsWith('.')) {
        continue;
      }

      const absolutePath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        if (batch.length) await flushBatch();
        await discover(absolutePath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      if (!isMediaName(entry.name)) {
        continue;
      }

      const companionVideoName = imageCompanion.get(entry.name);
      const companionImageName = companionImage.get(entry.name);

      if (companionImageName) {
        batch.push({
          index: -1,
          absolutePath,
          companion: true,
          liveInfo: {
            companionImagePath: path.join(directory, companionImageName),
          },
        });
        continue;
      }

      const index = session.slots.length;
      session.slots.push(null);
      session.discovered += 1;
      batch.push({
        index,
        absolutePath,
        liveInfo: companionVideoName
          ? {
              companionVideoPath: path.join(directory, companionVideoName),
              companionVideoName,
            }
          : null,
      });
    }
  }

  async function worker() {
    while (true) {
      throwIfScanCanceled(scanState);

      const job = pending[nextJob];
      if (job) pending[nextJob++] = null;

      if (!job) {
        if (discoveryDone) {
          return;
        }

        await new Promise((resolve) => waiters.push(resolve));
        continue;
      }

      let item = null;

      try {
        item = await buildItem(
          job.absolutePath,
          session.root,
          scanState,
          null,
          job.liveInfo,
          job.stat
        );
      } catch (error) {
        if (error.code === 'SCAN_CANCELED') {
          throw error;
        }

        console.warn(
          `跳过无法读取的文件：${path.basename(job.absolutePath)}`,
          error.message
        );
      }

      if (item) {
        session.byId.set(item.id, item);

        if (job.companion) {
          continue;
        }

        session.slots[job.index] = item;
        session.filled += 1;
      }
    }
  }

  async function produce() {
    try {
      await discover(session.root);
      await flushBatch();
    } finally {
      discoveryDone = true;
      wake();
    }
  }

  const results = await Promise.allSettled([
    produce(), ...Array.from({ length: SCAN_CONCURRENCY }, () => worker()),
  ]);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
  throwIfScanCanceled(scanState);

  signatureEntries.sort();
  const treeSignature = signatureEntries.length
    ? crypto.createHash('sha1').update(signatureEntries.join('\n')).digest('hex')
    : null;
  if (unchanged && session.byId.size === reusableItems.size && previousLibrary.catalog && !previousLibrary.catalog.transient &&
      previousLibrary.treeSignature === treeSignature && previousLibrary.catalog.current()) {
    publishLibrary(session, previousLibrary, { fromIndex: true });
    libraryCache = session.library;
    return session.library;
  }

  const items = session.slots.filter(Boolean);
  const restored = await linkLivePhotoCompanions(session);
  for (const item of restored) items.push(item);
  throwIfScanCanceled(scanState);
  items.sort((a, b) => a.takenAtMs - b.takenAtMs);
  const { folders, uncategorizedCount } = buildFolderTree(items);
  const library = {
    root: session.root,
    treeSignature,
    items,
    byId: session.byId,
    folders,
    uncategorizedCount,
    scannedAt: new Date().toISOString(),
  };

  const indexed = await writeLibraryIndex(library, () => throwIfScanCanceled(scanState));
  throwIfScanCanceled(scanState);
  publishLibrary(session, indexed || library, { fromIndex:false });
  libraryCache = session.library;
  return session.library;
}

function startStream(options = {}) {
  if (streamStart) {
    return streamStart;
  }

  const request = startStreamInternal(options).finally(() => {
    if (streamStart === request) streamStart = null;
  });
  streamStart = request;

  return streamStart;
}

async function startLibraryStream({ force = false } = {}) {
  const session = await startStream({ force });

  return {
    root: session.root,
    phase: session.phase,
    revision: session.revision,
  };
}

async function startStreamInternal({ force = false } = {}) {
  const generation = sourceGeneration;
  const root = await getPhotoRoot();
  if (generation !== sourceGeneration) throw createScanCanceledError();

  if (stream && stream.root !== root) {
    cancelCurrentScan();
    stream = null;
  }

  if (stream && !force && stream.phase !== 'error') {
    return stream;
  }

  if (stream && stream.phase === 'scanning') {
    cancelCurrentScan();
    await stream.task?.catch(() => {});
    if (generation !== sourceGeneration) throw createScanCanceledError();
    stream = null;
  }

  const session = createStreamSession(root);
  stream = session;

  if (!force && libraryCache && libraryCache.root === root) {
    publishLibrary(session, libraryCache, { fromIndex: false });
    return session;
  }

  let previous = libraryCache?.root === root ? libraryCache : await loadLibraryIndex(root);
  if (generation !== sourceGeneration) {
    previous?.catalog?.close();
    throw createScanCanceledError();
  }
  if (!force && previous && previous.treeSignature &&
      previous.treeSignature === await buildDirectorySignature(root, previous)) {
    if (!previous.catalog) {
      previous = await writeLibraryIndex(previous, () => {
        if (generation !== sourceGeneration) throw createScanCanceledError();
      }) || previous;
    }
    if (generation !== sourceGeneration) {
      previous.catalog?.close();
      throw createScanCanceledError();
    }
    publishLibrary(session, previous, { fromIndex:true });
    libraryCache = session.library;
    return session;
  }
  if (generation !== sourceGeneration) {
    previous?.catalog?.close();
    throw createScanCanceledError();
  }

  session.phase = 'scanning';
  session.startedAt = Date.now();
  session.revision = nextRevision();
  session.task = runStreamingScan(session, previous || null).catch((error) => {
    if (error?.code === 'SCAN_CANCELED') {
      session.phase = 'canceled';
      session.finishedAt = Date.now();
      return null;
    }

    session.phase = 'error';
    session.error = error?.message || String(error);
    session.finishedAt = Date.now();
    return null;
  }).finally(() => {
    if (previous?.catalog && previous.catalog !== libraryCache?.catalog) previous.catalog.close();
    previous = null;
    if (activeScan === session.scanState) {
      activeScan = null;
    }
  });

  return session;
}

function currentSession() {
  if (!streamStart && stream?.catalog && !stream.catalog.current()) clearLibraryCache();
  return streamStart || stream || startStream({});
}

async function getStreamSummary(
  filter = 'all',
  { foldersToken = null } = {}
) {
  const session = await currentSession();
  const { key, view, ready } = resolveView(session, filter);

  const tree = ready
    ? { folders: session.folders, uncategorizedCount: session.uncategorizedCount }
    : getScanFolders(session);
  const nextFoldersToken = scanFoldersToken(
    tree.folders,
    tree.uncategorizedCount
  );
  const foldersChanged =
    ready || nextFoldersToken !== foldersToken;

  let videoCount = view.videoCount || 0;
  let imageCount = session.catalog ? view.items.length-videoCount : 0;

  if (!session.catalog) for (const item of view.items) {
    if (!item) {
      continue;
    }

    if (item.type === 'image') {
      imageCount += 1;
    } else {
      videoCount += 1;
    }
  }

  return {
    root: session.root,
    revision: session.revision,
    phase: session.phase,
    scanning: session.phase === 'scanning',
    grouped: ready,
    order: ready ? 'date' : 'scan',
    filter: key,
    filterSupported: true,
    total: view.items.length,
    filled: ready ? view.items.length : session.filled,
    imageCount,
    videoCount,
    discovered: session.discovered,
    enriched: session.filled,
    available: ready ? view.items.length : session.available,
    days: ready ? view.days.length : 0,
    partialDays: false,
    folders: foldersChanged ? tree.folders : undefined,
    foldersToken: nextFoldersToken,
    uncategorizedCount: tree.uncategorizedCount,
    libraryTotal: ready ? session.view.items.length : session.slots.length,
    scannedAt: session.scannedAt,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt,
    fromIndex: session.fromIndex,
    error: session.error,
  };
}

function firstEmptySlot(slots) {
  let index = 0;

  while (index < slots.length && slots[index]) {
    index += 1;
  }

  return index;
}

function getScanFolders(session) {
  const cached = session.scanFoldersCache;

  if (
    cached &&
    cached.available === session.available &&
    cached.discovered === session.discovered
  ) {
    return cached;
  }

  const { folders, uncategorizedCount } = buildFolderTree(
    session.slots.filter(Boolean)
  );

  session.scanFoldersCache = {
    available: session.available,
    discovered: session.discovered,
    folders,
    uncategorizedCount,
  };

  return session.scanFoldersCache;
}

function scanFoldersToken(folders, uncategorizedCount = 0) {
  const hash = crypto.createHash('sha1');

  hash.update(`unclassified:${uncategorizedCount};`);

  for (const year of folders || []) {
    hash.update(`${year.key}:${year.count};`);

    for (const month of year.months || []) {
      hash.update(`${month.key}:${month.count};`);
    }
  }

  return hash.digest('hex').slice(0, 16);
}

function getScanFilteredItems(session, key) {
  const stamp = `${session.available}:${session.discovered}`;
  const cached = session.scanViews.get(key);

  if (cached && cached.stamp === stamp) {
    return cached.items;
  }

  const prefix = session.slots.slice(0, firstEmptySlot(session.slots));
  const items = selectItems(prefix, key, matchesFolder, false);
  if (session.scanViews.size >= 10) session.scanViews.delete(session.scanViews.keys().next().value);

  session.scanViews.set(key, { stamp, items });

  return items;
}

async function getStreamDays(filter = 'all', ratios = true) {
  const session = await currentSession();

  if (session.phase !== 'ready') {
    return {
      revision: session.revision,
      phase: session.phase,
      filter: filter && filter !== 'all' ? filter : 'all',
      total:
        filter && filter !== 'all'
          ? getScanFilteredItems(session, filter).length
          : session.slots.length,
      partial: true,
      days: [],
    };
  }

  const { key, view } = resolveView(session, filter);

  return {
    revision: session.revision,
    phase: session.phase,
    filter: key,
    total: view.items.length,
    partial: false,
    ratios: !ratios ? undefined : view.ratios ? view.ratios() : view.items.map(item => item.width && item.height ? Math.round(10000 * item.width / item.height) / 10000 : 1),
    days: view.days.map((day) => ({
      key: day.key,
      count: day.count,
      itemStart: day.itemStart,
      city: day.city,
    })),
  };
}

async function getStreamItems({ offset = 0, limit = 200, filter = 'all' } = {}) {
  const session = await currentSession();
  const { key, view, ready } = resolveView(session, filter);
  const list = view.items;
  const start = Math.max(
    0,
    Math.min(Math.floor(Number(offset) || 0), list.length)
  );
  const size = Math.max(
    0,
    Math.min(Math.floor(Number(limit) || 0), MAX_STREAM_PAGE)
  );

  return {
    revision: session.revision,
    phase: session.phase,
    order: ready ? 'date' : 'scan',
    filter: key,
    total: list.length,
    filled: ready ? list.length : session.filled,
    offset: start,
    limit: size,
    items: list.slice(start, start + size).map(toPublicItem),
  };
}

async function getStreamNeighbors(id, filter = 'all') {
  const session = await currentSession();

  if (session.phase !== 'ready') {
    return null;
  }

  const { key, view } = resolveView(session, filter);
  const index = view.indexById.get(id);

  if (typeof index !== 'number') {
    return null;
  }

  return {
    revision: session.revision,
    filter: key,
    index,
    total: view.items.length,
    previous: index > 0 ? toPublicItem(view.items.slice(index-1,index)[0]) : null,
    next:
      index + 1 < view.items.length
        ? toPublicItem(view.items.slice(index+1,index+2)[0])
        : null,
  };
}

async function getStreamItemsByIds(ids = []) {
  const session = await currentSession();
  const list = Array.isArray(ids) ? ids : String(ids).split(',');

  return list
    .map((id) => session.byId.get(String(id).trim()))
    .map(toPublicItem);
}

async function getItemById(id) {
  if (typeof id !== 'string' || !id) {
    return null;
  }

  const session = await currentSession();
  return session.byId.get(id) || null;
}

function catalogLibrary(root) {
  const catalog = libraryIndex.open(root,buildDays);
  if (!catalog) return null;
  if (catalog.version !== LIBRARY_INDEX_VERSION ||
      catalog.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) {
    catalog.close();
    return null;
  }
  return {root, catalog, byId:catalog, treeSignature:catalog.treeSignature, folders:catalog.folders,
    uncategorizedCount:catalog.uncategorizedCount, scannedAt:catalog.scannedAt};
}

async function writeLibraryIndex(library,check) {
  const companions =
    library.byId instanceof Map
      ? [...library.byId.values()].filter((item) => item.livePhotoCompanion)
      : [];

  const payload = {
    total: library.items.length,
    days: buildDays(library.items),
    reverseDays: buildDays(library.items.slice().reverse()),
    videoCount: library.items.reduce((sum,item)=>sum+(item.type==='video'),0),
    version: LIBRARY_INDEX_VERSION,
    root: library.root,
    treeSignature: library.treeSignature,
    scannedAt: library.scannedAt,
    folders: library.folders,
    uncategorizedCount: library.uncategorizedCount,
    items: companions.length
      ? [...library.items, ...companions]
      : library.items,
  };
  payload.mediaSignature = mediaSignature(payload.items.map(item => item.absolutePath));
  try {
    await libraryIndex.save(payload,check);
    return catalogLibrary(library.root);
  } catch (error) {
    if (error.code === 'SCAN_CANCELED') throw error;
    console.warn('保存图库索引失败：', error.message);
  }
}

async function readLibraryIndex(root) {
  let parsed;

  try {
    const indexed = catalogLibrary(root);
    if (indexed) return indexed;
    parsed = await libraryIndex.load(root);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('读取图库索引失败，将重新扫描：', error.message);
    }

    return null;
  }

  const indexVersion = Number(parsed?.version);

  if (
    !parsed ||
    ![2, 3, LIBRARY_INDEX_VERSION].includes(indexVersion) ||
    parsed.root !== root ||
    !Array.isArray(parsed.items) ||
    !Array.isArray(parsed.folders)
  ) {
    return null;
  }

  try {
    const rootStat = await fsp.stat(root);

    if (!rootStat.isDirectory()) {
      return null;
    }
  } catch {
    return null;
  }

  const allItems = parsed.items;

  if (
    !allItems.every(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.absolutePath === 'string' &&
        typeof item.takenAt === 'string' &&
        Number.isFinite(item.takenAtMs)
    )
  ) {
    return null;
  }

  let treeSignature =
    typeof parsed.treeSignature === 'string'
      ? parsed.treeSignature
      : null;

  if (!treeSignature) {
    treeSignature = await buildDirectorySignature(root);
  }

  const needsRelink =
    indexVersion < LIVE_PHOTO_INDEX_VERSION ||
    allItems.some(
      (item) => item.livePhoto === undefined && item.livePhotoCompanion === undefined
    );
  const { items, companions } = needsRelink
    ? await relinkLivePhotosInItems(allItems)
    : {
        items: allItems.filter((item) => !item.livePhotoCompanion),
        companions: allItems.filter((item) => item.livePhotoCompanion),
      };

  const tree = needsRelink
    ? buildFolderTree(items)
    : {
        folders: parsed.folders,
        uncategorizedCount: Number(parsed.uncategorizedCount) || 0,
      };

  return {
    root,
    indexVersion,
    treeSignature,
    items,
    byId: new Map(
      [...items, ...companions].map((item) => [item.id, item])
    ),
    folders: tree.folders,
    uncategorizedCount: tree.uncategorizedCount,
    scannedAt: parsed.scannedAt || new Date().toISOString(),
  };
}

function loadLibraryIndex(root) {
  if (indexLoadPromise && indexLoadRoot === root) {
    return indexLoadPromise;
  }

  indexLoadRoot = root;
  indexLoadPromise = readLibraryIndex(root).finally(() => {
    if (indexLoadRoot === root) {
      indexLoadPromise = null;
      indexLoadRoot = null;
    }
  });

  return indexLoadPromise;
}

async function getLibrary(force = false) {
  const session = await startStream({ force });

  if (session.phase === 'ready' && session.library) {
    return session.catalog ? {...session.library,items:session.view.items.slice()} : session.library;
  }

  if (session.task) {
    await session.task;
  }

  if (session.phase === 'ready' && session.library) {
    return session.catalog ? {...session.library,items:session.view.items.slice()} : session.library;
  }

  if (session.phase === 'canceled') {
    throw createScanCanceledError();
  }

  throw new Error(session.error || '扫描照片文件夹失败');
}

function clearLibraryCache() {
  if (stream?.phase !== 'scanning') libraryCache?.catalog?.close();
  libraryCache = null;
  cancelCurrentScan();
  sourceGeneration++;
  stream = null;
  streamStart = null;
}

async function indexUsage() {
  const current = await getPhotoRoot();
  const result = libraryIndex.usage();
  for (const folder of result.folders) {
    folder.current = folder.root === current;
    folder.scanning = folder.root === stream?.root && stream.phase === 'scanning';
  }
  return result;
}

function clearIndex(root,token) {
  if (streamStart || (stream?.root === root && stream.phase === 'scanning')) {
    throw Object.assign(new Error('图库正在读取，请等待扫描结束后刷新。'), {status:409});
  }
  const active = libraryCache?.root === root && libraryCache.catalog;
  const {copy,compacted} = libraryIndex.remove(root,token,active ? buildDays : null);
  if (copy) {
    libraryCache = {...libraryCache,catalog:copy,byId:copy};
    if (stream?.catalog === active) publishLibrary(stream,libraryCache);
    active.close();
  }
  return {compacted};
}

async function clearCache(kind) {
  if (kind === 'all' || kind === 'previews') clearHeicSources();
  return cache.clear(kind);
}

async function getImageSource(item, options, signal) {
  if (['.heic', '.heif'].includes(`.${item.extension.toLowerCase()}`)) {
    if (options.directory === THUMBS_DIR && process.env.ALBUM3_VIEWER) {
      try { return await require('./native-thumb')(item.absolutePath); }
      catch { /* No embedded thumbnail. */ }
    }
    signal.throwIfAborted();
    return heicSource(item, options.directory === PREVIEWS_DIR, signal);
  }

  return item.absolutePath;
}

function cachedImagePath(item, directory, suffix) {
  const key = crypto.createHash('sha1').update(item.cacheSignature + '|' + suffix).digest('hex');
  return path.join(directory, key + '.jpg');
}

async function getRenderedImage(item, options, signal) {
  if (!item || item.type !== 'image') {
    throw new Error('这个项目没有可用的图片');
  }

  const {
    directory,
    jobs,
    suffix,
    size,
    fit,
    quality,
    chromaSubsampling,
  } = options;

  const cachePath = cachedImagePath(item, directory, suffix);
  const hit = await cache.lookup(cachePath);
  if (hit) return hit;

  return jobs.request(cachePath, signal, async active => {
    await fsp.mkdir(directory, { recursive:true });
    active.throwIfAborted();
    const source = await getImageSource(item, options, active);
    active.throwIfAborted();
    const tempPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;

    try {
      const jpegOptions = { quality, progressive: true };

      if (chromaSubsampling) {
        jpegOptions.chromaSubsampling = chromaSubsampling;
      }

      const pipeline = typeof source.rotate === 'function' ? source : sharp(source, { failOn: 'none' });
      await pipeline
        .rotate()
        .resize(size, size, {
          fit,
          position: 'centre',
          withoutEnlargement: true,
        })
        .flatten({ background: '#000000' })
        .jpeg(jpegOptions)
        .toFile(tempPath);

      active.throwIfAborted();
      await fsp.rename(tempPath, cachePath);
      await cache.written(cachePath);
      return cachePath;
    } catch (error) {
      await fsp.rm(tempPath, { force: true }).catch(() => {});
      throw error;
    }
  });
}

function prepareThumbnailCache() {
  if (!thumbnailCacheReady) {
    thumbnailCacheReady = (async () => {
      await fsp.mkdir(THUMBS_DIR, { recursive: true });

      let version = '';

      try {
        version = (
          await fsp.readFile(THUMBNAIL_VERSION_FILE, 'utf8')
        ).trim();
      } catch {
      }

      if (version === THUMBNAIL_CACHE_VERSION) {
        return;
      }

      const entries = await fsp.readdir(THUMBS_DIR, {
        withFileTypes: true,
      });
      const oldFiles = entries
        .filter(
          (entry) =>
            entry.isFile() && /^[a-f0-9]{40}\.jpg$/.test(entry.name)
        )
        .map((entry) => path.join(THUMBS_DIR, entry.name));

      for (let index = 0; index < oldFiles.length; index += 50) {
        await Promise.all(
          oldFiles
            .slice(index, index + 50)
            .map((file) => fsp.rm(file, { force: true }))
        );
      }

      await fsp.writeFile(
        THUMBNAIL_VERSION_FILE,
        THUMBNAIL_CACHE_VERSION,
        'utf8'
      );
    })().catch((error) => {
      console.warn('清理旧缩略图缓存失败：', error.message);
      thumbnailCacheReady = null;
    });
  }

  return thumbnailCacheReady;
}

async function getThumbnail(item, signal) {
  if (!item) {
    throw new Error('这个项目没有可用的缩略图');
  }

  signal?.throwIfAborted();
  await prepareThumbnailCache();

  if (item.type === 'video') {
    return getVideoThumbnail(item, signal);
  }

  return getRenderedImage(item, {
    directory: THUMBS_DIR,
    jobs: thumbnailJobs,
    suffix: 'thumb-full5',
    size: 512,
    fit: 'inside',
    quality: 84,
  }, signal);
}

function getPreview(item, signal) {
  return getRenderedImage(item, {
    directory: PREVIEWS_DIR,
    jobs: previewJobs,
    suffix: 'preview-v2',
    size: 2560,
    fit: 'inside',
    quality: 90,
    chromaSubsampling: '4:4:4',
  }, signal);
}

function runFfmpeg(args, logPath, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    if (!FFMPEG_PATH) {
      reject(new Error('没有找到 FFmpeg'));
      return;
    }

    let logHandle;

    try {
      logHandle = fs.openSync(logPath, 'w');
    } catch (error) {
      reject(error);
      return;
    }

    let finished = false;
    const stop = () => ffmpegProcess.kill();
    const finish = async (code, spawnError) => {
      signal.removeEventListener('abort', stop);
      if (finished) {
        return;
      }

      finished = true;

      try {
        fs.closeSync(logHandle);
      } catch {
      }

      let detail = '';

      if (code !== 0 || spawnError) {
        try {
          detail = (await fsp.readFile(logPath, 'utf8'))
            .trim()
            .split('\n')
            .slice(-3)
            .join(' ');
        } catch {
        }
      }

      await fsp.rm(logPath, { force: true }).catch(() => {});

      if (code === 0 && !spawnError) {
        resolve();
        return;
      }

      reject(
        spawnError ||
          new Error(detail || `FFmpeg 退出码 ${code}`)
      );
    };

    let ffmpegProcess;

    try {
      ffmpegProcess = spawn(FFMPEG_PATH, args, {
        windowsHide: true,
        stdio: ['ignore', 'ignore', logHandle],
      });
    } catch (error) {
      finish(-1, error);
      return;
    }

    signal.addEventListener('abort', stop, {once:true});
    ffmpegProcess.on('error', (error) => {
      finish(-1, error);
    });

    ffmpegProcess.on('close', (code) => {
      finish(code, null);
    });
  });
}

async function transcodeVideo(item, outputPath, color, hover, signal) {
  const stamp = `${process.pid}.${Date.now()}`;
  const tempPath = `${outputPath}.${stamp}.tmp.mp4`;
  const logPath = `${outputPath}.${stamp}.log`;
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    item.absolutePath,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    ...videoColor.encodeArgs(color, hover ? 'hover' : 'play'),
    '-c:v',
    'libx264',
    '-preset',
    hover ? 'ultrafast' : 'veryfast',
    '-crf',
    '17',
    '-vsync', 'vfr',
    '-pix_fmt',
    'yuv420p',
    ...(hover ? ['-an'] : ['-c:a', 'aac', '-b:a', '192k']),
    '-movflags',
    '+faststart',
    '-max_muxing_queue_size',
    '1024',
    tempPath,
  ];

  try {
    await runFfmpeg(args, logPath, signal);
    signal.throwIfAborted();
    await fsp.rename(tempPath, outputPath);
    await cache.written(outputPath);
    return outputPath;
  } catch (error) {
    await fsp.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function getVideoThumbnail(item, signal) {

  const cacheKey = crypto
    .createHash('sha1')
    .update(`${item.cacheSignature}|video-poster-sdr8`)
    .digest('hex');
  const cachePath = path.join(THUMBS_DIR, `${cacheKey}.jpg`);

  const hit = await cache.lookup(cachePath);
  if (hit) return hit;
  return videoThumbnailJobs.request(cacheKey, signal, async active => {
    await fsp.mkdir(THUMBS_DIR, {recursive:true});
    active.throwIfAborted();
    const stamp = `${process.pid}.${Date.now()}`;
    const framePath = `${cachePath}.${stamp}.frame.png`;
    const tempPath = `${cachePath}.${stamp}.tmp.jpg`;
    const logPath = `${cachePath}.${stamp}.log`;
    try {
      const crop = await capturePoster(item.absolutePath, framePath).catch(() => null);
      active.throwIfAborted();
      if (!crop) {
        const filter = videoColor.filter(await videoColor.profile(item, active), 'poster');
        await runFfmpeg([
          '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', item.absolutePath,
          '-map', '0:v:0', '-frames:v', '1', '-vf', filter, '-compression_level', '1', framePath,
        ], logPath, active);
      }
      active.throwIfAborted();
      const image = sharp(framePath, { failOn: 'none' });
      if (crop) image.extract(crop);
      await image
        .resize(512, 512, {
          fit: 'inside',
          position: 'centre',
          withoutEnlargement: true,
        })
        .flatten({ background: '#000000' })
        .jpeg({ quality: 90, chromaSubsampling: '4:4:4', progressive: true })
        .toFile(tempPath);
      active.throwIfAborted();
      await fsp.rename(tempPath, cachePath);
      await cache.written(cachePath);
      return cachePath;
    } finally {
      await fsp.rm(framePath, { force: true }).catch(() => {});
      await fsp.rm(tempPath, { force: true }).catch(() => {});
    }
  });
}

async function getVideoPlayback(item, hover = false, tryNative = false, signal) {
  if (!item || item.type !== 'video') throw new Error('这个项目不是视频');
  signal?.throwIfAborted();
  const stat = await fsp.stat(item.absolutePath);
  const signature = [item.absolutePath, stat.size, stat.mtimeMs].join('|');
  if (signature !== item.cacheSignature) {
    item = {...item, size:stat.size, cacheSignature:signature, needsTranscode:undefined};
  }
  const suffix = hover ? 'hover' : 'full';
  const key = crypto.createHash('sha1').update(item.cacheSignature + '|video-sdr6-' + suffix).digest('hex');
  const file = path.join(VIDEOS_DIR, key + '.mp4');
  const hit = await cache.lookup(file);
  if (hit) return hit;

  const started = Date.now();
  // Native and fallback requests can disagree about browser codec support.
  // Only share the encode after choosing whether to use the original.
  if (hover && tryNative) {
    const meta = await videoColor.describe(item, signal);
    signal?.throwIfAborted();
    if (meta.color === '709' && meta.codec === 'hevc') return item.absolutePath;
  }
  return videoJobs.request(key, signal, async active => {
    const ready = await cache.lookup(file);
    if (ready) return ready;
    const color = await videoColor.profile(item, active);
    active.throwIfAborted();
    const needsTranscode = videoColor.needsMapping(color) || (item.needsTranscode ?? (await readVideoMetadata(
      item.absolutePath, item.cacheSignature, path.extname(item.absolutePath).toLowerCase(), item.size
    )).needsTranscode);
    if (!needsTranscode) return item.absolutePath;

    // The card preloads 170 ms before playback. Ignore brief pointer crossings.
    const delay = 70 - (Date.now() - started);
    if (hover && delay > 0) await wait(delay, undefined, {signal:active});
    active.throwIfAborted();
    await fsp.mkdir(VIDEOS_DIR, {recursive:true});
    return transcodeVideo(item, file, color, hover, active);
  });
}

async function viewerPage({filter,id,token,center}) {
  const session = await currentSession();
  let view, index;
  if (token) {
    view = session.viewerPages?.get(token);
    index = Number(center);
    if (!view || !Number.isSafeInteger(index)) return null;
  } else {
    if (typeof id !== 'string') return null;
    view = resolveView(session, filter).view;
    if (session.phase !== 'ready') {
      // Keep scan order stable if the date index is published mid-navigation.
      const ids = [];
      for (const item of view.items) if (item) ids.push(item.id);
      index = ids.indexOf(id);
      view = {items:{length:ids.length, slice:(a,b)=>ids.slice(a,b).map(key=>session.byId.get(key))}};
    } else index = view.indexById.get(id);
    if (index == null || index < 0) return null;
    token = crypto.randomUUID();
    session.viewerPages ??= new Map();
    if (session.viewerPages.size >= 2) session.viewerPages.delete(session.viewerPages.keys().next().value);
    session.viewerPages.set(token,view);
  }
  const total = view.items.length;
  if (index < 0 || index >= total) return null;
  const start = Math.max(0,Math.min(index-48,total-96));
  const items = view.items.slice(start,start+96);
  if (items.some(item=>!item)) return null;
  return {index,total,start,token,items};
}

async function viewerList(filter) {
  const session = await currentSession();
  return resolveView(session, filter).view.items.slice().filter(Boolean);
}

async function updateFavorite(id, enabled) {
  const session = await currentSession();
  if (!session.byId.has(id)) return false;
  setFavorite(id, enabled);
  session.views.clear();
  session.scanViews.clear();
  return true;
}

module.exports = {
  indexUsage,
  clearIndex,
  probeVideoWithFfmpeg,
  updateFavorite,
  viewerList,
  viewerPage,
  thumbnailName: item => path.basename(cachedImagePath(item, THUMBS_DIR, item.type === 'video' ? 'video-poster-sdr8' : 'thumb-full5')),
  getLibrary,
  clearLibraryCache,
  cancelCurrentScan,
  getCacheInfo: cache.info,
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
};
