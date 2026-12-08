'use strict';

// ---------------------------------------------------------------------------
// Source control
// ---------------------------------------------------------------------------

// state: 'ready', 'none' (not a repository), 'missing' (git is not installed), 'error' or 'off'
let gitStatus = { state: 'none' };
let gitRequest = 0;
let gitBusy = false;
let commits = [];
const openCommits = new Set(); // hashes whose files are shown

const gitPath = (file) => `${gitStatus.root}${gitStatus.root.endsWith(sep) ? '' : sep}${file.replaceAll('/', sep)}`;

async function loadGit() {
  const request = ++gitRequest;
  let status = { state: 'off' };
  let log = [];
  if (settings.git) {
    try {
      status = await api.git.status();
      if (status.state === 'ready') log = await api.git.log();
    } catch (error) {
      status = { state: 'error', message: errorText(error) };
    }
  }
  if (request !== gitRequest) return;
  const historyChanged = gitStatus.state !== status.state || commits[0]?.hash !== log[0]?.hash;
  gitStatus = status;
  commits = log;
  renderGit();
  decorateTree();
  if (historyChanged) refreshTimeline();
}

// The folder watcher can fire many times in a row, so only one refresh runs at a time.
let gitRunning = null;
let gitAgain = false;

function refreshGit() {
  if (gitRunning) {
    gitAgain = true;
    return gitRunning;
  }
  gitRunning = (async () => {
    do {
      gitAgain = false;
      await loadGit();
    } while (gitAgain);
  })().finally(() => { gitRunning = null; });
  return gitRunning;
}

let gitQueue = Promise.resolve(); // never rejects

/** Run a git action after any earlier ones, then show the new state. */
function runGit(action) {
  const result = gitQueue.then(async () => {
    gitBusy = true;
    renderGit();
    try {
      await action();
    } finally {
      await refreshGit();
      gitBusy = false;
      renderGit();
      syncTabsWithDisk();
    }
  });
  gitQueue = result.catch(() => {});
  return result;
}

const tryGit = (title, action) => runGit(action).catch((error) => showError(title, error));

const STATUS_NAMES = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Untracked', T: 'Type changed', '!': 'Conflict' };

async function openChange(change, isStaged) {
  if (change.status === 'U' || change.status === '!') {
    await openFile(gitPath(change.path));
    return;
  }
  try {
    const sides = await api.git.diff(change, isStaged);
    openDiff({
      key: `change:${isStaged}:${change.path}`, title: `${basename(gitPath(change.path))} (${isStaged ? 'Staged' : 'Working Tree'})`,
      file: change.path, ...sides,
    });
  } catch (error) {
    showError('Cannot show the changes', error);
  }
}

async function openCommitDiff(commit, file) {
  if (!file) throw new Error('This commit does not change the file directly');
  const sides = await api.git.commitDiff(commit.hash, file);
  openDiff({
    key: `commit:${commit.hash}:${file.path}`, title: `${file.path.split('/').pop()} (${commit.hash.slice(0, 7)})`, file: file.path, ...sides,
  });
}

async function discardChange(change) {
  const isNew = change.status === 'U';
  const bin = api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  const choice = await api.ask({
    message: isNew ? `Delete the new file "${change.path}"?` : `Discard the changes in "${change.path}"?`,
    detail: isNew ? `It will be moved to the ${bin}.` : 'The unstaged changes will be lost.',
    buttons: [isNew ? 'Delete' : 'Discard', 'Cancel'],
  });
  if (choice === 0) await tryGit('Cannot discard', () => api.git.discard(change.path, isNew));
}

function fileRow(change, depth, open) {
  const slash = change.path.lastIndexOf('/');
  const row = el('div', { className: 'row', title: `${change.path}\n${STATUS_NAMES[change.status] || ''}` }, fileIcon(change.path),
    el('span', { className: 'label', textContent: change.path.slice(slash + 1) }),
    el('span', { className: 'detail', textContent: change.path.slice(0, Math.max(0, slash)) }));
  row.style.setProperty('--depth', depth);
  row.dataset.git = change.status;
  return makeClickable(row, open);
}

function changeRows(title, changes, isStaged) {
  if (!changes.length) return [];
  const actions = isStaged
    ? [iconButton('remove', 'Unstage All', () => tryGit('Cannot unstage', () => api.git.unstage()))]
    : [iconButton('add', 'Stage All', () => tryGit('Cannot stage', () => api.git.stage()))];
  const heading = el('div', { className: 'row heading' }, el('span', { className: 'label', textContent: title }),
    el('span', { className: 'row-actions' }, ...actions), el('span', { className: 'count', textContent: changes.length }));
  return [heading, ...changes.map((change) => {
    const row = fileRow(change, 1, () => openChange(change, isStaged));
    row.append(el('span', { className: 'row-actions' }, ...(isStaged
      ? [iconButton('remove', 'Unstage', () => tryGit('Cannot unstage', () => api.git.unstage(change.path)))]
      : [
          iconButton('go-to-file', 'Open File', () => openFile(gitPath(change.path))),
          ...(change.status === '!' ? [] : [iconButton('discard', 'Discard Changes', () => discardChange(change))]),
          iconButton('add', 'Stage', () => tryGit('Cannot stage', () => api.git.stage(change.path))),
        ])));
    return row;
  })];
}

function commitRows() {
  if (!commits.length) return [];
  const heading = el('div', { className: 'row heading' }, el('span', { className: 'label', textContent: 'Commits' }));
  return [heading, ...commits.flatMap((commit) => {
    const isOpen = openCommits.has(commit.hash);
    const row = el('div', { className: 'row', title: `${commit.subject}\n${commit.author}, ${new Date(commit.time).toLocaleString()}\n${commit.hash.slice(0, 8)}` },
      el('i', { className: 'codicon codicon-chevron-right twisty' }), icon('git-commit'),
      el('span', { className: 'label', textContent: commit.subject }), el('span', { className: 'detail', textContent: commit.author }),
      el('small', { textContent: formatTime(commit.time) }));
    row.setAttribute('aria-expanded', String(isOpen));
    makeClickable(row, () => {
      if (!openCommits.delete(commit.hash)) openCommits.add(commit.hash);
      renderGit();
    });
    const files = isOpen ? commit.files.map((file) => fileRow(file, 3,
      () => openCommitDiff(commit, file).catch((error) => showError('Cannot show the commit', error)))) : [];
    return [row, ...files];
  })];
}

function renderGit() {
  const { state } = gitStatus;
  const isReady = state === 'ready';
  const notices = {
    none: rootPath
      ? ['This folder is not a git repository yet.', 'Initialize Repository', 'git.init']
      : ['Open a folder to use source control.', 'Open Folder', 'file.openFolder'],
    missing: ['Git is not installed, or not in your PATH. Install it and restart Zoro Code.'],
    error: [`Git reported a problem: ${gitStatus.message}`, 'Try Again', 'git.refresh'],
    off: ['The Git extension is switched off.', 'Show Extensions', 'view.extensions'],
  };
  $('scm-notice').hidden = isReady;
  if (!isReady) {
    const [text, label, command] = notices[state];
    $('scm-notice').replaceChildren(el('p', { textContent: text }));
    if (label) {
      const button = el('button', { className: 'primary', textContent: label });
      button.dataset.command = command;
      $('scm-notice').append(button);
    }
  }
  $('scm-commit').hidden = !isReady;
  $('scm-actions').hidden = !isReady;
  for (const button of document.querySelectorAll('#scm-commit button, #scm-actions button')) button.disabled = gitBusy;

  const changed = isReady ? new Set([...gitStatus.staged, ...gitStatus.changes].map((c) => c.path)).size : 0;
  $('scm-badge').hidden = !changed;
  $('scm-badge').textContent = changed > 99 ? '99+' : changed;
  $('status-branch').hidden = !isReady;
  $('status-sync').hidden = !isReady;
  if (!isReady) {
    $('scm-lists').replaceChildren();
    return;
  }

  const { branch, upstream, ahead, behind, staged, changes, truncated } = gitStatus;
  $('commit-message').placeholder = `Message (${formatKeys('Mod+Enter')} to commit on "${branch}")`;
  $('status-branch').replaceChildren(icon('git-branch'), ` ${branch}${changed ? '*' : ''}`);
  const syncTitle = upstream ? `Synchronize with ${upstream}: ${behind} to pull, ${ahead} to push` : 'Publish Branch';
  $('status-sync').replaceChildren(icon(upstream ? 'sync' : 'cloud-upload'),
    ...(behind ? [` ${behind}`, icon('arrow-down')] : []), ...(ahead ? [` ${ahead}`, icon('arrow-up')] : []));
  $('status-sync').title = syncTitle;
  $('status-sync').setAttribute('aria-label', syncTitle);
  $('status-sync').classList.toggle('busy', gitBusy && Boolean(upstream) && !ahead && !behind);
  $('status-sync').disabled = gitBusy;
  $('scm-lists').replaceChildren(
    ...changeRows('Staged Changes', staged, true),
    ...changeRows('Changes', changes, false),
    ...(changed ? [] : [el('p', { className: 'empty', textContent: 'No changes.' })]),
    ...(truncated ? [el('p', { className: 'empty', textContent: 'Too many changes; only some are listed.' })] : []),
    ...commitRows(),
  );
}

/** Mark changed files, and the folders around them, in the explorer. */
function decorateTree() {
  const marks = new Map();
  if (gitStatus.state === 'ready') {
    for (const change of [...gitStatus.staged, ...gitStatus.changes]) {
      const path = gitPath(change.path);
      marks.set(path, change.status);
      for (let dir = dirname(path); dir.length > gitStatus.root.length && !marks.has(dir); dir = dirname(dir)) marks.set(dir, '•');
    }
  }
  for (const row of treeRows()) {
    const mark = marks.get(row.item.path);
    if (mark) row.dataset.git = mark;
    else delete row.dataset.git;
  }
}

async function commitChanges() {
  const wasBusy = gitBusy;
  await gitQueue;
  if (gitStatus.state !== 'ready') throw new Error('Open a git repository first');
  const message = $('commit-message').value;
  if (!message.trim()) {
    if (wasBusy) return; // pressed twice; the first commit took the message
    showView('scm');
    $('commit-message').focus();
    throw new Error('Enter a commit message');
  }
  const unsaved = tabs.filter(isDirty);
  if (unsaved.length) {
    const choice = await api.ask({
      message: 'Some files have unsaved changes.', detail: 'Unsaved changes are not part of the commit.',
      buttons: ['Save All and Commit', 'Commit Saved Changes', 'Cancel'],
    });
    if (choice === 2) return;
    if (choice === 0) {
      if ((await Promise.all(unsaved.map((tab) => saveTab(tab)))).includes(false)) return;
      await refreshGit();
    }
  }
  let stageAll = false;
  if (!gitStatus.staged.length) {
    if (!gitStatus.changes.length) throw new Error('There are no changes to commit');
    const choice = await api.ask({
      message: 'Nothing is staged.', detail: 'Do you want to stage all changes and commit them?', buttons: ['Stage All and Commit', 'Cancel'],
    });
    if (choice !== 0) return;
    stageAll = true;
  }
  await runGit(async () => {
    if (stageAll) await api.git.stage();
    await api.git.commit(message);
    if ($('commit-message').value === message) $('commit-message').value = ''; // unless the next one is being typed
  });
}

async function pickBranch() {
  if (gitStatus.state !== 'ready') throw new Error('Open a git repository first');
  const branches = await api.git.branches();
  const go = (name, create) => tryGit('Cannot switch branch', () => api.git.switchBranch(name, create));
  showPicker('Switch to a branch, or type a new name', branches.map((name) => ({
    label: name, detail: name === gitStatus.branch ? 'current' : '', run: () => go(name, false),
  })), (name) => ({ label: `Create branch "${name}"`, run: () => go(name, true) }));
}

/** Pull, then push. A branch that is only on this computer is published instead. */
async function syncBranch() {
  if (gitStatus.state !== 'ready') throw new Error('Open a git repository first');
  const { branch, upstream } = gitStatus;
  const choice = await api.ask({
    message: upstream ? `Synchronize "${branch}" with "${upstream}"?` : `Publish the branch "${branch}"?`,
    detail: upstream ? 'This pulls new commits and then pushes yours.' : 'This pushes your commits to the remote repository "origin".',
    buttons: [upstream ? 'Synchronize' : 'Publish', 'Cancel'],
  });
  if (choice !== 0) return;
  await runGit(async () => {
    if (upstream) await api.git.pull();
    await api.git.push(Boolean(upstream));
  });
}

function setupGit() {
  $('commit-message').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (isMac ? event.metaKey : event.ctrlKey)) {
      event.preventDefault();
      runCommand('git.commit');
    }
  });
}

addViewCommand('scm', 'Source Control', 'Mod+Shift+G', () => {
  refreshGit();
  if (!$('scm-commit').hidden) $('commit-message').focus();
});
addCommand('git.init', 'Git: Initialize Repository', null, () => runGit(() => api.git.init()));
addCommand('git.refresh', 'Git: Refresh', null, refreshGit);
addCommand('git.commit', 'Git: Commit', null, commitChanges);
addCommand('git.stageAll', 'Git: Stage All Changes', null, () => runGit(() => api.git.stage()));
addCommand('git.pull', 'Git: Pull', null, () => runGit(() => api.git.pull()));
addCommand('git.push', 'Git: Push', null, () => runGit(() => api.git.push(Boolean(gitStatus.upstream))));
addCommand('git.sync', 'Git: Synchronize', null, syncBranch);
addCommand('git.switchBranch', 'Git: Switch or Create Branch…', null, pickBranch);
