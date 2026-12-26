'use strict';
module.exports = db => {
  const old = db.prepare("SELECT snapshot FROM libraries WHERE root LIKE '%202607'").get();
  if (old) return JSON.parse(old.snapshot);
  const {library,header} = db.prepare("SELECT library,header FROM catalogs WHERE root LIKE '%202607'").get();
  const rows = db.prepare('SELECT id,payload FROM assets WHERE library=? ORDER BY pos').all(library);
  return {...JSON.parse(header),items:rows.map(require('../../程序/gallery/lib/asset-index').unpack)};
};
