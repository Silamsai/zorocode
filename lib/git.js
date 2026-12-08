'use strict';
// Source control through the installed git program.

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const MAX_OUTPUT = 64 * 1024 * 1024;
const MAX_CHANGES = 2000;
const LOG_FORMAT = '--format=%x1e%H%x1f%an%x1f%at%x1f%s';

/** Look git up in PATH ourselves: Windows would also run a git.exe lying in the opened folder. */
function findGit() {
  const name = process.platform === 'win32' ? 'git.exe' : 'git';
  return (process.env.PATH || '').split(path.delimiter)
    .filter((dir) => path.isAbsolute(dir))
    .map((dir) => path.join(dir, name))
    .find((file) => fs.existsSync(file)) || null;
}

function parseStatus(output) {
  const result = { branch: '', upstream: null, ahead: 0, behind: 0, staged: [], changes: [], truncated: false };
  const parts = output.split('\0');
  const add = (list, status, file, oldPath) => list.push({ path: file, status, oldPath });
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.startsWith('# branch.head ')) result.branch = part.slice(14);
    else if (part.startsWith('# branch.upstream ')) result.upstream = part.slice(18);
    else if (part.startsWith('# branch.ab ')) {
      const [, ahead, behind] = /\+(\d+) -(\d+)/.exec(part);
      Object.assign(result, { ahead: Number(ahead), behind: Number(behind) });
    } else if (part.startsWith('? ')) add(result.changes, 'U', part.slice(2));
    else if (part.startsWith('u ')) add(result.changes, '!', part.split(' ').slice(10).join(' '));
    else if (/^[12] /.test(part)) {
      const isRename = part[0] === '2';
      const file = part.split(' ').slice(isRename ? 9 : 8).join(' ');
      const oldPath = isRename ? parts[++i] : undefined;
      if (part[2] !== '.') add(result.staged, part[2], file, oldPath);
      if (part[3] !== '.') add(result.changes, part[3], file, part[3] === 'R' ? oldPath : undefined);
    }
  }
  for (const key of ['staged', 'changes']) {
    if (result[key].length > MAX_CHANGES) result.truncated = true;
    result[key] = result[key].slice(0, MAX_CHANGES);
  }
  return result;
}

/** Parse `git log -z --name-status` output in LOG_FORMAT. */
function parseLog(output) {
  return output.split('\x1e').slice(1).map((record) => {
    const end = record.search(/[\0\n]/);
    const [hash, author, time, subject] = (end < 0 ? record : record.slice(0, end)).split('\x1f');
    const tokens = end < 0 ? [] : record.slice(end).split('\0').map((t) => t.replace(/^\n+/, '')).filter(Boolean);
    const files = [];
    while (tokens.length) {
      const status = tokens.shift()[0];
      const first = tokens.shift();
      const renamed = status === 'R' || status === 'C';
      files.push({ status, path: renamed ? tokens.shift() : first, oldPath: renamed ? first : undefined });
    }
    return { hash, author, time: Number(time) * 1000, subject, files };
  });
}

module.exports = function registerGit({ handle, getRoot, assertFileAllowed, isInside, trash }) {
  const program = findGit();

  function git(cwd, args, { input, env } = {}) {
    if (!program) return Promise.reject(new Error('Git is not installed'));
    return new Promise((resolve, reject) => {
      // A repository's own config could name a program to run as file monitor, so that is switched off.
      const child = execFile(program, ['--literal-pathspecs', '-c', 'core.fsmonitor=false', ...args], {
        cwd,
        encoding: 'buffer',
        maxBuffer: MAX_OUTPUT,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', LC_ALL: 'C', ...env },
      }, (error, stdout, stderr) => {
        if (!error) resolve(stdout);
        else reject(new Error(stderr.toString('utf8').trim() || stdout.toString('utf8').trim() || error.message));
      });
      child.stdin.on('error', () => {}); // git may exit without reading it
      child.stdin.end(input);
    });
  }

  const text = async (...args) => (await git(...args)).toString('utf8');

  /** The top folder of the repository that contains the opened folder. */
  async function repository() {
    const root = getRoot();
    if (!root) throw new Error('Open a folder first');
    return path.resolve((await text(root, ['rev-parse', '--show-toplevel'])).replace(/\r?\n$/, ''));
  }

  function resolveInside(repo, file) {
    if (typeof file !== 'string' || !file) throw new Error('Invalid path');
    const full = path.resolve(repo, file);
    const inGitFolder = path.relative(repo, full).split(path.sep)[0].toLowerCase() === '.git';
    if (full === repo || !isInside(repo, full) || inGitFolder) throw new Error(`Access denied: ${file}`);
    return full;
  }

  function asText(bytes) {
    if (bytes.subarray(0, 8192).includes(0)) throw new Error('This looks like a binary file');
    return bytes.toString('utf8');
  }

  /** A file's content at a revision ('' is the index), or empty text if it did not exist there. */
  async function blob(repo, revision, file) {
    const bytes = await git(repo, ['cat-file', 'blob', `${revision}:${file}`]).catch(() => Buffer.alloc(0));
    return asText(bytes);
  }

  function assertHash(hash) {
    if (!/^[0-9a-f]{40,64}$/.test(hash)) throw new Error('Invalid commit');
  }

  handle('git:status', async () => {
    if (!getRoot()) return { state: 'none' };
    if (!program) return { state: 'missing' };
    let repo;
    try {
      repo = await repository();
    } catch (error) {
      return /not a git repository/i.test(error.message) ? { state: 'none' } : { state: 'error', message: error.message };
    }
    // Without this setting git refreshes its index, which would trigger the folder watcher again.
    const output = await text(repo, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'], { env: { GIT_OPTIONAL_LOCKS: '0' } });
    return { state: 'ready', root: repo, ...parseStatus(output) };
  });

  handle('git:init', async () => {
    if (!getRoot()) throw new Error('Open a folder first');
    await git(getRoot(), ['init']);
  });

  /** With no path, these act on everything. */
  handle('git:stage', async (file) => {
    const repo = await repository();
    if (file) resolveInside(repo, file);
    await git(repo, ['add', '-A', ...(file ? ['--', file] : [])]);
  });
  handle('git:unstage', async (file) => {
    const repo = await repository();
    if (file) resolveInside(repo, file);
    await git(repo, ['reset', '-q', ...(file ? ['--', file] : [])]);
  });

  /** Throw away unstaged changes. New files go to the bin instead of being erased. */
  handle('git:discard', async (file, isUntracked) => {
    const repo = await repository();
    const full = resolveInside(repo, file);
    if (isUntracked) await trash(full);
    else await git(repo, ['restore', '--worktree', '--', file]);
  });

  handle('git:commit', async (message) => {
    if (typeof message !== 'string' || !message.trim()) throw new Error('Enter a commit message');
    await git(await repository(), ['commit', '-F', '-'], { input: message });
  });

  handle('git:pull', async () => { await git(await repository(), ['pull']); });
  handle('git:push', async (hasUpstream) => {
    await git(await repository(), hasUpstream ? ['push'] : ['push', '-u', 'origin', 'HEAD']);
  });

  handle('git:branches', async () => (await text(await repository(), ['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/heads']))
    .split('\n').filter(Boolean));
  handle('git:switch', async (name, create) => {
    if (typeof name !== 'string' || !name || name.startsWith('-')) throw new Error('Invalid branch name');
    await git(await repository(), ['switch', ...(create ? ['-c'] : []), name]);
  });

  handle('git:log', async () => {
    const repo = await repository();
    const hasCommits = await git(repo, ['rev-parse', '--verify', '-q', 'HEAD']).then(() => true, () => false);
    return hasCommits ? parseLog(await text(repo, ['log', '-z', '-n', '50', '-M', '--name-status', LOG_FORMAT])) : [];
  });

  handle('git:fileLog', async (file) => {
    const target = assertFileAllowed(file);
    const repo = await repository().catch(() => null);
    if (!repo || !isInside(repo, target)) return [];
    const relative = path.relative(repo, target).split(path.sep).join('/');
    return parseLog(await text(repo, ['log', '-z', '-n', '50', '--follow', '--name-status', LOG_FORMAT, '--', relative]).catch(() => ''));
  });

  /** Both sides of an uncommitted change. */
  handle('git:diff', async ({ path: file, oldPath, status }, isStaged) => {
    const repo = await repository();
    const full = resolveInside(repo, file);
    if (isStaged) return { original: await blob(repo, 'HEAD', oldPath || file), modified: await blob(repo, '', file) };
    const modified = status === 'D' ? '' : asText(await fsp.readFile(full));
    return { original: await blob(repo, '', oldPath || file), modified };
  });

  /** Both sides of what a commit did to a file. */
  handle('git:commitDiff', async (hash, { path: file, oldPath }) => {
    assertHash(hash);
    const repo = await repository();
    return { original: await blob(repo, `${hash}^`, oldPath || file), modified: await blob(repo, hash, file) };
  });
};

module.exports.parseStatus = parseStatus;
module.exports.parseLog = parseLog;
