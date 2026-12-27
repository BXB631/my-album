const { readMovie } = require('./iso-media');

const readings = new WeakMap();
let fallback = Promise.resolve();
async function readDuration(item) {
  if (/^(mp4|m4v|mov)$/i.test(item.extension)) {
    const seconds = await readMovie(item, true);
    if (seconds > 0) return seconds;
  }
  const probe = () => require('./media').probeVideoWithFfmpeg(item.absolutePath);
  fallback = fallback.then(probe, probe);
  return (await fallback)?.duration || null;
}

module.exports = function duration(item) {
  if (item.duration > 0) return item.duration;
  if (!readings.has(item)) {
    readings.set(item, readDuration(item).then(seconds => {
      if (seconds > 0) item.duration = seconds;
      return seconds;
    }).catch(() => null));
  }
  return readings.get(item);
};
