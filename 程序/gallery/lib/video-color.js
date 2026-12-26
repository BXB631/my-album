const { spawn } = require('node:child_process');
const path = require('node:path');
const ffmpeg = path.resolve(__dirname, '../../ffmpeg.exe');
const MediaJobs = require('./media-jobs');
const probes = new MediaJobs(2);
const profiles = new Map();

function identify(line) {
  if (/arib-std-b67/.test(line)) return 'hlg';
  if (/smpte2084/.test(line)) return 'pq';
  if (/smpte432/.test(line)) return 'p3';
  if (/bt2020/.test(line)) return 'wide';
  if (/bt709/.test(line)) return '709';
  return 'other';
}

function probe(file, signal) {
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, ['-nostdin', '-hide_banner', '-i', file],
      { windowsHide: true, stdio: ['ignore','ignore','pipe'] });
    let output = '';
    const stop = () => proc.kill();
    const timer = setTimeout(stop, 10000);
    signal?.addEventListener('abort', stop, {once:true});
    proc.stderr.on('data', chunk => { if (output.length < 262144) output += chunk; });
    proc.once('error', reject);
    proc.once('close', () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) return reject(signal.reason);
      const video = output.split(/\r?\n/).find(line => /Stream #.*Video:/.test(line));
      if (!video) return reject(new Error('无法读取视频颜色信息'));
      const codec = /Video:\s*(\w+)/i.exec(video)?.[1]?.toLowerCase();
      resolve({color:identify(video), codec});
    });
  });
}

async function describe(item, signal) {
  signal?.throwIfAborted();
  const key = item.cacheSignature || item.absolutePath;
  if (profiles.has(key)) return profiles.get(key);
  return probes.request(key, signal, async active => {
    const result = await probe(item.absolutePath, active);
    if (profiles.size >= 512) profiles.delete(profiles.keys().next().value);
    profiles.set(key, result);
    return result;
  });
}

async function profile(item, signal) {
  return (await describe(item, signal)).color;
}

function needsMapping(color) {
  return ['hlg', 'pq', 'p3', 'wide'].includes(color);
}

function filter(color, mode) {
  const poster = mode === 'poster';
  const small = poster || mode === 'hover';
  const size = small ? 'w=512:h=-2:' : '';
  const hdr = color === 'hlg' || color === 'pq';
  const steps = [];
  if (hdr) {
    steps.push('zscale=' + size + 't=linear:npl=203', 'format=gbrpf32le', 'zscale=p=709',
      'tonemap=mobius:param=0.3:peak=4.9261:desat=2');
  }
  if (hdr || needsMapping(color) || (poster && color === '709')) {
    const output = poster ? 'm=gbr:r=full' : 'm=709:r=limited';
    steps.push('zscale=' + (hdr ? '' : size) + 'p=709:t=' + (hdr ? 'iec61966-2-1' : '709') +
      ':' + output + ':d=ordered');
    if (poster) steps.push('format=gbrp', 'format=rgb24');
  } else if (small) steps.push('scale=512:-2');
  if (!poster) steps.push('pad=ceil(iw/2)*2:ceil(ih/2)*2', 'format=yuv420p');
  return steps.join(',');
}

function encodeArgs(color, mode) {
  const args = ['-vf', filter(color, mode)];
  if (needsMapping(color)) args.push('-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-colorspace', 'bt709', '-color_range', 'tv');
  return args;
}

if (require.main === module) {
  probe(process.argv[2]).then(({color}) => {
    process.stdout.write(encodeArgs(color, 'play').join(' '));
  }).catch(() => { process.exitCode = 1; });
}

module.exports = { describe, profile, filter, encodeArgs, needsMapping };
