'use strict';

const api = window.zoro;
const isMac = api.platform === 'darwin';
const sep = api.platform === 'win32' ? '\\' : '/';
const $ = (id) => document.getElementById(id);

let monaco = null;
let editor = null;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const icon = (name) => el('i', { className: `codicon codicon-${name}` });

/** A small button that only shows an icon. */
function iconButton(name, title, run) {
  const button = el('button', { type: 'button', title }, icon(name));
  button.setAttribute('aria-label', title);
  button.addEventListener('click', (event) => { event.stopPropagation(); run(); });
  return button;
}

/** Make a row work with the keyboard too. */
function makeClickable(node, run) {
  node.tabIndex = 0;
  node.addEventListener('click', run);
  node.addEventListener('keydown', (event) => {
    if (event.target !== node || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    run();
  });
  return node;
}

function debounce(run, delay) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(run, delay, ...args);
  };
}

/** "5 min ago" for recent times, otherwise the date. */
function formatTime(time) {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
  if (minutes < 14 * 24 * 60) return `${Math.round(minutes / 60 / 24)} d ago`;
  return new Date(time).toLocaleDateString();
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const basename = (p) => p.slice(p.lastIndexOf(sep) + 1) || p;
const dirname = (p) => p.slice(0, p.lastIndexOf(sep)) || sep;
const isUnder = (dir, p) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/** Electron wraps errors thrown in the main process; return only the useful part. */
const errorText = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');

function showError(prefix, error) {
  const toast = el('div', { className: 'toast', textContent: `${prefix}: ${errorText(error)}` });
  $('toasts').append(toast);
  setTimeout(() => toast.remove(), 8000);
  notifications.unshift({ text: toast.textContent, time: Date.now() });
  notifications.length = Math.min(notifications.length, 30);
  showBell(true);
}

// Messages stay available behind the bell after they disappear from the corner.
const notifications = [];

function showBell(hasNew) {
  const title = hasNew ? 'New Notifications' : 'Notifications';
  $('status-bell').replaceChildren(icon(hasNew ? 'bell-dot' : 'bell'));
  $('status-bell').title = title;
  $('status-bell').setAttribute('aria-label', title);
}

function toggleNotifications() {
  const panel = $('notifications');
  panel.hidden = !panel.hidden;
  if (panel.hidden) return;
  const clear = iconButton('clear-all', 'Clear All', () => { notifications.length = 0; panel.hidden = true; });
  panel.replaceChildren(
    el('header', {}, notifications.length ? 'Notifications' : 'No notifications', el('div', { className: 'actions' }, ...(notifications.length ? [clear] : []))),
    ...notifications.map(({ text, time }) => el('p', {}, text, el('small', { textContent: formatTime(time) }))),
  );
  $('toasts').replaceChildren();
  showBell(false);
}

// ---------------------------------------------------------------------------
// Commands. Buttons, menu items, shortcuts and the palette all run these.
// ---------------------------------------------------------------------------

const commands = new Map();

function addCommand(id, title, keys, run) {
  commands.set(id, { id, title, keys, run });
}

async function runCommand(id) {
  const command = commands.get(id);
  if (!command) return;
  try {
    await command.run();
  } catch (error) {
    showError(command.title, error);
  }
}

/** Describe a key press the way shortcuts are written in addCommand, e.g. "Mod+Shift+P". */
function describeKeys(event) {
  if (event.altKey) {
    const isPlain = !event.ctrlKey && !event.metaKey && !event.shiftKey;
    return isPlain ? { ArrowLeft: 'Alt+Left', ArrowRight: 'Alt+Right' }[event.key] || null : null;
  }
  const main = { Backquote: '`', Equal: '=', Minus: '-', Digit0: '0' }[event.code] || event.key.toUpperCase();
  const shift = event.shiftKey ? 'Shift+' : '';
  if (main === 'TAB') return event.ctrlKey ? `Ctrl+${shift}Tab` : null;
  const [mod, other] = isMac ? [event.metaKey, event.ctrlKey] : [event.ctrlKey, event.metaKey];
  if (other) return null;
  return (mod ? 'Mod+' : '') + shift + main;
}

// Shells use many Ctrl keys themselves (Ctrl+W, Ctrl+O, Ctrl+S, ...), so while a
// terminal has focus only these shortcuts are taken. Cmd keys never clash.
const TERMINAL_SHORTCUTS = /^(run|view|terminal|quickOpen|palette|settings)\b/; // not zoro.toggle: Ctrl+L clears the screen

// Capture phase, so shortcuts win over Monaco's own.
window.addEventListener('keydown', (event) => {
  const keys = describeKeys(event);
  const command = keys && [...commands.values()].find((c) => c.keys === keys);
  if (!command) return;
  if (!isMac && event.target.closest?.('#terminals') && !TERMINAL_SHORTCUTS.test(command.id)) return;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) runCommand(command.id);
}, true);

// ---------------------------------------------------------------------------
// Editor tabs
// ---------------------------------------------------------------------------

// What the Run button can handle.
const SCRIPT_FILE = /\.([cm]?[jt]s|py)$/i;
const WEB_PAGE = /\.html?$/i;

// File tabs: { kind: 'file', path, model, viewState, savedVersion, mtimeMs, missing, saving, el }
// Other tabs: { kind: 'diff' or 'settings', path: '', key, title, el }, and for a diff also { original, modified, file }
const tabs = [];
let activeTab = null;

const findTab = (path) => tabs.find((tab) => tab.path === path);
const isFile = (tab) => tab?.kind === 'file';
const activeFile = () => (isFile(activeTab) ? activeTab : null);
const tabTitle = (tab) => (isFile(tab) ? basename(tab.path) : tab.title);
const isDirty = (tab) => isFile(tab) && (tab.missing || tab.model.getAlternativeVersionId() !== tab.savedVersion);

function createModel(path, content) {
  // With no language given, Monaco picks one from the file name in the URI.
  const model = monaco.editor.createModel(content, undefined, monaco.Uri.file(path));
  model.detectIndentation(settings.insertSpaces, settings.tabSize);
  model.onDidChangeContent(() => {
    const tab = tabs.find((t) => t.model === model);
    if (!tab) return;
    updateTab(tab);
    if (tab === activeTab) refreshDocument();
    if (settings.autoSave === 'afterDelay') autoSave();
  });
  return model;
}

/** Open a file, and select the text at `target` ({ line, column, length }) if given. */
async function openFile(path, target) {
  if (!findTab(path)) {
    let file;
    try {
      file = await api.readFile(path);
    } catch (error) {
      showError(`Cannot open ${basename(path)}`, error);
      return;
    }
    if (!findTab(path)) { // a second click may have opened it meanwhile
      const model = createModel(path, file.content);
      const tab = {
        kind: 'file', path, model, viewState: null, savedVersion: model.getAlternativeVersionId(),
        mtimeMs: file.mtimeMs, missing: false, saving: Promise.resolve(true),
      };
      addTab(tab);
    }
  }
  visitPaused = true; // remember the final position only
  activateTab(findTab(path));
  if (target) goTo(target);
  visitPaused = false;
  recordVisit();
  editor.focus();
}

// Places visited, for Go Back and Go Forward: { path, line, column }
const visits = [];
let visitIndex = -1;
let visitPaused = false;

function recordVisit() {
  const position = activeFile() && !visitPaused && editor.getPosition();
  if (!position) return;
  const visit = { path: activeTab.path, line: position.lineNumber, column: position.column };
  const current = visits[visitIndex];
  if (current?.path === visit.path && Math.abs(current.line - visit.line) < 10) {
    visits[visitIndex] = visit; // moving around nearby is not a new place
    return;
  }
  visits.splice(visitIndex + 1, Infinity, visit);
  if (visits.length > 100) visits.shift();
  visitIndex = visits.length - 1;
  updateVisitButtons();
}

function updateVisitButtons() {
  document.querySelector('[data-command="go.back"]').disabled = visitIndex <= 0;
  document.querySelector('[data-command="go.forward"]').disabled = visitIndex >= visits.length - 1;
}

async function goToVisit(step) {
  const visit = visits[visitIndex + step];
  if (!visit) return;
  visitIndex += step;
  updateVisitButtons();
  await openFile(visit.path, visit);
}

// On macOS, Option with an arrow key moves by words.
addCommand('go.back', 'Go: Back', isMac ? null : 'Alt+Left', () => goToVisit(-1));
addCommand('go.forward', 'Go: Forward', isMac ? null : 'Alt+Right', () => goToVisit(1));
addCommand('view.notifications', 'View: Notifications', null, toggleNotifications);

function goTo({ line, column = 1, length = 0 }) {
  editor.setSelection(new monaco.Range(line, column, line, column + length));
  editor.revealLineInCenterIfOutsideViewport(line);
}

function addTab(tab) {
  tab.el = createTabElement(() => { activateTab(tab); if (isFile(tab)) editor.focus(); }, () => closeTab(tab));
  tabs.push(tab);
  $('tabs').append(tab.el);
  updateTab(tab);
}

let nextDiffId = 1;

/** Show two versions of a file side by side. Opening the same comparison again refreshes it. */
function openDiff({ key, title, file, original, modified }) {
  let tab = tabs.find((t) => t.key === key);
  if (tab) {
    tab.original.setValue(original);
    tab.modified.setValue(modified);
  } else {
    const id = nextDiffId++;
    const side = (name, content) => monaco.editor.createModel(content, undefined,
      monaco.Uri.from({ scheme: 'zoro-diff', path: `/${id}/${name}/${file.split(/[\\/]/).pop()}` }));
    tab = { kind: 'diff', path: '', key, title, file, original: side('original', original), modified: side('modified', modified) };
    addTab(tab);
  }
  activateTab(tab);
}

let diffEditor = null;

function showDiff(tab) {
  diffEditor ??= monaco.editor.createDiffEditor($('diff'), {
    ...editorOptions(), automaticLayout: true, fixedOverflowWidgets: true, readOnly: true, originalEditable: false, minimap: { enabled: false },
  });
  diffEditor.setModel(tab ? { original: tab.original, modified: tab.modified } : null);
}

/** Build a tab for a file or a terminal. */
function createTabElement(activate, close) {
  const closeButton = el('button', { className: 'close', title: 'Close' }, icon('close'));
  closeButton.addEventListener('click', (event) => { event.stopPropagation(); close(); });
  const node = el('div', { className: 'tab' },
    el('span', { className: 'label' }), el('span', { className: 'dot', title: 'Unsaved changes' }), closeButton);
  node.setAttribute('role', 'tab');
  node.addEventListener('mousedown', (event) => { if (event.button === 1) event.preventDefault(); });
  node.addEventListener('click', activate);
  node.addEventListener('auxclick', (event) => { if (event.button === 1) close(); });
  return node;
}

function markActive(items, active) {
  for (const item of items) {
    item.el.classList.toggle('active', item === active);
    item.el.setAttribute('aria-selected', String(item === active));
  }
  active?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function updateTab(tab) {
  const tabIcon = isFile(tab) ? fileIcon(tab.path) : icon(tab.kind === 'diff' ? 'diff' : 'settings-gear');
  if (tab.el.firstChild.className === 'label') tab.el.prepend(tabIcon);
  else tab.el.firstChild.replaceWith(tabIcon);
  tab.el.querySelector('.label').textContent = tabTitle(tab);
  tab.el.title = tab.path || tab.title;
  tab.el.classList.toggle('dirty', isDirty(tab));
  tab.el.classList.toggle('missing', Boolean(tab.missing));
  if (tab === activeTab) updateTitle();
}

function activateTab(tab) {
  if (activeFile() && activeTab !== tab) activeTab.viewState = editor.saveViewState();
  if (activeTab !== tab) symbols = []; // until the new outline is ready
  activeTab = tab;
  $('editor').hidden = !isFile(tab);
  $('diff').hidden = tab?.kind !== 'diff';
  $('settings').hidden = tab?.kind !== 'settings';
  $('welcome').hidden = Boolean(tab);
  if (tab?.kind === 'diff') showDiff(tab);
  if (!tab) fillRecent();
  const model = isFile(tab) ? tab.model : null;
  if (editor.getModel() !== model) {
    editor.setModel(model);
    if (tab?.viewState) editor.restoreViewState(tab.viewState);
  }
  updateTitle();
  updateStatus();
  markActive(tabs, tab); // after the Run button has taken its space
  recordVisit();
  refreshDocument();
  refreshTimeline();
}

function removeTab(tab) {
  const index = tabs.indexOf(tab);
  if (index < 0) return;
  tabs.splice(index, 1);
  tab.el.remove();
  if (tab === activeTab) activateTab(tabs[index] || tabs[index - 1] || null);
  if (tab.kind === 'diff') {
    if (diffEditor?.getModel()?.modified === tab.modified) diffEditor.setModel(null);
    tab.original.dispose();
    tab.modified.dispose();
  }
  tab.model?.dispose();
}

// Keeps the file's own line endings and byte order mark.
const modelText = (model) => model.getValue(monaco.editor.EndOfLinePreference.TextDefined, true);

/** What the "on save" extensions do. Not used for automatic saves, which would disturb typing. */
async function tidyTab(tab) {
  if (tab.model.isDisposed()) return;
  if (settings.formatOnSave && tab === activeTab) {
    const action = editor.getAction('editor.action.formatDocument');
    if (action?.isSupported()) await action.run();
  }
  if (settings.trimWhitespace && !tab.model.isDisposed() && tab.model.getLanguageId() !== 'markdown') {
    const edits = tab.model.findMatches('[ \\t]+$', false, true, false, null, false).map(({ range }) => ({ range, text: '' }));
    if (edits.length) tab.model.pushEditOperations([], edits, () => null);
  }
}

/** Returns false if the file was not saved. Saves of one tab never overlap. */
function saveTab(tab, isAutomatic = false) {
  tab.saving = tab.saving.then(async () => {
    if (!isAutomatic) await tidyTab(tab);
    return writeTab(tab, isAutomatic);
  }).catch((error) => {
    showError(`Cannot save ${basename(tab.path)}`, error);
    return false;
  });
  return tab.saving;
}

async function writeTab(tab, isAutomatic) {
  if (tab.model.isDisposed()) return false;
  const version = tab.model.getAlternativeVersionId();
  const content = modelText(tab.model);
  let result = await api.writeFile(tab.path, content, tab.mtimeMs);
  if (result.conflict) {
    if (isAutomatic) return false; // stays unsaved; saving by hand asks what to do
    const choice = await api.ask({
      message: `${basename(tab.path)} has changed on disk.`,
      detail: 'Another program modified this file after you opened it. Overwriting discards those changes.',
      buttons: ['Overwrite', 'Cancel'],
    });
    if (choice !== 0) return false;
    result = await api.writeFile(tab.path, content, null);
  }
  tab.mtimeMs = result.mtimeMs;
  tab.savedVersion = version; // edits made while writing stay marked as unsaved
  tab.missing = false;
  if (tabs.includes(tab)) updateTab(tab);
  if (!isAutomatic) drawCut(tab.el);
  if (tab === activeTab) refreshTimeline();
  return true;
}

function saveAutomatically() {
  // Not settings.json: half-typed text there would reset settings.
  for (const tab of tabs) if (isDirty(tab) && !tab.missing && tab.path !== settingsPath) saveTab(tab, true);
}
const autoSave = debounce(saveAutomatically, 1000);

/** Returns false if the user cancelled. */
async function closeTab(tab) {
  if (isDirty(tab)) {
    activateTab(tab);
    const choice = await api.ask({
      message: `Save changes to ${basename(tab.path)}?`,
      detail: 'Your changes will be lost if you don\'t save them.',
      buttons: ['Save', 'Don\'t Save', 'Cancel'],
    });
    if (choice === 2 || (choice === 0 && !(await saveTab(tab)))) return false;
  }
  removeTab(tab);
  return true;
}

/** Pick up changes other programs made to open files. Unsaved edits are never replaced. */
async function syncTabsWithDisk() {
  await Promise.all(tabs.filter(isFile).map(async (tab) => {
    const { path } = tab;
    const isStale = () => !tabs.includes(tab) || tab.path !== path;
    try {
      await tab.saving;
      const mtimeMs = await api.modifiedTime(path);
      if (isStale()) return;
      tab.missing = mtimeMs === null;
      updateTab(tab);
      if (mtimeMs === tab.mtimeMs || isDirty(tab)) return;
      const file = await api.readFile(path);
      if (isStale() || isDirty(tab)) return;
      tab.mtimeMs = file.mtimeMs;
      if (file.content !== modelText(tab.model)) {
        const { EndOfLineSequence } = monaco.editor;
        const edit = { range: tab.model.getFullModelRange(), text: file.content.replace(/^﻿/, '') };
        tab.model.pushEditOperations([], [edit], () => null);
        tab.model.pushEOL(file.content.includes('\r\n') ? EndOfLineSequence.CRLF : EndOfLineSequence.LF);
      }
      tab.savedVersion = tab.model.getAlternativeVersionId();
      updateTab(tab);
    } catch (error) {
      console.warn(`Cannot check ${path}:`, error); // e.g. locked right now; checked again on the next change
    }
  }));
}

/** Point open tabs at their new location after a file or folder was renamed. */
function retargetTabs(from, to) {
  for (const visit of visits) if (isUnder(from, visit.path)) visit.path = to + visit.path.slice(from.length);
  for (const tab of tabs.filter((t) => isUnder(from, t.path))) {
    const dirty = isDirty(tab);
    const oldModel = tab.model;
    const viewState = tab === activeTab ? editor.saveViewState() : tab.viewState;
    // Monaco models cannot change their URI (and so their language), hence a new one.
    tab.path = to + tab.path.slice(from.length);
    tab.model = createModel(tab.path, modelText(oldModel));
    tab.savedVersion = dirty ? -1 : tab.model.getAlternativeVersionId();
    tab.viewState = viewState;
    if (tab === activeTab) {
      editor.setModel(tab.model);
      editor.restoreViewState(viewState);
      updateStatus();
    }
    oldModel.dispose();
    updateTab(tab);
  }
}

function updateTitle() {
  document.title = activeTab
    ? `${isDirty(activeTab) ? '● ' : ''}${tabTitle(activeTab)} - Zoro Code`
    : 'Zoro Code';
}

const relativePath = (path) => (rootPath && path !== rootPath && isUnder(rootPath, path)
  ? path.slice(rootPath.endsWith(sep) ? rootPath.length : rootPath.length + 1) : path);

function updateStatus() {
  const tab = activeFile();
  const position = tab && editor.getPosition();
  const indent = tab?.model.getOptions();
  $('status-position').textContent = position ? `Ln ${position.lineNumber}, Col ${position.column}` : '';
  $('status-indent').textContent = tab ? `${indent.insertSpaces ? 'Spaces' : 'Tab size'}: ${indent.tabSize}` : '';
  $('status-eol').textContent = tab ? (tab.model.getEOL() === '\n' ? 'LF' : 'CRLF') : '';
  $('status-language').textContent = tab ? tab.model.getLanguageId() : '';
  $('run-button').hidden = !tab || !(SCRIPT_FILE.test(tab.path) || WEB_PAGE.test(tab.path));
  updateBreadcrumbs();
  updateChatContext();
}

function updateBreadcrumbs() {
  const tab = activeFile();
  $('breadcrumbs').hidden = !tab || !settings.breadcrumbs;
  if ($('breadcrumbs').hidden) return;
  const parts = relativePath(tab.path).split(sep).filter(Boolean).map((name) => [name]);
  for (const symbol of currentSymbols()) parts.push([icon(`symbol-${symbol.kind}`), ` ${symbol.name}`]);
  $('breadcrumbs').replaceChildren(...parts.flatMap((part, i) => (i ? [icon('chevron-right'), ...part] : part)));
}

/** Update everything that depends on the text: outline, word count and TODO marks. */
const refreshDocument = debounce(() => {
  const model = activeFile()?.model;
  refreshOutline();
  $('status-words').textContent = model && settings.wordCount ? `${(model.getValue().match(/[\p{L}\p{N}_'’-]+/gu) || []).length} words` : '';
  todoMarks.set(model && settings.todoHighlight
    ? model.findMatches('\\b(TODO|FIXME|HACK)\\b', false, true, true, null, false, 1000)
      .map(({ range }) => ({ range, options: { inlineClassName: 'todo-mark' } }))
    : []);
}, 150);
let todoMarks = null;

function cycleTab(step) {
  if (tabs.length) activateTab(tabs[(tabs.indexOf(activeTab) + step + tabs.length) % tabs.length]);
}

addCommand('file.open', 'File: Open File…', 'Mod+O', async () => {
  for (const file of await api.openFilesDialog()) await openFile(file);
});
addCommand('file.save', 'File: Save', 'Mod+S', () => activeFile() && saveTab(activeTab));
addCommand('file.saveAll', 'File: Save All', 'Mod+Shift+S', () => Promise.all(tabs.filter(isDirty).map(saveTab)));
addCommand('file.closeTab', 'File: Close Tab', 'Mod+W', () => activeTab && closeTab(activeTab));
addCommand('view.nextTab', 'View: Next Tab', 'Ctrl+Tab', () => cycleTab(1));
addCommand('view.previousTab', 'View: Previous Tab', 'Ctrl+Shift+Tab', () => cycleTab(-1));

// ---------------------------------------------------------------------------
// File explorer
// ---------------------------------------------------------------------------

let rootPath = null;
let selected = null; // { path, isDir }
let editingName = false; // an inline name input is open
let treeRender = 0;
const expanded = new Set();

async function openFolder() {
  const folder = await api.openFolderDialog();
  if (!folder) return;
  showView('explorer');
  await showFolder(folder);
}

async function showFolder(folder) {
  rootPath = folder;
  selected = null;
  expanded.clear();
  $('folder-name').textContent = basename(folder);
  $('folder-name').title = folder;
  $('window-title').textContent = basename(folder);
  $('status-folder').textContent = basename(folder);
  $('no-folder').hidden = true;
  $('tree').hidden = false;
  $('explorer-actions').hidden = false;
  clearSearch();
  updateStatus();
  await Promise.all([refreshTree(), refreshGit()]);
}

async function pickRecentFolder() {
  const folders = (await api.getRecentFolders()).filter((folder) => folder !== rootPath);
  const open = (folder) => api.openRecentFolder(folder).then(showFolder).catch((error) => showError('Cannot open the folder', error));
  showPicker('Switch to a folder', [
    { label: 'Open Folder…', run: () => runCommand('file.openFolder') },
    ...folders.map((folder) => ({ label: basename(folder), detail: dirname(folder), run: () => open(folder) })),
  ]);
}

async function fillRecent() {
  const folders = (await api.getRecentFolders()).filter((folder) => folder !== rootPath).slice(0, 5);
  $('recent').hidden = !folders.length;
  $('recent-list').replaceChildren(...folders.map((folder) => {
    const button = el('button', { title: folder }, el('span', { textContent: basename(folder) }), el('span', { textContent: dirname(folder) }));
    button.addEventListener('click', async () => {
      try {
        await showFolder(await api.openRecentFolder(folder));
        fillRecent();
      } catch (error) {
        showError('Cannot open the folder', error);
      }
    });
    return button;
  }));
}

async function refreshTree() {
  if (!rootPath || editingName) return;
  const render = ++treeRender;
  const rows = await buildRows(rootPath, 0);
  if (render !== treeRender || editingName) return; // superseded while reading
  const scroll = $('tree-scroll').scrollTop;
  $('tree').replaceChildren(...rows);
  $('tree-scroll').scrollTop = scroll;
  decorateTree();
}

async function buildRows(dir, depth) {
  let items;
  try {
    items = (await api.readDir(dir)).filter((item) => item.name !== '.git');
  } catch (error) {
    if (dir === rootPath || expanded.delete(dir)) showError(`Cannot read ${basename(dir)}`, error);
    return [];
  }
  const rows = await Promise.all(items.map(async (item) => [
    createRow(item, depth),
    ...(item.isDir && expanded.has(item.path) ? await buildRows(item.path, depth + 1) : []),
  ]));
  return rows.flat();
}

function createRow(item, depth) {
  const row = el('div', { className: 'row', title: item.path },
    item.isDir ? el('i', { className: 'codicon codicon-chevron-right twisty' }) : el('span', { className: 'twisty' }),
    item.isDir ? folderIcon(item.name, expanded.has(item.path)) : fileIcon(item.name),
    el('span', { className: 'label', textContent: item.name }));
  row.item = item;
  row.depth = depth;
  row.style.setProperty('--depth', depth);
  row.setAttribute('role', 'treeitem');
  row.setAttribute('aria-level', depth + 1);
  if (item.isDir) row.setAttribute('aria-expanded', String(expanded.has(item.path)));
  row.classList.toggle('selected', selected?.path === item.path);
  return row;
}

const treeRows = () => [...$('tree').children].filter((row) => row.item);
const findRow = (path) => treeRows().find((row) => row.item.path === path);

function select(item) {
  selected = item;
  for (const row of treeRows()) row.classList.toggle('selected', row.item.path === item?.path);
  if (item) findRow(item.path)?.scrollIntoView({ block: 'nearest' });
}

async function activateItem(item) {
  select(item);
  if (!item.isDir) {
    await openFile(item.path);
    return;
  }
  if (!expanded.delete(item.path)) expanded.add(item.path);
  await refreshTree();
}

/**
 * Show a name input in `row` and call `commit(name)` once it is confirmed.
 * Enter or clicking elsewhere confirms, Escape cancels.
 */
function editName(row, initial, commit) {
  editingName = true;
  const input = el('input', { type: 'text', className: 'name-input', value: initial, spellcheck: false });
  row.querySelector('.label').replaceWith(input);
  input.focus();
  const dot = initial.lastIndexOf('.');
  input.setSelectionRange(0, dot > 0 && !row.item?.isDir ? dot : initial.length);

  let done = false;
  const finish = async (accept) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    try {
      if (accept && name && name !== initial) await commit(name);
    } catch (error) {
      showError(initial ? 'Cannot rename' : 'Cannot create', error);
    } finally {
      editingName = false;
      await refreshTree();
    }
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
}

async function createItem(isDir) {
  if (!rootPath) throw new Error('Open a folder first');
  if (editingName) return;
  showView('explorer');
  openPane('files');
  let parent = rootPath;
  if (selected) parent = selected.isDir ? selected.path : dirname(selected.path);
  if (parent !== rootPath) expanded.add(parent);
  await refreshTree();
  const parentRow = findRow(parent);
  const row = createRow({ name: '', path: '', isDir }, parentRow ? parentRow.depth + 1 : 0);
  row.item = null;
  if (parentRow) parentRow.after(row);
  else $('tree').prepend(row);
  row.scrollIntoView({ block: 'nearest' });
  editName(row, '', async (name) => {
    const path = await api.create(parent, name, isDir);
    selected = { path, isDir };
    if (!isDir) await openFile(path);
  });
}

function renameItem() {
  const row = selected && !editingName && findRow(selected.path);
  if (!row) return;
  showView('explorer');
  openPane('files');
  const { path, isDir, name } = row.item;
  editName(row, name, async (newName) => {
    const target = path.slice(0, path.length - name.length) + newName;
    if (tabs.some((t) => isUnder(target, t.path) && !isUnder(path, t.path))) {
      throw new Error(`a tab for "${newName}" is still open; close it first`);
    }
    // Let running saves finish, or they would recreate the old file.
    await Promise.all(tabs.filter((t) => isUnder(path, t.path)).map((t) => t.saving));
    const newPath = await api.rename(path, newName);
    retargetTabs(path, newPath);
    for (const dir of [...expanded].filter((d) => isUnder(path, d))) {
      expanded.delete(dir);
      expanded.add(newPath + dir.slice(path.length));
    }
    selected = { path: newPath, isDir };
  });
}

async function deleteItem() {
  if (!selected || editingName) return;
  const { path, isDir } = selected;
  const affected = tabs.filter((t) => isUnder(path, t.path));
  const bin = api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  const choice = await api.ask({
    message: isDir ? `Delete the folder "${basename(path)}" and everything in it?` : `Delete "${basename(path)}"?`,
    detail: `It will be moved to the ${bin}.${affected.some(isDirty) ? ' Unsaved changes in open tabs will be lost.' : ''}`,
    buttons: ['Delete', 'Cancel'],
  });
  if (choice !== 0) return;
  await Promise.all(affected.map((t) => t.saving));
  await api.trash(path);
  affected.forEach(removeTab);
  selected = null;
  await refreshTree();
}

function showContextMenu(x, y, ids) {
  const menu = $('context-menu');
  menu.replaceChildren(...ids.map((id) => {
    const item = el('button', { textContent: commands.get(id).title.replace(/^\w+: /, '') });
    item.setAttribute('role', 'menuitem');
    item.dataset.command = id;
    return item;
  }));
  menu.hidden = false;
  menu.style.left = `${Math.min(x, innerWidth - menu.offsetWidth - 4)}px`;
  menu.style.top = `${Math.min(y, innerHeight - menu.offsetHeight - 4)}px`;
}

function handleTreeKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const rows = treeRows();
  const index = rows.findIndex((row) => row.item.path === selected?.path);
  const item = rows[index]?.item;
  const isOpen = item?.isDir && expanded.has(item.path);
  const actions = {
    ArrowDown: () => rows.length && select(rows[Math.min(index + 1, rows.length - 1)].item),
    ArrowUp: () => rows.length && select(rows[Math.max(index - 1, 0)].item),
    ArrowRight: () => item?.isDir && !isOpen && activateItem(item),
    ArrowLeft: () => {
      if (isOpen) activateItem(item);
      else if (item && findRow(dirname(item.path))) select(findRow(dirname(item.path)).item);
    },
    Enter: () => item && activateItem(item),
    F2: () => runCommand('explorer.rename'),
    Delete: () => runCommand('explorer.delete'),
  };
  if (!actions[event.key]) return;
  event.preventDefault();
  actions[event.key]();
}

// ---------------------------------------------------------------------------
// Workbench layout: views in the sidebar, collapsible panes, dividers
// ---------------------------------------------------------------------------

// Remembered between sessions.
const layout = { sidebar: true, view: 'explorer', sidebarWidth: 270, chat: true, chatWidth: 350, closedPanes: [] };

function loadLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem('layout')) || {};
    for (const key of Object.keys(layout)) if (typeof saved[key] === typeof layout[key]) layout[key] = saved[key];
  } catch (error) {
    console.warn('Ignoring the saved layout:', error);
  }
}

function saveLayout(changes) {
  Object.assign(layout, changes);
  localStorage.setItem('layout', JSON.stringify(layout));
}

function setSidebarVisible(visible) {
  $('sidebar').hidden = !visible;
  $('sidebar-sash').hidden = !visible;
  saveLayout({ sidebar: visible });
  markViewButton();
}

function markViewButton() {
  for (const button of document.querySelectorAll('[data-view-button]')) {
    button.classList.toggle('active', layout.sidebar && button.dataset.viewButton === layout.view);
  }
}

function showView(name) {
  for (const view of document.querySelectorAll('.view')) view.hidden = view.dataset.view !== name;
  saveLayout({ view: name });
  setSidebarVisible(true);
}

/** Show a view and focus it. Clicking the icon of the open view hides the sidebar. */
function addViewCommand(name, title, keys, focus) {
  addCommand(`view.${name}`, `View: ${title}`, keys, () => {
    const isClick = document.activeElement?.closest('#activitybar');
    if (isClick && layout.sidebar && layout.view === name) {
      setSidebarVisible(false);
      return;
    }
    showView(name);
    focus();
  });
}

function setPaneOpen(pane, open) {
  pane.classList.toggle('open', open);
  pane.querySelector('.pane-toggle').setAttribute('aria-expanded', String(open));
  const closed = new Set(layout.closedPanes);
  closed[open ? 'delete' : 'add'](pane.dataset.pane);
  saveLayout({ closedPanes: [...closed] });
}

const openPane = (name) => setPaneOpen(document.querySelector(`[data-pane="${name}"]`), true);

function setupLayout() {
  loadLayout();
  for (const pane of document.querySelectorAll('.pane')) {
    setPaneOpen(pane, !layout.closedPanes.includes(pane.dataset.pane));
    pane.querySelector('.pane-toggle').addEventListener('click', () => setPaneOpen(pane, !pane.classList.contains('open')));
  }
  const sidebarVisible = layout.sidebar;
  showView(document.querySelector(`[data-view="${CSS.escape(layout.view)}"]`) ? layout.view : 'explorer');
  setSidebarVisible(sidebarVisible);
  setChatVisible(layout.chat);
  $('sidebar').style.width = `${clamp(layout.sidebarWidth, 170, 600)}px`;
  $('chat').style.width = `${clamp(layout.chatWidth, 260, 700)}px`;

  const barWidth = $('activitybar').offsetWidth;
  const room = (other) => Math.max(260, innerWidth - barWidth - (other.hidden ? 0 : other.offsetWidth) - 240);
  makeSash($('sidebar-sash'), $('sidebar'), 'width', (e) => clamp(e.clientX - barWidth, 170, room($('chat'))),
    (sidebarWidth) => saveLayout({ sidebarWidth }));
  makeSash($('chat-sash'), $('chat'), 'width', (e) => clamp(innerWidth - e.clientX, 260, room($('sidebar'))),
    (chatWidth) => saveLayout({ chatWidth }));

  for (const button of document.querySelectorAll('#activitybar [data-command]')) {
    const { title, keys } = commands.get(button.dataset.command);
    button.title = title.replace(/^\w+: /, '') + (keys ? ` (${formatKeys(keys)})` : '');
  }
}

async function setupMenuBar() {
  const labels = await api.getMenuLabels();
  $('menubar').append(...labels.map((label, index) => {
    const button = el('button', { textContent: label });
    button.setAttribute('aria-haspopup', 'menu');
    button.addEventListener('click', () => {
      const { left, bottom } = button.getBoundingClientRect();
      api.popupMenu(index, left, bottom);
    });
    return button;
  }));
}

/** Let a divider resize `target`. `measure` turns a pointer event into the new size. */
function makeSash(sash, target, property, measure, done = () => {}) {
  let size = null;
  const move = (event) => {
    size = measure(event);
    target.style[property] = `${size}px`;
  };
  sash.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    sash.setPointerCapture(event.pointerId);
    sash.classList.add('dragging');
    sash.addEventListener('pointermove', move);
  });
  sash.addEventListener('lostpointercapture', () => {
    sash.classList.remove('dragging');
    sash.removeEventListener('pointermove', move);
    if (size !== null) done(size);
  });
}

function setupExplorer() {
  const tree = $('tree');
  tree.addEventListener('click', (event) => {
    if (event.target.closest('.name-input')) return;
    const item = event.target.closest('.row')?.item;
    if (item) activateItem(item);
    else select(null); // empty space: new files go to the top folder
  });
  tree.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    if (editingName) return;
    const item = event.target.closest('.row')?.item || null;
    select(item);
    showContextMenu(event.clientX, event.clientY,
      ['explorer.newFile', 'explorer.newFolder', ...(item ? ['explorer.rename', 'explorer.delete', 'explorer.reveal'] : [])]);
  });
  tree.addEventListener('keydown', handleTreeKey);

  const hideMenu = () => { $('context-menu').hidden = true; };
  const hideNotifications = () => { $('notifications').hidden = true; };
  window.addEventListener('pointerdown', (event) => { if (!event.target.closest('#context-menu')) hideMenu(); }, true);
  window.addEventListener('pointerdown', (event) => { if (!event.target.closest('#notifications, #status-bell')) hideNotifications(); }, true);
  window.addEventListener('keydown', (event) => { if (event.key === 'Escape') { hideMenu(); hideNotifications(); } }, true);
  window.addEventListener('blur', hideMenu);
  $('context-menu').addEventListener('click', hideMenu);

  const refresh = () => { refreshTree(); syncTabsWithDisk(); refreshGit(); };
  api.onFilesChanged(refresh);
  window.addEventListener('focus', refresh);
}

addCommand('file.openFolder', 'File: Open Folder…', 'Mod+Shift+O', openFolder);
addCommand('file.openRecent', 'File: Open Recent Folder…', null, pickRecentFolder);
addCommand('explorer.newFile', 'Explorer: New File', null, () => createItem(false));
addCommand('explorer.newFolder', 'Explorer: New Folder', null, () => createItem(true));
addCommand('explorer.rename', 'Explorer: Rename', null, renameItem);
addCommand('explorer.delete', 'Explorer: Delete', null, deleteItem);
addCommand('explorer.reveal', 'Explorer: Reveal in File Manager', null, () => selected && api.reveal(selected.path));
addCommand('explorer.refresh', 'Explorer: Refresh', null, refreshTree);
addCommand('explorer.collapse', 'Explorer: Collapse Folders', null, () => { expanded.clear(); return refreshTree(); });
addViewCommand('explorer', 'Explorer', 'Mod+Shift+E', () => $('tree').focus());

// ---------------------------------------------------------------------------
// Terminal panel
// ---------------------------------------------------------------------------

// Each terminal: { id, term, fit, host, el }
const terminals = [];
let activeTerminal = null;
let nextTerminalId = 1;

/** A color of the current theme, such as '--bg'. */
const color = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

function terminalTheme() {
  const theme = {
    background: color('--bg'), foreground: color('--fg'), cursor: color('--accent'),
    cursorAccent: color('--bg'), selectionBackground: `${color('--accent')}55`,
  };
  // xterm's default palette is made for dark backgrounds.
  return document.body.dataset.base === 'dark' ? theme : {
    ...theme,
    black: '#1d2b27', red: '#b3261e', green: '#14784d', yellow: '#8a6100',
    blue: '#1f5fbf', magenta: '#8e3a9d', cyan: '#0b7285', white: '#5d6f69',
    brightBlack: '#5d6f69', brightRed: '#c9372c', brightGreen: '#1a8f5d', brightYellow: '#a07100',
    brightBlue: '#2f74da', brightMagenta: '#a44cb5', brightCyan: '#0d8599', brightWhite: '#1d2b27',
  };
}

const terminalOptions = () => ({
  fontSize: settings.terminalFontSize,
  fontFamily: settings.fontFamily,
  cursorBlink: settings.terminalCursorBlink,
  scrollback: settings.terminalScrollback,
  theme: terminalTheme(),
});

/** Open a terminal tab. With `scriptFile`, it runs that file first. */
async function newTerminal(scriptFile = null) {
  showPanel('terminal');
  const id = nextTerminalId++;
  const host = el('div', { className: 'terminal-host' });
  $('terminals').append(host);
  const term = new window.Terminal({
    ...terminalOptions(),
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(host);

  const terminal = { id, term, fit, host, isRun: Boolean(scriptFile) };
  terminal.el = createTabElement(() => activateTerminal(terminal), () => closeTerminal(terminal));
  terminal.el.querySelector('.dot').remove();
  terminal.el.querySelector('.label').textContent = `${id}: …`;
  $('terminal-tabs').append(terminal.el);
  terminals.push(terminal);
  activateTerminal(terminal);

  // Returning false leaves the key to the browser, which then copies or pastes.
  term.attachCustomKeyEventHandler((event) => {
    if (isMac || !event.ctrlKey || event.altKey) return true;
    const key = event.key.toLowerCase();
    return !(key === 'v' || (key === 'c' && term.hasSelection()));
  });
  term.onData((data) => api.writeTerminal(id, data));
  term.onResize(({ cols, rows }) => api.resizeTerminal(id, cols, rows));

  try {
    const shellName = await api.createTerminal(id, term.cols, term.rows, scriptFile);
    terminal.el.querySelector('.label').textContent = scriptFile ? `Run: ${basename(scriptFile)}` : `${id}: zoro`;
    terminal.el.title = shellName; // the real shell, shown on hover
    api.resizeTerminal(id, term.cols, term.rows); // in case it was resized while starting
  } catch (error) {
    closeTerminal(terminal);
    throw error;
  }
}

function activateTerminal(terminal) {
  activeTerminal = terminal;
  for (const t of terminals) t.host.hidden = t !== terminal;
  markActive(terminals, terminal);
  fitTerminal();
  terminal?.term.focus();
}

function fitTerminal() {
  if (activeTerminal && !$('panel').hidden && panelView === 'terminal') activeTerminal.fit.fit();
}

function closeTerminal(terminal) {
  const index = terminals.indexOf(terminal);
  if (index < 0) return;
  terminals.splice(index, 1);
  api.killTerminal(terminal.id);
  terminal.term.dispose();
  terminal.host.remove();
  terminal.el.remove();
  if (terminal === activeTerminal) activateTerminal(terminals[index] || terminals[index - 1] || null);
  if (!terminals.length && panelView === 'terminal') setPanelVisible(false);
}

function setPanelVisible(visible) {
  $('panel').hidden = !visible;
  $('panel-sash').hidden = !visible;
  if (!visible && activeFile()) editor.focus();
}

let panelView = 'terminal'; // or 'problems'

function showPanel(view) {
  panelView = view;
  $('terminals').hidden = view !== 'terminal';
  $('terminal-tabs').style.visibility = view === 'terminal' ? '' : 'hidden';
  $('problems').hidden = view !== 'problems';
  for (const button of document.querySelectorAll('[data-panel-button]')) {
    button.classList.toggle('active', button.dataset.panelButton === view);
    button.setAttribute('aria-selected', String(button.dataset.panelButton === view));
  }
  setPanelVisible(true);
}

async function showTerminal() {
  if (!terminals.length) return newTerminal();
  showPanel('terminal');
  activateTerminal(activeTerminal);
}

async function toggleTerminal() {
  if (!$('panel').hidden && panelView === 'terminal') setPanelVisible(false);
  else await showTerminal();
}

async function togglePanel() {
  if (!$('panel').hidden) setPanelVisible(false);
  else if (panelView === 'problems') showPanel('problems');
  else await showTerminal();
}

/** List syntax errors and warnings of the open files. */
function refreshProblems() {
  const { Error: ERROR, Warning: WARNING } = monaco.MarkerSeverity;
  const markers = monaco.editor.getModelMarkers({}).filter((m) => m.severity >= WARNING && m.resource.scheme === 'file');
  const errors = markers.filter((m) => m.severity === ERROR).length;
  $('status-problems').replaceChildren(icon('error'), ` ${errors} `, icon('warning'), ` ${markers.length - errors}`);
  $('problem-count').textContent = markers.length;
  $('problem-count').hidden = !markers.length;

  const rows = [];
  for (const tab of tabs.filter(isFile)) {
    const own = markers.filter((m) => m.resource.toString() === tab.model.uri.toString());
    if (!own.length) continue;
    rows.push(el('div', { className: 'row' }, fileIcon(tab.path), el('span', { className: 'label', textContent: basename(tab.path) }),
      el('span', { className: 'detail', textContent: dirname(relativePath(tab.path)) })));
    for (const m of own.sort((a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber)) {
      const type = m.severity === ERROR ? 'error' : 'warning';
      const mark = icon(type);
      mark.classList.add(`severity-${type}`);
      const row = el('div', { className: 'row', title: m.message }, mark, el('span', { className: 'label', textContent: m.message }),
        el('span', { className: 'detail', textContent: `Ln ${m.startLineNumber}, Col ${m.startColumn}` }));
      row.style.setProperty('--depth', 1.5);
      rows.push(makeClickable(row, () => openFile(tab.path, { line: m.startLineNumber, column: m.startColumn })));
    }
  }
  if (!rows.length) rows.push(el('p', { className: 'empty', textContent: 'No problems in the open files.' }));
  $('problems').replaceChildren(...rows);
}

function setupTerminals() {
  const find = (id) => terminals.find((t) => t.id === id);
  api.onTerminalData((id, data) => find(id)?.term.write(data));
  api.onTerminalExit((id, exitCode) => {
    const terminal = find(id);
    if (!terminal) return;
    if (exitCode === 0) closeTerminal(terminal);
    else terminal.term.write(`\r\n[The shell exited with code ${exitCode}]\r\n`);
  });
  new ResizeObserver(fitTerminal).observe($('terminals'));
  makeSash($('panel-sash'), $('panel'), 'height',
    (e) => clamp($('main').getBoundingClientRect().bottom - e.clientY, 90, $('main').clientHeight - 120));
}

/** Save the current file and run it. Running again stops the previous run. */
async function runFile() {
  const tab = activeFile();
  if (!tab) throw new Error('Open a file first');
  const isPage = WEB_PAGE.test(tab.path);
  if (!isPage && !SCRIPT_FILE.test(tab.path)) throw new Error('Only JavaScript, TypeScript, Python and HTML files can be run');
  if (isDirty(tab) && !(await saveTab(tab))) return;
  if (isPage) {
    await api.openPage(tab.path);
    return;
  }
  terminals.filter((t) => t.isRun).forEach(closeTerminal);
  await newTerminal(tab.path);
}

addCommand('run.file', 'Run: Run File', 'F5', runFile);
addCommand('view.togglePanel', 'View: Toggle Panel', 'Mod+J', togglePanel);
addCommand('view.terminal', 'View: Terminal', null, showTerminal);
addCommand('view.problems', 'View: Problems', 'Mod+Shift+M', () => showPanel('problems'));
addCommand('view.toggleTerminal', 'View: Toggle Terminal', 'Mod+`', toggleTerminal);
addCommand('terminal.new', 'Terminal: New Terminal', 'Mod+Shift+`', () => newTerminal());

// ---------------------------------------------------------------------------
// Quick open and command palette
// ---------------------------------------------------------------------------

const MAX_PICKS = 100;
let picker = null; // { items, matches, index, returnFocus }

/**
 * Show a searchable list. Items are { label, detail, keys, run }. `createItem`
 * can make an extra item from the typed text, if no label is exactly that.
 */
function showPicker(placeholder, items, createItem = null) {
  const returnFocus = picker ? picker.returnFocus : document.activeElement;
  picker = { items, createItem, matches: [], index: 0, returnFocus };
  $('picker').hidden = false;
  $('picker-input').placeholder = placeholder;
  $('picker-input').value = '';
  $('picker-input').focus();
  filterPicker();
}

function hidePicker() {
  if (!picker) return;
  const { returnFocus } = picker;
  picker = null;
  $('picker').hidden = true;
  returnFocus?.focus?.();
}

/** Score `text` against the typed letters, which must appear in order. Higher is better, -1 is no match. */
function fuzzyScore(query, text) {
  const haystack = text.toLowerCase();
  const exact = haystack.indexOf(query);
  if (exact >= 0) return 1000 - exact - text.length / 100;
  let score = 0;
  let from = 0;
  for (const letter of query) {
    const at = haystack.indexOf(letter, from);
    if (at < 0) return -1;
    score += at === from ? 5 : 1; // runs of letters count more
    from = at + 1;
  }
  return score - text.length / 100;
}

function filterPicker() {
  const query = $('picker-input').value.toLowerCase().replace(/\s+/g, '');
  const score = (item) => {
    const onLabel = fuzzyScore(query, item.label.replace(/\s+/g, ''));
    if (onLabel >= 0) return onLabel + 1000; // a file's name counts more than its folder
    return item.detail ? fuzzyScore(query.replaceAll('/', sep), item.detail) : -1;
  };
  picker.matches = !query ? picker.items.slice(0, MAX_PICKS) : picker.items
    .map((item) => ({ item, score: score(item) }))
    .filter((m) => m.score > -1)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_PICKS)
    .map((m) => m.item);
  const typed = $('picker-input').value.trim();
  if (picker.createItem && typed && !picker.items.some((item) => item.label === typed)) picker.matches.push(picker.createItem(typed));
  picker.index = 0;

  $('picker-list').replaceChildren(...picker.matches.map((item, index) => {
    const row = el('div', { className: 'pick' },
      el('span', { textContent: item.label }), el('span', { className: 'detail', textContent: item.detail || '' }));
    if (item.keys) row.append(el('kbd', { textContent: formatKeys(item.keys) }));
    row.setAttribute('role', 'option');
    row.addEventListener('click', () => acceptPick(index));
    return row;
  }));
  if (!picker.matches.length) $('picker-list').append(el('div', { className: 'pick-empty', textContent: 'No matches' }));
  movePick(0);
}

function movePick(step) {
  const count = picker.matches.length;
  if (!count) return;
  picker.index = (picker.index + step + count) % count;
  [...$('picker-list').children].forEach((row, i) => {
    row.classList.toggle('active', i === picker.index);
    row.setAttribute('aria-selected', String(i === picker.index));
  });
  $('picker-list').children[picker.index].scrollIntoView({ block: 'nearest' });
}

function acceptPick(index) {
  const item = picker.matches[index];
  if (!item) return;
  hidePicker(); // first, so that the command sees the original focus
  item.run();
}

const formatKeys = (keys) => (isMac
  ? keys.replace('Mod+', '⌘').replace('Ctrl+', '⌃').replace('Shift+', '⇧')
  : keys.replace('Mod', 'Ctrl'));

async function showQuickOpen() {
  if (!rootPath) throw new Error('Open a folder first');
  const root = rootPath.endsWith(sep) ? rootPath : rootPath + sep;
  const files = await api.listFiles();
  showPicker('Go to file…', files.map((file) => ({ label: basename(file), detail: file, run: () => openFile(root + file) })));
}

function showPalette() {
  showPicker('Type a command…', [...commands.values()]
    .filter((c) => c.title)
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((c) => ({ label: c.title, keys: c.keys, run: () => runCommand(c.id) })));
}

function setupPicker() {
  $('picker-input').addEventListener('input', filterPicker);
  $('picker-input').addEventListener('keydown', (event) => {
    const actions = {
      ArrowDown: () => movePick(1),
      ArrowUp: () => movePick(-1),
      Enter: () => acceptPick(picker.index),
      Escape: hidePicker,
      Tab: () => {}, // keep the focus here
    };
    if (!actions[event.key] || event.isComposing) return;
    event.preventDefault();
    actions[event.key]();
  });
  $('picker').addEventListener('mousedown', (event) => {
    if (event.target === $('picker')) hidePicker();
    else if (event.target !== $('picker-input')) event.preventDefault(); // keep typing after a click in the list
  });
}

addCommand('quickOpen.show', 'File: Go to File…', 'Mod+P', showQuickOpen);
addCommand('palette.show', 'View: Command Palette', 'Mod+Shift+P', showPalette);
addCommand('editor.palette', null, 'F1', showPalette); // instead of Monaco's own palette
addCommand('view.toggleSidebar', 'View: Toggle Sidebar', 'Mod+B', () => setSidebarVisible($('sidebar').hidden));

for (const [title, action] of [
  ['Edit: Find', 'actions.find'],
  ['Edit: Replace', 'editor.action.startFindReplaceAction'],
  ['Edit: Go to Line…', 'editor.action.gotoLine'],
  ['Edit: Format Document', 'editor.action.formatDocument'],
  ['Edit: Toggle Line Comment', 'editor.action.commentLine'],
  ['Selection: Select All', 'editor.action.selectAll'],
  ['Selection: Expand Selection', 'editor.action.smartSelect.expand'],
  ['Selection: Shrink Selection', 'editor.action.smartSelect.shrink'],
  ['Selection: Copy Line Up', 'editor.action.copyLinesUpAction'],
  ['Selection: Copy Line Down', 'editor.action.copyLinesDownAction'],
  ['Selection: Move Line Up', 'editor.action.moveLinesUpAction'],
  ['Selection: Move Line Down', 'editor.action.moveLinesDownAction'],
  ['Selection: Add Cursor Above', 'editor.action.insertCursorAbove'],
  ['Selection: Add Cursor Below', 'editor.action.insertCursorBelow'],
  ['Selection: Add Next Occurrence', 'editor.action.addSelectionToNextFindMatch'],
  ['Selection: Select All Occurrences', 'editor.action.selectHighlights'],
]) {
  addCommand(action, title, null, () => {
    if (!activeFile()) return;
    editor.focus();
    editor.trigger('palette', action);
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

let settings = null;

let settingsPath = null; // settings.json, once it was opened

const editorOptions = () => ({
  fontSize: settings.fontSize,
  fontFamily: settings.fontFamily,
  fontLigatures: settings.fontLigatures,
  tabSize: settings.tabSize,
  insertSpaces: settings.insertSpaces,
  wordWrap: settings.wordWrap ? 'on' : 'off',
  lineNumbers: settings.lineNumbers,
  renderWhitespace: settings.renderWhitespace,
  cursorStyle: settings.cursorStyle,
  smoothScrolling: settings.smoothScrolling,
  minimap: { enabled: settings.minimap },
  stickyScroll: { enabled: settings.stickyScroll },
  bracketPairColorization: { enabled: settings.bracketColors },
  guides: { bracketPairs: settings.bracketColors },
});

/** Syntax colors of the Zoro themes. The other themes use Monaco's own. */
const syntaxRules = (colors) => Object.entries(colors).map(([token, foreground]) => ({ token, foreground }));
const SYNTAX_RULES = {
  dark: syntaxRules({
    comment: '6f8a78', keyword: '5fd67f', string: 'e9c46a', 'string.key.json': '8fdcc0', 'string.value.json': 'e9c46a', number: 'f2957f',
    regexp: 'f2957f', type: '8fdcc0', tag: '5fd67f', 'attribute.name': '8fdcc0', 'attribute.value': 'e9c46a', delimiter: 'a9bdaf',
  }),
  light: syntaxRules({
    comment: '5f7566', keyword: '14742f', string: '855800', 'string.key.json': '0b6b62', 'string.value.json': '855800', number: 'b03a26',
    regexp: 'b03a26', type: '0b6b62', tag: '14742f', 'attribute.name': '0b6b62', 'attribute.value': '855800',
  }),
};

function applySettings(next) {
  const previous = settings;
  settings = next;
  const { base } = THEMES.find((theme) => theme.value === settings.theme);
  document.body.dataset.theme = settings.theme;
  document.body.dataset.base = base;
  if (previous?.animations !== settings.animations) showWelcomeArt();
  monaco.editor.defineTheme('zoro', {
    base: base === 'dark' ? 'vs-dark' : 'vs', inherit: true, rules: SYNTAX_RULES[settings.theme] || [],
    colors: {
      'editor.background': color('--bg'), 'editorGutter.background': color('--bg'), 'minimap.background': color('--bg'),
      'editorStickyScroll.background': color('--bg'), 'editorStickyScrollHover.background': color('--hover'),
      'editor.selectionBackground': `${color('--accent')}44`, 'editorLineNumber.activeForeground': color('--accent'),
      'editorCursor.foreground': color('--accent'), focusBorder: color('--accent'),
      'editorWidget.background': color('--bg-float'), 'editorWidget.border': color('--border'), 'input.background': color('--bg-input'),
    },
  });
  monaco.editor.setTheme('zoro');
  editor.updateOptions(editorOptions());
  diffEditor?.updateOptions({ ...editorOptions(), minimap: { enabled: false } });
  if (previous && (previous.tabSize !== settings.tabSize || previous.insertSpaces !== settings.insertSpaces)) {
    for (const tab of tabs.filter(isFile)) tab.model.detectIndentation(settings.insertSpaces, settings.tabSize);
  }
  for (const { term } of terminals) Object.assign(term.options, terminalOptions());
  fitTerminal();
  refreshDocument();
  updateStatus();
  refreshSettingsViews();
  if (previous) {
    syncTabsWithDisk(); // settings.json may be open
    if (previous.git !== settings.git) refreshGit();
    if (previous.git !== settings.git || previous.localHistory !== settings.localHistory) refreshTimeline();
  }
}

const changeFontSize = (step) => api.updateSettings({ fontSize: settings.fontSize + step });

for (const { value, label } of THEMES) {
  addCommand(`settings.theme.${value}`, `Theme: ${label.replace('Zoro ', '')}`, null, () => api.updateSettings({ theme: value }));
}
addCommand('settings.pickTheme', 'Preferences: Color Theme…', null, () => showPicker('Select a color theme',
  THEMES.map(({ value, label }) => ({ label, detail: value === settings.theme ? 'current' : '', run: () => api.updateSettings({ theme: value }) }))));
addCommand('settings.fontLarger', 'Font Size: Increase', 'Mod+=', () => changeFontSize(1));
addCommand('settings.fontSmaller', 'Font Size: Decrease', 'Mod+-', () => changeFontSize(-1));
addCommand('settings.fontReset', 'Font Size: Reset', 'Mod+0', () => api.updateSettings({ fontSize: 14 }));
addCommand('settings.openFile', 'Settings: Open settings.json', null, async () => {
  settingsPath = await api.getSettingsFile();
  await openFile(settingsPath);
});
addCommand('help.about', 'Help: About Zoro Code', null, () => api.showAbout());

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------

function fillWelcome() {
  for (const id of ['file.openFolder', 'quickOpen.show', 'palette.show', 'zoro.toggle', 'view.toggleTerminal', 'settings.open']) {
    const { title, keys } = commands.get(id);
    $('welcome-keys').append(
      el('dt', { textContent: title.replace(/^\w+: /, '') }),
      el('dd', {}, el('kbd', { textContent: formatKeys(keys) })));
  }
}

function loadMonaco() {
  const amdRequire = window.require;
  amdRequire.config({ paths: { vs: new URL('../node_modules/monaco-editor/min/vs', location.href).href } });
  return new Promise((resolve, reject) => {
    amdRequire(['vs/editor/editor.main'], (module) => resolve(window.monaco || module), reject);
  });
}

function setupMonaco() {
  // Files are opened one at a time, without their project's dependencies or
  // tsconfig, so type errors would be mostly noise. Syntax errors still show.
  const ts = monaco.typescript || monaco.languages.typescript;
  for (const defaults of [ts.typescriptDefaults, ts.javascriptDefaults]) {
    defaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
    defaults.setCompilerOptions({
      target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.Preserve, allowJs: true, allowNonTsExtensions: true,
    });
  }

  editor = monaco.editor.create($('editor'), {
    model: null, automaticLayout: true, fixedOverflowWidgets: true,
  });
  editor.onDidChangeCursorSelection(() => { updateStatus(); markCurrentSymbol(); recordVisit(); });
  editor.onDidBlurEditorWidget(() => { if (settings.autoSave === 'onFocusChange') saveAutomatically(); });
  todoMarks = editor.createDecorationsCollection();
  monaco.editor.onDidChangeMarkers(refreshProblems);
}

let closing = false;

async function handleCloseRequest() {
  if (closing) return; // already asking
  closing = true;
  let shouldClose = true;
  for (const tab of tabs.filter(isDirty)) {
    if (!(await closeTab(tab))) {
      shouldClose = false;
      break;
    }
  }
  closing = false;
  await api.replyToClose(shouldClose);
}

async function start() {
  monaco = await loadMonaco();
  setupMonaco();
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-command]');
    if (button) runCommand(button.dataset.command);
  });
  api.onCommand(runCommand);
  setupExplorer();
  setupTerminals();
  setupPicker();
  setupSearch();
  setupGit();
  setupSettingsViews();
  setupChat();
  setupLayout();
  fillWelcome();
  refreshProblems();
  showBell(false);
  api.onSettingsChanged(applySettings);
  applySettings(await api.getSettings());
  await setupMenuBar();
  const folder = await api.restoreFolder();
  if (folder) await showFolder(folder);
  await fillRecent();
  activateTab(activeTab);
  api.onCloseRequested(handleCloseRequest);
  await api.notifyReady();
  document.body.dataset.ready = 'true';
}

// Runs once the other scripts have been loaded too.
window.addEventListener('DOMContentLoaded', () => {
  start().catch((error) => showError('Zoro Code failed to start', error));
});
