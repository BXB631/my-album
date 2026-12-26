const fs = require('node:fs');
const path = require('node:path');

const MAX_BYTES = 2 * 1024 * 1024;

function startFileLog(file) {
  if (!file || typeof file !== 'string') {
    return null;
  }

  const target = path.resolve(file);

  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });

    if (fs.statSync(target).size > MAX_BYTES) {
      fs.rmSync(target, { force: true });
    }
  } catch {
  }

  let stream;

  try {
    stream = fs.createWriteStream(target, { flags: 'a' });
  } catch {
    return null;
  }

  const append = (chunk) => {
    try {
      stream.write(chunk);
    } catch {
    }
  };

  append(`\n===== ${new Date().toISOString()} 启动 =====\n`);

  for (const name of ['stdout', 'stderr']) {
    const original = process[name].write.bind(process[name]);

    process[name].write = (chunk, encoding, callback) => {
      append(typeof chunk === 'string' ? chunk : Buffer.from(chunk));
      return original(chunk, encoding, callback);
    };
  }

  return stream;
}

module.exports = { startFileLog };