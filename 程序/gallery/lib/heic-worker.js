
const { parentPort } = require('node:worker_threads');
const { encodeHeicJpeg } = require('./heic-jpeg');
const { readHeifColor, attachIccToJpeg } = require('./heic-color');

parentPort.on('message', async (message) => {
  try {
    const source = Buffer.from(message.buffer);
    const jpeg = await encodeHeicJpeg(source, message.quality);
    const color = readHeifColor(source);
    const tagged = attachIccToJpeg(jpeg, color.icc);

    parentPort.postMessage(
      {
        id: message.id,
        jpeg: tagged,
        iccBytes: color.icc ? color.icc.length : 0,
        colourType: color.colourType,
      },
      [tagged.buffer]
    );
  } catch (error) {
    parentPort.postMessage({
      id: message.id,
      error: error.message || 'HEIC 转换失败',
    });
  }
});