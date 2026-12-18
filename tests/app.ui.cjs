'use strict';
const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDemo, parseMidi } = require('../electron/midi.cjs');
const { writeMidi } = require('midi-file');
const { makeXm } = require('./xm-fixture.cjs');
let desktop, page, directory;

test.beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'midimodifier-ui-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.MIDIMODIFIER_DEV_URL;
  const executablePath = process.env.MIDIMODIFIER_TEST_EXECUTABLE;
  desktop = await electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), `--user-data-dir=${path.join(directory, 'profile')}`],
    env,
  });
  page = await desktop.firstWindow();
});
test.afterAll(async () => {
  await desktop?.close();
  if (directory) await fs.rm(directory, { recursive: true, force: true });
});

test('desktop import, preview, conversion, canceled save and invalid MIDI', async () => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await expect(page.getByRole('heading', { name: '把 MIDI 或 XM 拖到这里' })).toBeVisible();
  await expect(page.getByRole('button', { name: '导出 MIDI' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/start.png', scale: 'css' });
  await page.getByRole('button', { name: '试用示例旋律' }).click();
  await expect(page.getByRole('heading', { name: 'Afternoon sketch.mid' })).toBeVisible();
  await expect(page.getByRole('button', { name: '保留原始速度' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(
    await page
      .getByRole('button', { name: '导出 MIDI' })
      .evaluate((button) => button.getBoundingClientRect().bottom <= window.innerHeight),
  ).toBe(true);
  await page.screenshot({ path: 'test-results/editor.png', scale: 'css' });
  await expect(page.getByRole('button', { name: '导出 MIDI' })).toBeEnabled();
  await page.getByRole('button', { name: '速度', exact: true }).click();
  await expect(page.getByRole('img', { name: '原始速度与目标速度对比' })).toBeVisible();
  await page.getByRole('button', { name: '保留变速，按比例调整' }).click();
  await page.getByRole('button', { name: '2× 倍速' }).click();
  await expect(page.getByRole('textbox', { name: '目标 BPM' })).toHaveValue('240');
  await page.getByRole('textbox', { name: '目标 BPM' }).fill('123.45');
  await page.getByRole('button', { name: '文件详情' }).click();
  await expect(page.getByText('Soft keys', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '文件详情' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'test-results/loaded.png', scale: 'css' });

  const destination = path.join(directory, 'converted.mid');
  await desktop.evaluate(({ dialog }, destination) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
  }, destination);
  await page.getByRole('button', { name: '导出 MIDI' }).click();
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const output = parseMidi(await fs.readFile(destination));
  expect(output.info.totalNotes).toBe(160);
  expect(output.info.tempoChanges).toBe(2);
  expect(output.info.initialBpm).toBeCloseTo(123.45, 2);

  await page.getByRole('button', { name: '关闭导出提示' }).click();
  await page.getByRole('button', { name: '校正假 BPM，保持时长' }).click();
  await page.getByRole('textbox', { name: '目标 BPM' }).fill('182');
  await expect(page.getByText('播放速度', { exact: true })).toBeVisible();
  await expect(
    page.getByText('请导入原始 MIDI。导出后将 FL 工程 BPM 设为 182。', { exact: false }),
  ).toBeVisible();
  const targetGraphHeight = await page
    .getByRole('img', { name: '原始速度与目标速度对比' })
    .locator('path')
    .nth(1)
    .evaluate((path) => path.getBBox().height);
  expect(targetGraphHeight).toBe(0);
  await page.getByRole('button', { name: '音符', exact: true }).click();
  await expect(page.getByText('导出时重算拍点，保持播放时长')).toBeVisible();
  await page.getByRole('button', { name: '导出 MIDI' }).click();
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const regridded = parseMidi(await fs.readFile(destination));
  expect(regridded.info.initialBpm).toBeCloseTo(182, 2);
  expect(regridded.info.tempoChanges).toBe(0);
  expect(regridded.info.totalNotes).toBe(160);
  expect(regridded.info.notes[0].end).toBe(364);
  expect(regridded.info.seconds).toBeCloseTo(parseMidi(createDemo()).info.seconds, 3);
  expect(await page.evaluate(() => localStorage.getItem('tempo-mode'))).toBe('regrid');
  await page.screenshot({ path: 'test-results/regrid.png', scale: 'css' });

  await desktop.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  await page.getByRole('button', { name: '导出 MIDI' }).click();
  await expect(page.getByRole('button', { name: '导出 MIDI' })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('textbox', { name: '目标 BPM' }).fill('1000');
  await expect(page.getByRole('button', { name: '导出 MIDI' })).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('请输入 4–999 BPM');
  await page.getByRole('textbox', { name: '目标 BPM' }).fill('128');
  await page.getByRole('button', { name: '统一为固定速度' }).click();

  const invalid = path.join(directory, 'invalid.mid');
  await fs.writeFile(invalid, 'invalid MIDI file content');
  await desktop.evaluate(({ dialog }, invalid) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [invalid] });
  }, invalid);
  await page.getByRole('button', { name: '更换 MIDI 文件' }).click();
  await expect(page.getByRole('alert')).toContainText('MThd');
  // A failed import keeps the previous parsed score usable.
  await expect(page.getByRole('heading', { name: 'Afternoon sketch.mid' })).toBeVisible();
  await page.getByRole('button', { name: '关闭错误提示' }).click();

  const source = path.join(directory, 'source.mid');
  await fs.writeFile(source, createDemo());
  await desktop.evaluate(({ dialog }, source) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
  }, source);
  await page.keyboard.press('Control+o');
  await expect(page.getByRole('heading', { name: 'source.mid' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '目标 BPM' })).toHaveValue('120');
  await page.getByRole('textbox', { name: '目标 BPM' }).fill('128');
  await desktop.evaluate(({ dialog }, source) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: source });
  }, source);
  await page.getByRole('button', { name: '导出 MIDI' }).click();
  await expect(page.getByRole('alert')).toContainText('保留原始 MIDI');
  expect(await fs.readFile(source)).toEqual(createDemo());
  await page.getByRole('button', { name: '关闭错误提示' }).click();

  await desktop.evaluate(({ dialog }, destination) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
  }, destination);
  await page.keyboard.press('Control+Shift+s');
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const fixed = parseMidi(await fs.readFile(destination));
  expect(fixed.info.tempoChanges).toBe(0);
  expect(fixed.info.initialBpm).toBeCloseTo(128, 2);

  // The imported snapshot remains exportable if another app moves the input.
  await fs.unlink(source);
  await page.getByRole('button', { name: '关闭导出提示' }).click();
  await page.getByRole('button', { name: '导出 MIDI' }).click();
  await expect(page.getByText('MIDI 已保存')).toBeVisible();

  await page.getByRole('button', { name: '使用指南' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();

  await desktop.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].setSize(1040, 740);
  });
  await page.getByRole('button', { name: '校正假 BPM，保持时长' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: 'test-results/minimum-window.png', scale: 'css' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(
    false,
  );
  expect(
    await page
      .getByRole('button', { name: '导出 MIDI' })
      .evaluate((button) => button.getBoundingClientRect().bottom <= window.innerHeight),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test('splits an imported drum channel with a separate export action', async () => {
  const source = path.join(directory, 'kit.mid');
  const destination = path.join(directory, 'kit_drums-split.mid');
  const notes = (channel, pitches) =>
    pitches.flatMap((noteNumber) => [
      { deltaTime: 0, type: 'noteOn', channel, noteNumber, velocity: 90 },
      { deltaTime: 120, type: 'noteOff', channel, noteNumber, velocity: 0 },
    ]);
  const bytes = Buffer.from(
    writeMidi({
      header: { format: 1, ticksPerBeat: 480 },
      tracks: [
        [
          { deltaTime: 0, type: 'setTempo', microsecondsPerBeat: 600000 },
          { deltaTime: 0, type: 'endOfTrack' },
        ],
        [
          { deltaTime: 0, type: 'trackName', text: 'Kit' },
          ...notes(0, [60]),
          ...notes(9, [36, 38, 42]),
          { deltaTime: 12, type: 'endOfTrack' },
        ],
      ],
    }),
  );
  await fs.writeFile(source, bytes);
  await desktop.evaluate(
    ({ dialog }, { source, destination }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [source] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    },
    { source, destination },
  );
  await page.keyboard.press('Control+o');
  await expect(page.getByRole('heading', { name: 'kit.mid' })).toBeVisible();
  await page.getByRole('textbox', { name: '目标 BPM' }).fill('1000');
  await expect(page.getByRole('button', { name: '导出 MIDI', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '拆分鼓轨', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '拆分鼓轨' });
  const channels = dialog.getByRole('combobox', { name: '要拆分的通道' });
  const exportButton = dialog.getByRole('button', { name: '导出拆分后的 MIDI' });
  await expect(dialog.getByRole('combobox', { name: '鼓组所在轨道' })).toHaveValue('1');
  await expect(channels).toHaveValue('10');
  await channels.selectOption('1');
  await expect(exportButton).toBeDisabled();
  await channels.selectOption('10');
  await expect(dialog.getByText('按音高生成 3 条轨道', { exact: false })).toBeVisible();
  await exportButton.click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText('已保存 3 条拆分后的鼓轨')).toBeVisible();
  const { info } = parseMidi(await fs.readFile(destination));
  expect(info.tracks.map((track) => track.name)).toEqual([
    '',
    'Kit',
    'Bass Drum 1 (36)',
    'Acoustic Snare (38)',
    'Closed Hi-Hat (42)',
  ]);
  expect(info.notes.map(({ track, pitch }) => [track, pitch])).toEqual([
    [1, 60],
    [2, 36],
    [3, 38],
    [4, 42],
  ]);
  expect(info.initialBpm).toBe(100);
  expect(await fs.readFile(source)).toEqual(bytes);
});

test('XM shortcut, playback, A/B comparison, undo, export and recent files', async () => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const source = path.join(directory, 'Soft Lights.XM');
  const destination = path.join(directory, 'converted-xm.mid');
  const pattern = Array.from({ length: 64 }, (_, i) => [
    49 + [0, 4, 7, 11, 9, 7, 4, 2][i % 8],
    1,
    0,
    15,
    i < 32 ? 125 : 100,
    ...(i % 4 === 0 ? [37, 1, 48, 0, 0] : [128]),
  ]);
  const xm = makeXm({ channels: 2, patterns: [pattern] });
  await fs.writeFile(source, xm);
  await desktop.evaluate(
    ({ dialog }, { source, destination }) => {
      dialog.showOpenDialog = async (_win, opts) => ({
        canceled: opts.filters[0].extensions[0] !== 'xm',
        filePaths: [source],
      });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    },
    { source, destination },
  );
  await button('返回首页').click();
  await page.getByRole('button', { name: /XM 转 MIDI/ }).click();
  await expect(page.getByRole('heading', { name: 'Soft Lights.XM' })).toBeVisible();
  await expect(page.getByText('XM → MIDI')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '目标 BPM' })).toHaveValue('125');
  await button('导出 MIDI').click();
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const original = parseMidi(await fs.readFile(destination)).info;
  expect(original.tempoChanges).toBe(1);
  expect(original.totalNotes).toBe(80);
  expect(original.seconds).toBeCloseTo(8.64, 3);
  await button('关闭导出提示').click();
  await button('播放').click();
  const position = page.getByRole('slider', { name: '播放位置' });
  await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(0);
  await page.keyboard.press('Space');
  await expect(button('播放')).toBeVisible();
  await button('回到开头').click();
  await expect(position).toHaveValue('0');
  await button('+12').click();
  const pitch = page.getByRole('slider', { name: '移调半音' });
  await expect(pitch).toHaveValue('12');
  await page.keyboard.press('Control+z');
  await expect(pitch).toHaveValue('0');
  await page.keyboard.press('Control+y');
  await expect(pitch).toHaveValue('12');
  await page.getByRole('slider', { name: '音符力度' }).press('ArrowRight');
  await button('独听 XM 01 · Glass Bell').click();
  await button('原曲').click();
  await expect(button('原曲')).toHaveAttribute('aria-pressed', 'true');
  await button('修改后').click();
  await page.getByTitle('切换浅色主题').click();
  await page.screenshot({
    path: 'test-results/xm-light.png',
    scale: 'css',
    animations: 'disabled',
  });
  await button('导出 MIDI').click();
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const result = parseMidi(await fs.readFile(destination)).info;
  expect(result.totalNotes).toBe(64);
  expect(result.notes[0].pitch).toBe(72);
  expect(result.notes[0].velocity).toBe(96);
  expect(result.seconds).toBe(original.seconds);
  expect(await fs.readFile(source)).toEqual(xm);
  await button('返回首页').click();
  await page.getByRole('button', { name: /^Soft Lights/ }).click();
  await expect(pitch).toHaveValue('0');
  await button('返回首页').click();
  await button('清空记录').click();
  await expect(page.getByText('最近打开')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/light-start.png', scale: 'css' });
  expect(errors).toEqual([]);
});

test('large track lists, presets, muting, failed XM import and release on close', async () => {
  const source = path.join(directory, 'ensemble.xm');
  const invalid = path.join(directory, 'truncated.xm');
  const destination = path.join(directory, 'ensemble.mid');
  const row = Array.from({ length: 6 }, (_, i) => [49 + i, 1, 0, 0, 0]).flat();
  await fs.writeFile(source, makeXm({ channels: 6, patterns: [[row]] }));
  await fs.writeFile(invalid, Buffer.from('Extended Module: '));
  await desktop.evaluate(
    ({ dialog }, { source, invalid, destination }) => {
      const files = [source, invalid];
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [files.shift()] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
    },
    { source, invalid, destination },
  );
  await page.keyboard.press('Control+o');
  const search = page.getByRole('searchbox', { name: '搜索轨道' });
  await search.fill('CH 4');
  await expect(page.locator('.track')).toHaveCount(1);
  await page.getByRole('button', { name: '静音 XM 04 · Glass Bell' }).click();
  await search.fill('');
  await expect(page.locator('.track')).toHaveCount(6);
  await page.getByRole('button', { name: '统一为固定速度' }).click();
  await page.getByRole('combobox', { name: '常用 BPM' }).selectOption('140');
  await page.keyboard.press('Control+o');
  await expect(page.getByRole('alert')).toContainText('XM');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+s');
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const result = parseMidi(await fs.readFile(destination)).info;
  expect(result.initialBpm).toBeCloseTo(140, 2);
  expect(result.totalNotes).toBe(5);
  expect(result.notes.some((n) => n.channel === 4)).toBeFalsy();
  await page.getByRole('button', { name: '返回首页' }).click();
  await expect(page.getByRole('heading', { name: '把 MIDI 或 XM 拖到这里' })).toBeVisible();
});

test('bundled XM, pitch inspector, region loop and full length export', async () => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const button = (name) => page.getByRole('button', { name, exact: true });
  const destination = path.join(directory, 'demo.mid');
  await desktop.evaluate(({ BrowserWindow, dialog }, filePath) => {
    BrowserWindow.getAllWindows()[0].setSize(1320, 900);
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, destination);
  await button('XM 示例').click();
  await expect(page.getByRole('heading', { name: 'Glass Harbor.xm' })).toBeVisible();
  expect(
    await page.locator('.options').evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeLessThanOrEqual(1);
  await expect(page.locator('.track')).toHaveCount(5);
  await page.getByTitle('切换深色主题').click();
  const canvas = await page.locator('canvas').boundingBox();
  const x = (value) => canvas.x + 44 + value * (canvas.width - 44);
  const y = canvas.y + canvas.height * 0.5;
  const noteY = await page.locator('canvas').evaluate((c) => {
    const ctx = c.getContext('2d');
    const data = ctx.getImageData(Math.round(46 * devicePixelRatio), 0, 1, c.height).data;
    for (let i = 0; i < c.height; i++)
      if (data[i * 4 + 1] - data[i * 4] > 40) return i / devicePixelRatio;
    throw Error('Missing lead note');
  });
  await page.mouse.move(canvas.x + 46, canvas.y + noteY + 1);
  await expect(page.getByRole('tooltip')).toContainText('C5');
  const select = async (a, b) => {
    await page.mouse.move(x(a), y);
    await page.mouse.down();
    await page.mouse.move(x(b), y, { steps: 5 });
    await page.mouse.up();
  };
  await select(0.46, 0.2);
  await expect(button('清除循环选区')).toBeVisible();
  await page.mouse.move(1, 1);
  await page.screenshot({ path: 'test-results/loop.png', scale: 'css', animations: 'disabled' });
  await select(0.1, 0.128);
  await button('播放').click();
  const position = page.getByRole('slider', { name: '播放位置' });
  const at = async () => Number(await position.inputValue());
  await expect.poll(at, { intervals: [30] }).toBeGreaterThan(0.116);
  await expect.poll(at, { intervals: [30] }).toBeLessThan(0.115);
  await button('暂停').click();
  await button('导出 MIDI').click();
  await expect(page.getByText('MIDI 已保存')).toBeVisible();
  const info = parseMidi(await fs.readFile(destination)).info;
  expect(info.totalNotes).toBe(157);
  expect(info.tempoChanges).toBe(3);
  expect(info.seconds).toBeCloseTo(16.8655, 3);
  await page.keyboard.press('Escape');
  await expect(button('清除循环选区')).toHaveCount(0);
  expect(errors).toEqual([]);
});
