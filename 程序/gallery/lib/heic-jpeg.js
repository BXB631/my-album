const decode = require('heic-decode');
const sharp = require('sharp');

async function encodeHeicJpeg(buffer, quality) {
  const { data, width, height } = await decode({ buffer });
  const pixels = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return sharp(pixels, { raw: { width, height, channels: 4 } })
    .removeAlpha()
    .jpeg({ quality: Math.round(quality * 100), chromaSubsampling: '4:4:4' })
    .toBuffer();
}

module.exports = { encodeHeicJpeg };
