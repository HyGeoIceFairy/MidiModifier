'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, Menu } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Worker } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');
const { MAX_FILE_SIZE } = require('./midi.cjs');
const { atomicWrite } = require('./files.cjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'midimodifier', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
let window,
  worker,
  currentFile = null,
  lastExport = null,
  busy = false,
  closing = false;
const jobs = new Map();
const devUrl =
  !app.isPackaged && process.env.MIDIMODIFIER_DEV_URL === 'http://127.0.0.1:5173'
    ? process.env.MIDIMODIFIER_DEV_URL
    : null;

function startWorker() {
  const activeWorker = new Worker(path.join(__dirname, 'worker.cjs'));
  worker = activeWorker;
  activeWorker.on('message', ({ jobId, result, error }) => {
    if (activeWorker !== worker) return;
    const job = jobs.get(jobId);
    if (!job) return;
    clearTimeout(job.timer);
    jobs.delete(jobId);
    error ? job.reject(new Error(error)) : job.resolve(result);
  });
  activeWorker.on('error', () => failWorker(activeWorker));
  activeWorker.on('exit', (code) => {
    if (code !== 0 && !closing) failWorker(activeWorker);
  });
}

function failWorker(failedWorker) {
  if (failedWorker !== worker) return;
  worker = null;
  for (const job of jobs.values()) {
    clearTimeout(job.timer);
    job.reject(new Error('处理进程意外退出。请重新导入 MIDI 后再试。'));
  }
  jobs.clear();
  currentFile = null;
}

function runWorker(payload) {
  if (!worker || worker.threadId === -1) startWorker();
  const activeWorker = worker;
  return new Promise((resolve, reject) => {
    const jobId = randomUUID();
    const timer = setTimeout(() => {
      activeWorker.terminate();
      failWorker(activeWorker);
    }, 45_000);
    jobs.set(jobId, { resolve, reject, timer });
    activeWorker.postMessage({ ...payload, jobId });
  });
}

function errorMessage(error) {
  const messages = {
    EACCES: '没有权限访问此文件或目录。请换一个位置再试。',
    EPERM: '文件正在被占用，或没有访问权限。请关闭占用它的程序再试。',
    ENOSPC: '磁盘空间不足。请清理空间或换一个输出位置。',
    ENOENT: '文件或目录已不存在。请重新选择。',
    EBUSY: '文件正在被占用。请关闭占用它的程序后重试。',
  };
  return messages[error.code] || error.message || '操作失败，请重试。';
}

function handle(channel, operation, lock = true) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (
      !window ||
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame
    )
      return { ok: false, error: '请求来源无效。' };
    const url = event.senderFrame.url;
    if (!(devUrl ? url === `${devUrl}/` || url === devUrl : url.startsWith('midimodifier://app/')))
      return { ok: false, error: '请求来源无效。' };
    if (lock && busy) return { ok: false, error: '正在处理文件，请稍候。' };
    if (lock) busy = true;
    try {
      return { ok: true, data: await operation(...args) };
    } catch (error) {
      return { ok: false, error: errorMessage(error) };
    } finally {
      if (lock) busy = false;
    }
  });
}

async function loadFile(filePath) {
  if (typeof filePath !== 'string' || !/\.(midi?|xm)$/i.test(filePath))
    throw new Error('请选择 .mid、.midi 或 .xm 格式的文件。');
  const stat = await fs.stat(filePath);
  const canonicalPath = await fs.realpath(filePath);
  if (!stat.isFile()) throw new Error('请选择一个 MIDI 或 XM 文件。');
  if (stat.size > MAX_FILE_SIZE) throw new Error('文件超过 64 MB。请分割或简化文件后再导入。');
  // Read through a bounded handle to enforce the limit even if a file grows
  // between stat and read. No unbounded allocation from an untrusted file.
  const fileHandle = await fs.open(filePath, 'r');
  let bytes;
  try {
    const data = Buffer.alloc(stat.size + 1);
    let position = 0;
    while (position < data.length) {
      const { bytesRead } = await fileHandle.read(data, position, data.length - position, position);
      if (!bytesRead) break;
      position += bytesRead;
    }
    if (position > stat.size) throw new Error('文件在读取过程中发生变化。请保存完成后重新导入。');
    bytes = data.subarray(0, position);
  } finally {
    await fileHandle.close();
  }
  const id = randomUUID();
  const info = await runWorker({ type: 'analyze', id, bytes, xm: /\.xm$/i.test(filePath) });
  currentFile = { id, name: path.basename(filePath), path: canonicalPath, size: bytes.length };
  return { ...currentFile, info };
}

function registerHandlers() {
  handle('midi:open', async (xmOnly) => {
    const choice = await dialog.showOpenDialog(window, {
      title: xmOnly ? '选择 XM 模块' : '选择 MIDI 或 XM 文件',
      properties: ['openFile'],
      filters: xmOnly
        ? [{ name: 'XM 模块', extensions: ['xm'] }]
        : [
            { name: 'MIDI 和 XM 文件', extensions: ['mid', 'midi', 'xm'] },
            { name: 'MIDI 文件', extensions: ['mid', 'midi'] },
            { name: 'XM 模块', extensions: ['xm'] },
          ],
    });
    return choice.canceled ? null : loadFile(choice.filePaths[0]);
  });
  handle('midi:drop', loadFile);
  handle('midi:unload', (id) => {
    if (currentFile?.id !== id) return;
    currentFile = null;
    lastExport = null;
    worker?.postMessage({ type: 'unload', id });
  });
  handle('midi:demo', async (xm) => {
    const id = randomUUID();
    const name = xm ? 'Glass Harbor.xm' : 'Afternoon sketch.mid';
    const bytes = xm ? await fs.readFile(path.join(__dirname, '../assets', name)) : null;
    const info = await runWorker(
      bytes ? { type: 'analyze', id, bytes, xm: true } : { type: 'demo', id },
    );
    currentFile = { id, name, path: null, size: bytes?.length ?? info.byteLength };
    return { ...currentFile, info };
  });
  handle('midi:export', async ({ id, ...options } = {}) => {
    const { mode, bpm } = options;
    if (!currentFile || id !== currentFile.id) throw new Error('请先导入 MIDI 文件。');
    const converted = await runWorker({ type: 'convert', id, options });
    const suffix =
      mode === 'original'
        ? /\.xm$/i.test(currentFile.name)
          ? 'converted'
          : 'edited'
        : mode === 'split'
          ? 'drums-split'
          : mode === 'regrid'
            ? `${bpm}bpm-regrid`
            : mode === 'relative'
              ? `${bpm}bpm-scaled`
              : `${bpm}bpm`;
    const stem = path.basename(currentFile.name, path.extname(currentFile.name));
    const folder = currentFile.path ? path.dirname(currentFile.path) : app.getPath('documents');
    const choice = await dialog.showSaveDialog(window, {
      title: mode === 'split' ? '导出拆分后的 MIDI' : '导出 MIDI · 选择保存位置',
      defaultPath: path.join(folder, `${stem}_${suffix}.mid`),
      filters: [{ name: 'MIDI 文件', extensions: ['mid', 'midi'] }],
      properties: ['showOverwriteConfirmation', 'createDirectory'],
    });
    if (choice.canceled || !choice.filePath) return null;
    let destination = choice.filePath;
    if (!/\.midi?$/i.test(destination)) destination += '.mid';
    const canonical = await fs.realpath(destination).catch(async (error) => {
      if (error.code !== 'ENOENT') throw error;
      return path.join(await fs.realpath(path.dirname(destination)), path.basename(destination));
    });
    if (currentFile.path && canonical.toLowerCase() === currentFile.path.toLowerCase())
      throw new Error('请选择其他文件名，以保留原始 MIDI 文件。');
    // Do not replace a symlink/hardlink destination that resolves to the source.
    if (currentFile.path) {
      const maybeStat = async (filePath) =>
        fs.stat(filePath).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
      const [sourceStat, destinationStat] = await Promise.all([
        maybeStat(currentFile.path),
        maybeStat(destination),
      ]);
      if (
        sourceStat &&
        destinationStat &&
        sourceStat.dev === destinationStat.dev &&
        sourceStat.ino === destinationStat.ino
      )
        throw new Error('输出位置指向原始文件，请选择其他文件名。');
    }
    await atomicWrite(destination, converted.bytes);
    lastExport = destination;
    return {
      path: destination,
      name: path.basename(destination),
      bpm: converted.info.initialBpm,
      seconds: converted.info.seconds,
      size: converted.bytes.length,
      splitTracks: converted.splitTracks,
    };
  });
  handle(
    'midi:reveal',
    () => {
      if (lastExport) shell.showItemInFolder(lastExport);
    },
    false,
  );
  handle('window:minimize', () => window.minimize(), false);
  handle(
    'window:maximize',
    () => (window.isMaximized() ? window.unmaximize() : window.maximize()),
    false,
  );
  handle('window:close', () => window.close(), false);
}

async function createWindow() {
  window = new BrowserWindow({
    width: 1320,
    height: 900,
    minWidth: 1040,
    minHeight: 740,
    frame: false,
    title: 'MidiModifier',
    backgroundColor: '#111216',
    icon: path.join(__dirname, '../assets/icon.ico'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  await (devUrl ? window.loadURL(devUrl) : window.loadURL('midimodifier://app/index.html'));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app
    .whenReady()
    .then(async () => {
      Menu.setApplicationMenu(null);
      const root = path.resolve(__dirname, '../dist');
      protocol.handle('midimodifier', (request) => {
        const url = new URL(request.url);
        if (url.hostname !== 'app') return new Response('', { status: 403 });
        let resolved;
        try {
          resolved = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
        } catch {
          return new Response('', { status: 400 });
        }
        if (!resolved.startsWith(root + path.sep)) return new Response('', { status: 403 });
        return net.fetch(pathToFileURL(resolved).toString());
      });
      app.on('web-contents-created', (_event, contents) => {
        contents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
          callback(false),
        );
        contents.session.setPermissionCheckHandler(() => false);
      });
      startWorker();
      registerHandlers();
      await createWindow();
    })
    .catch((error) => {
      dialog.showErrorBox('MidiModifier 无法启动', errorMessage(error));
      app.quit();
    });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    closing = true;
    worker?.terminate();
  });
}
