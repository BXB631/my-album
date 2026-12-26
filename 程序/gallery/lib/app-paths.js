const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROJECT_DIR = path.join(__dirname, '..');

function trimmed(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function installDirFromEnv() {
  const value = trimmed(process.env.MY_ALBUM_INSTALL_DIR);

  if (value) {
    return path.resolve(value);
  }

  const parent = path.dirname(PROJECT_DIR);

  if (fs.existsSync(path.join(parent, 'runtime', 'node.exe'))) {
    return parent;
  }

  return null;
}

const INSTALL_DIR = installDirFromEnv();

function userFallbackRoot() {
  const localAppData = trimmed(process.env.LOCALAPPDATA);

  return localAppData
    ? path.join(localAppData, '我的相册')
    : path.join(os.homedir() || os.tmpdir(), '我的相册');
}

function isWritable(target) {
  let probe = path.resolve(target);

  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);

    if (parent === probe) {
      return false;
    }

    probe = parent;
  }

  try {
    fs.accessSync(probe, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const PATH_NOTES = [];

function resolveDirectory({ envName, installSub, projectSub, what }) {
  const fromEnv = trimmed(process.env[envName]);

  if (fromEnv) {
    return path.resolve(fromEnv);
  }

  if (INSTALL_DIR) {
    const wanted = path.join(INSTALL_DIR, installSub);

    if (isWritable(wanted)) {
      return wanted;
    }

    const fallback = path.join(userFallbackRoot(), installSub);

    PATH_NOTES.push(
      `${what}：安装目录 ${wanted} 不可写，已改用 ${fallback}（装在 Program Files 下时会出现这种情况）`
    );

    return fallback;
  }

  return path.join(PROJECT_DIR, projectSub);
}

const DATA_DIR = resolveDirectory({
  envName: 'MY_ALBUM_DATA_DIR',
  installSub: 'data',
  projectSub: 'data',
  what: '索引和设置',
});

const CACHE_DIR = resolveDirectory({
  envName: 'MY_ALBUM_CACHE_DIR',
  installSub: 'cache',
  projectSub: 'cache',
  what: '缓存',
});

function defaultPhotosDir() {
  const fromEnv = trimmed(process.env.MY_ALBUM_DEFAULT_PHOTOS);

  if (fromEnv) {
    return path.resolve(fromEnv);
  }

  if (INSTALL_DIR) {
    return path.join(INSTALL_DIR, 'photos');
  }

  return path.join(PROJECT_DIR, 'photos');
}

const DEFAULT_PHOTOS_DIR = defaultPhotosDir();

module.exports = {
  PROJECT_DIR,
  INSTALL_DIR,
  DATA_DIR,
  CACHE_DIR,
  DEFAULT_PHOTOS_DIR,
  IS_INSTALLED: Boolean(INSTALL_DIR),
  PATH_NOTES,
  isWritable,
};