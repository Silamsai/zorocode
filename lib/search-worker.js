'use strict';
// Searches the opened folder. Runs in a worker thread, so that a slow regular
// expression can be stopped and never blocks the app.

const fsp = require('node:fs/promises');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const listFiles = require('./list-files');

const MAX_MATCHES = 2000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

async function search({ root, query, matchCase, wholeWord, isRegex }) {
  let source = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) source = `(?<!\\w)(?:${source})(?!\\w)`;
  const pattern = new RegExp(source, matchCase ? 'gu' : 'giu');

  const results = [];
  let count = 0;
  for (const file of await listFiles(root)) {
    const full = path.join(root, file);
    const stat = await fsp.stat(full).catch(() => null);
    if (!stat?.isFile() || stat.size > MAX_FILE_BYTES) continue;
    const bytes = await fsp.readFile(full).catch(() => null);
    if (!bytes || bytes.subarray(0, 8192).includes(0)) continue;

    const matches = [];
    const lines = bytes.toString('utf8').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
    for (let i = 0; i < lines.length && count < MAX_MATCHES; i++) {
      for (const match of lines[i].matchAll(pattern)) {
        if (!match[0]) continue;
        const from = Math.max(0, match.index - 30);
        matches.push({
          line: i + 1,
          column: match.index + 1,
          length: match[0].length,
          before: (from ? '…' : '') + lines[i].slice(from, match.index).trimStart(),
          text: match[0].slice(0, 200),
          after: lines[i].slice(match.index + match[0].length, match.index + match[0].length + 160),
        });
        if (++count >= MAX_MATCHES) break;
      }
    }
    if (matches.length) results.push({ file, path: full, matches });
    if (count >= MAX_MATCHES) break;
  }
  return { results, count, limited: count >= MAX_MATCHES };
}

search(workerData).then(
  (value) => parentPort.postMessage(value),
  (error) => parentPort.postMessage({ error: error.message }),
);
