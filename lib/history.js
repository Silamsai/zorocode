'use strict';
// Local history: a copy of each file is kept in the app data folder on every
// save, so the Timeline can show and restore earlier versions without git.

const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const path = require('node:path');

const MAX_VERSIONS = 40;
const MAX_BYTES = 1024 * 1024;

module.exports = function registerHistory({ handle, assertFileAllowed, getBaseDir, isEnabled }) {
  const folderFor = (file) => path.join(getBaseDir(), crypto.createHash('sha256').update(file).digest('hex').slice(0, 32));

  /** Version ids (the time of saving, in ms), newest first. */
  async function versions(file) {
    const names = await fsp.readdir(folderFor(file)).catch(() => []);
    return names.filter((name) => /^\d+$/.test(name)).map(Number).sort((a, b) => b - a);
  }

  const read = (file, id) => fsp.readFile(path.join(folderFor(file), String(id)), 'utf8');

  async function store(file, content, time) {
    if (Buffer.byteLength(content) > MAX_BYTES) return;
    const existing = await versions(file);
    if (existing.length && (await read(file, existing[0])) === content) return;
    const id = Math.max(Math.round(time), (existing[0] || 0) + 1);
    await fsp.mkdir(folderFor(file), { recursive: true });
    await fsp.writeFile(path.join(folderFor(file), String(id)), content);
    await Promise.all(existing.slice(MAX_VERSIONS - 1).map((old) => fsp.rm(path.join(folderFor(file), String(old)), { force: true })));
  }

  handle('history:list', (file) => versions(assertFileAllowed(file)));
  handle('history:read', (file, id) => {
    if (!Number.isSafeInteger(id)) throw new Error('Invalid version');
    return read(assertFileAllowed(file), id);
  });

  return {
    /** Wrap a save. History problems are logged but never stop the save itself. */
    async around(file, content, write) {
      const attempt = (fn) => (isEnabled() ? fn().catch((error) => console.warn('Local history:', error.message)) : null);
      await attempt(async () => {
        // The first save also keeps what was there before Zoro Code touched the file.
        const stat = await fsp.stat(file).catch(() => null);
        if (stat && stat.size <= MAX_BYTES && !(await versions(file)).length) {
          await store(file, await fsp.readFile(file, 'utf8'), stat.mtimeMs);
        }
      });
      await write();
      await attempt(() => store(file, content, Date.now()));
    },
  };
};
