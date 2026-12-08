'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

const TIMEOUT_MS = 30000;

/** Search in files. Starting a new search stops the previous one, which then resolves to null. */
module.exports = function registerSearch({ handle, getRoot }) {
  let stopCurrent = null;

  handle('search:run', ({ query, matchCase, wholeWord, isRegex }) => {
    stopCurrent?.();
    const root = getRoot();
    if (!root || typeof query !== 'string' || !query) return { results: [], count: 0, limited: false };

    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'search-worker.js'), {
        workerData: { root, query, matchCase: Boolean(matchCase), wholeWord: Boolean(wholeWord), isRegex: Boolean(isRegex) },
      });
      const finish = (settle, value) => {
        clearTimeout(timer);
        if (stopCurrent === stop) stopCurrent = null;
        worker.terminate();
        settle(value);
      };
      const stop = () => finish(resolve, null);
      const timer = setTimeout(() => finish(reject, new Error('The search took too long')), TIMEOUT_MS);
      stopCurrent = stop;
      worker.once('message', (value) => (value.error ? finish(reject, new Error(value.error)) : finish(resolve, value)));
      worker.once('error', (error) => finish(reject, error));
    });
  });
};
