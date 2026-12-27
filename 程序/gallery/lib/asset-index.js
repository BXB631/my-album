'use strict';

const { deflateRawSync, inflateRawSync } = require('node:zlib');
const { randomUUID } = require('node:crypto');
const { setImmediate: yieldTurn } = require('node:timers/promises');
const { favoriteIds } = require('./gallery-view');

function schema(db) {
  db.exec(`
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS catalogs (
      library INTEGER PRIMARY KEY, root TEXT NOT NULL UNIQUE, header TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS assets (
      library INTEGER NOT NULL, pos INTEGER NOT NULL, id TEXT NOT NULL,
      year INTEGER, month TEXT, video INTEGER NOT NULL, live INTEGER NOT NULL,
      taken INTEGER NOT NULL, city TEXT, ratio REAL NOT NULL, search TEXT NOT NULL,
      payload BLOB NOT NULL, PRIMARY KEY(library,pos)
    );
    CREATE INDEX IF NOT EXISTS asset_id ON assets(library,id);
    CREATE INDEX IF NOT EXISTS asset_year ON assets(library,year,pos);
    CREATE INDEX IF NOT EXISTS asset_month ON assets(library,month,pos);
    CREATE INDEX IF NOT EXISTS asset_video ON assets(library,video,pos);
    CREATE INDEX IF NOT EXISTS asset_live ON assets(library,live,pos);
  `);
}

// URLs are deterministic and repeat the full base64 path several times.
function unpack(row) {
  if (!row) return null;
  const item = JSON.parse(inflateRawSync(row.payload));
  item.id = row.id;
  item.thumbUrl = '/api/thumb/' + row.id + '?v=3';
  item.previewUrl = item.type === 'image' ? '/api/preview/' + row.id : null;
  item.videoUrl = item.type === 'video' ? '/api/video/' + row.id : null;
  item.fileUrl = '/api/file/' + row.id;
  item.liveVideoUrl = item.liveVideoId ? '/api/video/' + item.liveVideoId : null;
  return item;
}

async function save(db, snapshot, check) {
  const {items, ...header} = snapshot;
  schema(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    // Free legacy pages inside the same transaction. A failed conversion rolls back both tables.
    db.prepare('DELETE FROM libraries WHERE root=?').run(header.root);
    header.token = randomUUID();
    header.zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    header.files = items.length;
    const {library} = db.prepare(`INSERT INTO catalogs(root,header) VALUES (?,?)
      ON CONFLICT(root) DO UPDATE SET header=excluded.header RETURNING library`)
      .get(header.root, JSON.stringify(header));
    const write = db.prepare(`INSERT INTO assets VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(library,pos) DO UPDATE SET
        id=excluded.id, year=excluded.year, month=excluded.month, video=excluded.video,
        live=excluded.live, taken=excluded.taken, city=excluded.city, ratio=excluded.ratio,
        search=excluded.search, payload=excluded.payload
      WHERE id<>excluded.id OR payload<>excluded.payload OR search<>excluded.search`);
    for (let pos=0; pos<items.length; pos++) {
      if (pos && pos % 512 === 0) { await yieldTurn(); check?.(); }
      const {id,thumbUrl,previewUrl,fileUrl,liveVideoUrl,videoUrl,...item} = items[pos];
      const date = new Date(item.takenAtMs);
      const day = new Date(+date-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
      const text = [item.name,item.city,item.device,day].join(' ').toLowerCase();
      const ratio = item.width && item.height ? Math.round(10000*item.width/item.height)/10000 : 1;
      write.run(library,pos,id,item.year || null,item.monthKey || null,+(item.type==='video'),
        +!!item.livePhoto,item.takenAtMs,item.city || null,ratio,text,deflateRawSync(JSON.stringify(item),{level:1}));
    }
    db.prepare('DELETE FROM assets WHERE library=? AND pos>=?').run(library,items.length);
    check?.();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function open(db, root, buildDays) {
  db.exec('PRAGMA busy_timeout=3000');
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='catalogs'").get()) return;
  const row = db.prepare('SELECT library,header FROM catalogs WHERE root=?').get(root);
  if (!row) return;
  const {library} = row;
  const header = JSON.parse(row.header);
  const {total,videoCount} = header;
  const byId = db.prepare('SELECT pos,id,payload FROM assets WHERE library=? AND id=?');
  const position = db.prepare('SELECT pos FROM assets WHERE library=? AND id=?');
  const range = db.prepare('SELECT id,payload FROM assets WHERE library=? AND pos>=? AND pos<? ORDER BY pos');
  const one = db.prepare('SELECT id,payload FROM assets WHERE library=? AND pos=?');
  const dataVersion = db.prepare('PRAGMA data_version');
  let version = dataVersion.get().data_version;
  const catalog = {
    ...header,
    close() { if (db.isOpen) db.close(); },
    current() {
      const now = dataVersion.get().data_version;
      if (now === version) return true;
      const value = db.prepare('SELECT header FROM catalogs WHERE library=?').get(library);
      if (!value || JSON.parse(value.header).token !== header.token) return false;
      version = now;
      return true;
    },
    get: id => unpack(byId.get(library,id)),
    has: id => !!position.get(library,id),
    view(key) {
      const [folder,kind,order,...parts] = key.split('|');
      const term = parts.join('|').trim().toLowerCase();
      const desc = order === 'desc';
      const where = ['library=?','pos<?'];
      const args = [library,total];
      if (folder === 'unclassified') where.push('year IS NULL');
      else if (folder.startsWith('year-')) { where.push('year=?'); args.push(Number(folder.slice(5))); }
      else if (folder !== 'all') { where.push('month=?'); args.push(folder); }
      if (kind === 'live') where.push('live=1');
      if (kind === 'video') where.push('video=1');
      if (kind === 'favorites') {
        where.push('id IN (SELECT value FROM json_each(?))');
        args.push(JSON.stringify([...favoriteIds()]));
      }
      if (term) { where.push('instr(search,?)>0'); args.push(term); }
      const clause = ' FROM assets WHERE ' + where.join(' AND ') + ' ORDER BY pos ' + (desc?'DESC':'ASC');
      let days = desc ? header.reverseDays : header.days;
      let videos = videoCount, length = total, positions;
      if (where.length > 2) {
        // Only integer offsets survive a filter. Full records are read on demand.
        const offsets = [];
        videos = 0;
        const summary = db.prepare('SELECT pos,taken AS takenAtMs,city,video'+clause);
        function* rows() {
          for (const record of summary.iterate(...args)) {
            offsets.push(record.pos);
            videos += record.video;
            yield record;
          }
        }
        days = buildDays(rows());
        positions = Int32Array.from(offsets);
        length = positions.length;
      }
      const items = {
        length,
        slice(start=0,end=length) {
          end = Math.min(end,length);
          if (end<=start) return [];
          if (positions) return Array.from(positions.subarray(start,end), pos => unpack(one.get(library,pos)));
          const rows = range.all(library,desc?length-end:start,desc?length-start:end);
          return (desc ? rows.reverse() : rows).map(unpack);
        }
      };
      function find(id) {
        const pos = position.get(library,id)?.pos;
        if (pos == null || pos >= total) return;
        if (!positions) return desc ? length-1-pos : pos;
        let a=0,b=length;
        while (a<b) {
          const mid = (a+b)>>>1;
          if (positions[mid] === pos) return mid;
          if (desc ? positions[mid]>pos : positions[mid]<pos) a=mid+1;
          else b=mid;
        }
      }
      function ratios() {
        const sql = 'SELECT json_group_array(ratio) AS list FROM (SELECT ratio'+clause+')';
        return JSON.parse(db.prepare(sql).get(...args).list);
      }
      return {items,days,videoCount:videos,indexById:{get:find},ratios};
    }
  };
  return catalog;
}

module.exports = { open, save, unpack, schema };
