'use strict';
const { spawn } = require('node:child_process');
(async () => {
  const { createServer } = await import('vite');
  const server = await createServer();
  await server.listen();
  server.printUrls();
  const environment = { ...process.env, MIDIMODIFIER_DEV_URL: 'http://127.0.0.1:5173' };
  delete environment.ELECTRON_RUN_AS_NODE;
  const desktop = spawn(require('electron'), ['.'], { stdio: 'inherit', env: environment });
  const stop = async () => {
    desktop.kill();
    await server.close();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  desktop.on('exit', async (code) => {
    await server.close();
    process.exit(code || 0);
  });
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
