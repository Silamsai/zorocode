'use strict';
// node-pty's npm package ships its macOS helper program without the execute
// permission, which makes every terminal fail with "posix_spawnp failed".

const fs = require('node:fs');
const path = require('node:path');

if (process.platform === 'darwin') {
  for (const arch of ['arm64', 'x64']) {
    const helper = path.join(__dirname, '..', 'node_modules', 'node-pty', 'prebuilds', `darwin-${arch}`, 'spawn-helper');
    if (fs.existsSync(helper)) fs.chmodSync(helper, 0o755);
  }
}
