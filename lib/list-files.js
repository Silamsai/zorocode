'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');

const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '.hg', '.svn']);
const MAX_LISTED_FILES = 20000;

/** All files under `root`, as relative paths. Used by quick open and search. */
module.exports = async function listFiles(root) {
  const files = [];
  const queue = root ? [root] : [];
  while (queue.length && files.length < MAX_LISTED_FILES) {
    const dir = queue.shift();
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []); // skip unreadable folders
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      // Links to folders are not followed, as they can form loops.
      if (entry.isDirectory()) {
        if (!SKIPPED_FOLDERS.has(entry.name)) queue.push(full);
      } else {
        files.push(path.relative(root, full));
      }
    }
  }
  return files.slice(0, MAX_LISTED_FILES);
};
