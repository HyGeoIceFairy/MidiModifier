'use strict';
const { chromium } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { makeXm } = require('../tests/xm-fixture.cjs');
const { setTimeout: delay } = require('node:timers/promises');

// A portable NSIS launcher spawns another process, so Electron's inspector
// handshake cannot reach its stdio. Connect to the actual app's Chromium port.
(async () => {
  const version = require('../package.json').version;
  const executable = path.resolve(__dirname, `../release/MidiModifier-${version}-Windows.exe`);
  const profileRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'midimodifier-portable-'));
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  const environment = { ...process.env };
  delete environment.ELECTRON_RUN_AS_NODE;
  delete environment.MIDIMODIFIER_DEV_URL;
  const child = spawn(
    executable,
    [`--remote-debugging-port=${port}`, `--user-data-dir=${path.join(profileRoot, 'profile')}`],
    { env: environment, stdio: 'ignore' },
  );
  let browser, page;
  try {
    const started = Date.now();
    let connected = false;
    while (Date.now() - started < 45000) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) {
          connected = true;
          break;
        }
      } catch {
        /* Wait for the wrapper to extract and launch its child. */
      }
      await delay(200);
    }
    assert.ok(connected, 'Portable application did not expose its running renderer.');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    page = browser.contexts()[0].pages()[0];
    await page.waitForSelector('h1');
    const example = await page.evaluate(() => window.midi.demo(true));
    assert.equal(example.ok, true);
    assert.equal(example.data.info.xm.title, 'Glass Harbor');
    assert.equal(example.data.info.totalNotes, 157);
    const result = await page.evaluate(() => window.midi.demo());
    assert.equal(result.ok, true);
    assert.equal(result.data.info.totalNotes, 160);
    assert.equal(result.data.info.initialBpm, 120);
    await page.getByRole('button', { name: '试用示例旋律' }).click();
    await page.getByRole('heading', { name: 'Afternoon sketch.mid' }).waitFor();
    assert.equal(await page.getByRole('button', { name: '导出 MIDI' }).isEnabled(), true);
    const regridMode = page.getByRole('button', { name: '校正假 BPM，保持时长' });
    await regridMode.click();
    await page.getByRole('textbox', { name: '目标 BPM' }).fill('182');
    assert.equal(await regridMode.getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('.export-info strong').innerText(), /1\.00×/);
    const durationLabels = await page.locator('.export-comparison strong').allTextContents();
    assert.equal(durationLabels[0], durationLabels[1]);
    await fs.mkdir(path.resolve(__dirname, '../test-results'), { recursive: true });
    await page.screenshot({
      path: path.resolve(__dirname, '../test-results/portable-preview.png'),
      scale: 'css',
      animations: 'disabled',
    });
    const xmPath = path.join(profileRoot, 'portable.xm');
    await fs.writeFile(
      xmPath,
      makeXm({
        patterns: [
          [
            [49, 1, 0, 0, 0],
            [129, 97],
          ],
        ],
      }),
    );
    const xm = await page.evaluate((file) => window.midi.loadPath(file), xmPath);
    assert.equal(xm.ok, true);
    assert.equal(xm.data.info.format, 1);
    assert.equal(xm.data.info.notes[0].pitch, 60);
    console.log(
      `Portable launch and MIDI / XM worker checks passed in ${Date.now() - started} ms.`,
    );
  } finally {
    if (page)
      await page
        .evaluate(() => {
          window.midi.close();
        })
        .catch(() => {});
    await browser?.close().catch(() => {});
    if (child.exitCode === null) await Promise.race([once(child, 'exit'), delay(10000)]);
    if (child.exitCode === null) child.kill();
    await fs.rm(profileRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
