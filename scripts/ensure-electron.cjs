'use strict';
// Electron 44 downloads its runtime lazily when the package is first required.
// Resolve it before the packager copies node_modules/electron/dist.
require('electron');
