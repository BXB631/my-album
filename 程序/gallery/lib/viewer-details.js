const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const exifr = require('exifr');
const { getCity } = require('./city-lookup');

function size(bytes) {
  if (!bytes) return null;
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
}
function time(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toLocaleString('zh-CN', {hour12:false}) : null;
}
async function details(item, companion) {
  const file = item.absolutePath;
  const stat = await fs.stat(file);
  let data = {}, stream;
  if (item.type === 'video') {
    stream = await require('./media').probeVideoWithFfmpeg(file).catch(() => null);
  } else {
    const meta = await sharp(file).metadata().catch(() => null);
    const raw = meta?.exif;
    const input = raw ? raw.subarray(raw.toString('ascii',0,4)==='Exif' ? 6 : 0) : file;
    data = await exifr.parse(input).catch(() => null) || {};
  }
  const { FNumber:f, FocalLengthIn35mmFormat:mm, FocalLength:lens, ExposureTime:exposure } = data;
  const date = time(data.DateTimeOriginal || data.CreateDate);
  const lat = data.latitude ?? item.latitude;
  const lng = data.longitude ?? item.longitude;
  const gps = Number.isFinite(lat) && Number.isFinite(lng);
  const exposureText = exposure && (exposure < 1 ? '1/' + Math.round(1/exposure) : exposure) + ' s';
  const rows = [
    ['拍摄设备',item.device || [data.Make,data.Model].filter(Boolean).join(' ')],
    [date || item.dateSource === 'exif' ? '拍摄时间' : item.dateSource === 'filename' ? '文件名时间' : '文件时间',
      date || time(item.takenAt || stat.mtime)],
    ['光圈 / 焦距',[f && 'ƒ/' + Number(f.toFixed(2)), mm ? mm + ' mm（等效）' : lens && Number(lens.toFixed(2)) + ' mm'].filter(Boolean).join('  ·  ')],
    ['快门 / 感光度',[exposureText,data.ISO && 'ISO ' + data.ISO].filter(Boolean).join('  ·  ')],
    ['镜头', data.LensModel || item.lens],
    ['拍摄地点',gps && (item.city || getCity(lat,lng))],
    ['经纬度',gps && lat.toFixed(6) + ', ' + lng.toFixed(6)],
    ['视频编码', (item.videoCodec || stream?.codec)?.toUpperCase()],
    ['时长', (item.duration || stream?.duration) && (item.duration || stream.duration).toFixed(2) + ' 秒'],
    ['实况视频', companion && path.basename(companion)],
    ['实况大小',companion && size((await fs.stat(companion).catch(()=>null))?.size)],
    ['文件名',path.basename(file)],
    ['文件大小',size(stat.size)],
    ['修改时间',time(stat.mtime)],
    ['所在文件夹',path.dirname(file)],
  ];
  return rows.filter(([,value])=>value).map(row=>row.map(s=>String(s).replace(/[\r\n\t]/g,' ')).join('\t')).join('\n');
}
module.exports = details;
if (require.main === module) {
  details({absolutePath:process.argv[2],type:process.argv[3]},process.argv[4])
    .then(result=>process.stdout.write(result)).catch(()=>{process.exitCode=1;});
}
