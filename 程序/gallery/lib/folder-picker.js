const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { CACHE_DIR } = require('./app-paths');

const SCRIPT_PATH = path.join(__dirname, 'folder-picker.ps1');
const PICKER_TIMEOUT_MS = 15 * 60 * 1000;

function pickerExe() {
  const candidates = [
    path.join(__dirname, '..', 'picker', 'MyAlbumPicker.exe'),
    path.join(__dirname, '..', 'build', 'picker', 'MyAlbumPicker.exe'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

function workParents() {
  const cacheParent = path.dirname(CACHE_DIR);
  const windowsDir = process.env.WINDIR || 'C:\\Windows';
  const programData = process.env.ProgramData || 'C:\\ProgramData';

  const candidates = [
    path.join(CACHE_DIR, 'picker-'),
    path.join(cacheParent, 'picker-'),
    path.join(os.tmpdir(), 'my-album-picker-'),
    path.join(windowsDir, 'Temp', 'my-album-picker-'),
    path.join(programData, 'my-album-picker-'),
  ];

  const seen = new Set();

  return candidates.filter((candidate) => {
    const key = path.dirname(candidate).toLowerCase();

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

async function makeWorkDir() {
  const attempts = [];
  const failures = [];

  for (const prefix of workParents()) {
    attempts.push(path.dirname(prefix));

    try {
      await fsp.mkdir(path.dirname(prefix), { recursive: true });
      return await fsp.mkdtemp(prefix);
    } catch (error) {
      failures.push(`${path.dirname(prefix)}（${error.code || error.message}）`);
    }
  }

  throw new Error(
    `建不了文件夹选择窗口需要的临时目录，这些位置都试过了：\r\n${failures.join('\r\n')}\r\n` +
      '请检查缓存目录的写入权限和磁盘剩余空间，再重新选择文件夹。'
  );
}

function waitForPicker(child, logFd, logPath) {
  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = async (exitCode, spawnError) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);

      try {
        fs.closeSync(logFd);
      } catch {
      }

      if (spawnError) {
        reject(spawnError);
        return;
      }

      if (exitCode === 0) {
        resolve();
        return;
      }

      if (exitCode === 2) {
        resolve('canceled');
        return;
      }

      let detail = '';

      try {
        detail = (await fsp.readFile(logPath, 'utf8'))
          .trim()
          .split('\n')
          .slice(-4)
          .join(' ');
      } catch {
      }

      reject(new Error(detail || `文件夹选择窗口异常退出（${exitCode}）`));
    };

    const timer = setTimeout(() => {
      child.kill();
      finish(-1, new Error('文件夹选择超时，请重试'));
    }, PICKER_TIMEOUT_MS);

    child.once('error', (error) => finish(-1, error));
    child.once('close', (code) => finish(code, null));
  });
}

async function pickFolder({ initialPath = '' } = {}) {
  if (process.platform !== 'win32') {
    throw new Error('系统文件夹选择窗口目前只支持 Windows');
  }

  const tempDir = await makeWorkDir();
  const resultPath = path.join(tempDir, 'selected.txt');
  const logPath = path.join(tempDir, 'picker.log');
  const logFd = fs.openSync(logPath, 'w');

  try {
    const exe = pickerExe();
    const child = exe
      ? spawn(
          exe,
          [
            `/out=${resultPath}`,
            `/initial=${initialPath || ''}`,
            '/description=选择存放照片的文件夹',
          ],
          { cwd: __dirname, windowsHide: true, stdio: ['ignore', logFd, logFd] }
        )
      : spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-STA',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            SCRIPT_PATH,
            '-ResultPath',
            resultPath,
            '-InitialPath',
            initialPath || '',
            '-Description',
            '选择存放照片的文件夹',
          ],
          { cwd: __dirname, windowsHide: true, stdio: ['ignore', logFd, logFd] }
        );

    const result = await waitForPicker(child, logFd, logPath);

    if (result === 'canceled') {
      return { canceled: true };
    }

    let selectedPath = '';

    try {
      selectedPath = (await fsp.readFile(resultPath, 'utf8')).trim();
    } catch {
      throw new Error('没有读取到所选文件夹，请重试');
    }

    if (!selectedPath) {
      return { canceled: true };
    }

    return { canceled: false, path: selectedPath };
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { pickFolder, makeWorkDir, workParents, pickerExe };
