const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./app-paths');

const file = path.join(DATA_DIR, 'favorites.json');

function readFavorites() {
  try {
    return new Set(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return new Set();
  }
}

let favorites;
function isFavorite(id) {
  try {
    favorites ??= readFavorites();
    return favorites.has(id);
  } catch {
    return false;
  }
}

function setFavorite(id, enabled) {
  const next = readFavorites();
  if (enabled) next.add(id);
  else next.delete(id);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify([...next]));
  fs.renameSync(tmp, file);
  favorites = next;
}

function selectItems(list, key, matchesFolder, ready) {
  const [folder, kind, order, ...parts] = key.split('|');
  const term = parts.join('|').trim().toLowerCase();
  const result = list.filter(item => {
    if (!item || (folder !== 'all' && !matchesFolder(item, folder))) return false;
    if (kind === 'video' && item.type !== 'video') return false;
    if (kind === 'live' && !item.livePhoto) return false;
    if (kind === 'favorites' && !isFavorite(item.id)) return false;
    if (!term) return true;
    const date = new Date(item.takenAtMs);
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return [item.name, item.city, item.device, local.toISOString().slice(0, 10)]
      .join(' ').toLowerCase().includes(term);
  });
  if (ready && order === 'desc') result.reverse();
  return result;
}

function favoriteIds() {
  favorites ??= readFavorites();
  return favorites;
}

module.exports = { favoriteIds, selectItems, isFavorite, setFavorite };
