'use strict';

const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, nativeTheme, protocol, safeStorage, shell } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const registerChat = require('./lib/chat');
const registerGit = require('./lib/git');
const registerHistory = require('./lib/history');
const listFiles = require('./lib/list-files');
const registerSearch = require('./lib/search');
const { SETTINGS, THEMES, DEFAULT_SETTINGS, cleanSettings } = require('./renderer/settings-schema');

const APP_NAME = 'Zoro Code';
const ORIGIN = 'zoro://app';
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';

app.setName(APP_NAME);

let win = null;

// ---------------------------------------------------------------------------
// App assets. They are served from a private zoro:// scheme rather than file://
// so that the renderer has a real origin (needed for web workers and a strict
// CSP) and can only load the few folders listed here.
// ---------------------------------------------------------------------------

const ASSET_ROOTS = [
  'renderer',
  'node_modules/monaco-editor/min',
  'node_modules/@xterm/xterm',
  'node_modules/@xterm/addon-fit',
].map((p) => path.join(__dirname, p));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
};

protocol.registerSchemesAsPrivileged([
  { scheme: 'zoro', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

/**
 * A file from the personal folder, or else the one that comes with the app. That
 * folder is not in git: it holds a logo for your own use, see scripts/make-icon.js.
 */
function personalOr(name, fallback) {
  const file = path.join(__dirname, 'personal', name);
  return fs.existsSync(file) ? file : path.join(__dirname, fallback);
}

const WELCOME_CUTOUT = path.join(__dirname, 'personal', 'welcome.png');
const logoFile = () => personalOr('logo.png', 'renderer/icons/zoro.svg');

async function serveAsset(request) {
  const url = new URL(request.url);
  if (url.host === 'app' && url.pathname === '/logo') {
    const type = logoFile().endsWith('.png') ? 'image/png' : MIME['.svg'];
    return new Response(await fsp.readFile(logoFile()), { headers: { 'content-type': type } });
  }
  if (url.host === 'app' && url.pathname === '/welcome-cutout' && fs.existsSync(WELCOME_CUTOUT)) {
    return new Response(await fsp.readFile(WELCOME_CUTOUT), { headers: { 'content-type': 'image/png' } });
  }
  if (url.host === 'app' && url.pathname === '/welcome-picture') {
    const bytes = await fsp.readFile(inUserData('welcome-picture')).catch(() => null);
    return bytes ? new Response(bytes, { headers: { 'cache-control': 'no-store' } }) : new Response('Not found', { status: 404 });
  }
  const file = path.join(__dirname, decodeURIComponent(url.pathname));
  if (url.host !== 'app' || !ASSET_ROOTS.some((root) => isInside(root, file))) {
    return new Response('Not found', { status: 404 });
  }
  try {
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    return new Response(await fsp.readFile(file), { headers: { 'content-type': type } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

// ---------------------------------------------------------------------------
// IPC helpers
// ---------------------------------------------------------------------------

/** Register an IPC handler that only answers our own page. */
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!event.senderFrame || !event.senderFrame.url.startsWith(`${ORIGIN}/`)) {
      throw new Error('Blocked IPC call from an unknown page');
    }
    return fn(...args);
  });
}

function send(channel, ...args) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args);
}

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

// ---------------------------------------------------------------------------
// File access. The renderer may only touch the opened folder, plus individual
// files the user picked in a dialog or already has open.
// ---------------------------------------------------------------------------

let workspaceRoot = null;
const grantedFiles = new Set();

function assertFileAllowed(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('Invalid path');
  const resolved = path.resolve(file);
  if (grantedFiles.has(resolved) || (workspaceRoot && isInside(workspaceRoot, resolved))) return resolved;
  throw new Error(`Access denied: ${file} is outside the opened folder`);
}

handle('dialog:openFiles', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Open File',
    properties: ['openFile', 'multiSelections'],
  });
  if (result.canceled) return [];
  for (const file of result.filePaths) grantedFiles.add(path.resolve(file));
  return result.filePaths;
});

handle('fs:readFile', async (file) => {
  const target = assertFileAllowed(file);
  const stat = await fsp.stat(target);
  if (!stat.isFile()) throw new Error('Not a regular file');
  if (stat.size > MAX_FILE_BYTES) throw new Error('File is larger than 50 MB');
  const bytes = await fsp.readFile(target);
  if (bytes.subarray(0, 8192).includes(0)) throw new Error('This looks like a binary file');
  let content;
  try {
    // Refuse anything that would not survive a load/save round trip.
    content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('File is not UTF-8 encoded text');
  }
  grantedFiles.add(target); // stays editable if another folder is opened later
  return { content, mtimeMs: stat.mtimeMs };
});

/** For create, rename and delete: must be strictly inside the opened folder. */
function assertInWorkspace(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('Invalid path');
  const resolved = path.resolve(file);
  if (!workspaceRoot || resolved === workspaceRoot || !isInside(workspaceRoot, resolved)) {
    throw new Error(`Access denied: ${file} is outside the opened folder`);
  }
  return resolved;
}

function assertValidName(name) {
  const invalid = isWindows ? /[<>:"/\\|?*\x00-\x1f]|[. ]$/ : /[/\x00]/;
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || invalid.test(name)) {
    throw new Error(`"${name}" is not a valid name`);
  }
}

const exists = (file) => fsp.lstat(file).then(() => true, () => false);

/** Modification time, or null if the file does not exist. */
async function modifiedTime(file) {
  try {
    return (await fsp.stat(file)).mtimeMs;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

handle('dialog:openFolder', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: 'Open Folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : openWorkspace(result.filePaths[0]);
});

function openWorkspace(folder) {
  workspaceRoot = path.resolve(folder);
  watchWorkspace();
  const { recent } = readState();
  writeState({ lastFolder: workspaceRoot, recent: [workspaceRoot, ...recent.filter((f) => f !== workspaceRoot)].slice(0, 8) });
  return workspaceRoot;
}

// Folders opened before. The page can only reopen a folder from this list, so
// it still cannot reach anything the user did not choose.
const stateFile = () => path.join(app.getPath('userData'), 'state.json');

function readState() {
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {};
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Ignoring unreadable state file:', error.message);
  }
  return {
    lastFolder: typeof state.lastFolder === 'string' ? state.lastFolder : null,
    recent: Array.isArray(state.recent) ? state.recent.filter((f) => typeof f === 'string') : [],
  };
}

function writeState(state) {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2));
  } catch (error) {
    console.warn('Cannot remember the opened folder:', error.message);
  }
}

const isFolder = (folder) => fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false;

handle('workspace:restore', () => {
  if (workspaceRoot) return workspaceRoot; // the window was closed and opened again (macOS)
  const { lastFolder } = readState();
  return settings.restoreFolder && lastFolder && isFolder(lastFolder) ? openWorkspace(lastFolder) : null;
});
handle('workspace:recent', () => readState().recent.filter(isFolder));
handle('workspace:openRecent', (folder) => {
  if (!readState().recent.includes(folder)) throw new Error('This folder is not in the list of recent folders');
  if (!isFolder(folder)) throw new Error('The folder no longer exists');
  return openWorkspace(folder);
});

/** Ask a question; resolves to the index of the chosen button. The last button must be the cancel button. */
handle('dialog:ask', async ({ message, detail, buttons }) => {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning', title: APP_NAME, message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
  });
  return response;
});

handle('fs:readDir', async (dir) => {
  const target = assertFileAllowed(dir);
  const entries = await fsp.readdir(target, { withFileTypes: true });
  const items = await Promise.all(entries.map(async (entry) => {
    const full = path.join(target, entry.name);
    const isDir = entry.isSymbolicLink()
      ? await fsp.stat(full).then((s) => s.isDirectory(), () => false)
      : entry.isDirectory();
    return { name: entry.name, path: full, isDir };
  }));
  return items.sort((a, b) => b.isDir - a.isDir || a.name.localeCompare(b.name, undefined, { numeric: true }));
});

handle('fs:modifiedTime', (file) => modifiedTime(assertFileAllowed(file)));

/**
 * Save a file. `expectedMtimeMs` is the version the editor last saw; if the file
 * has changed on disk since then, nothing is written and `conflict` is returned.
 * Pass null to overwrite regardless.
 */
handle('fs:writeFile', async (file, content, expectedMtimeMs) => {
  const target = assertFileAllowed(file);
  if (expectedMtimeMs !== null) {
    const current = await modifiedTime(target);
    if (current !== null && current !== expectedMtimeMs) return { conflict: true };
  }
  const write = () => fsp.writeFile(target, content, 'utf8');
  if (target === settingsFile()) {
    await write();
    loadSettings();
  } else {
    await history.around(target, content, write);
  }
  return { mtimeMs: await modifiedTime(target) };
});

handle('fs:create', async (dir, name, isDir) => {
  assertValidName(name);
  const target = assertInWorkspace(path.join(dir, name));
  if (await exists(target)) throw new Error(`"${name}" already exists`);
  if (isDir) await fsp.mkdir(target);
  else await fsp.writeFile(target, '', { flag: 'wx' });
  return target;
});

handle('fs:rename', async (from, name) => {
  assertValidName(name);
  const source = assertInWorkspace(from);
  const target = assertInWorkspace(path.join(path.dirname(source), name));
  if (source === target) return target;
  if (await exists(target)) {
    // On case-insensitive disks "a.js" -> "A.js" finds itself; that is not a clash.
    const [a, b] = await Promise.all([source, target].map((f) => fsp.lstat(f, { bigint: true })));
    const sameFile = source.toLowerCase() === target.toLowerCase() && a.ino === b.ino && a.dev === b.dev;
    if (!sameFile) throw new Error(`"${name}" already exists`);
  }
  await fsp.rename(source, target);
  for (const file of [...grantedFiles]) {
    if (isInside(source, file)) grantedFiles.add(path.join(target, path.relative(source, file)));
  }
  return target;
});

handle('fs:trash', (file) => shell.trashItem(assertInWorkspace(file)));

// Tell the renderer when something in the folder changes. Recursive watching is
// native on Windows and macOS; on Linux it needs one watch per directory, so
// there the explorer refreshes when the window regains focus instead.
let watcher = null;

function watchWorkspace() {
  watcher?.close();
  watcher = null;
  if (process.platform === 'linux') return;
  let timer = null;
  try {
    watcher = fs.watch(workspaceRoot, { recursive: true }, () => {
      timer ??= setTimeout(() => { timer = null; send('fs:changed'); }, 300);
    });
    watcher.on('error', () => {}); // e.g. the folder itself was deleted
  } catch (error) {
    console.warn('Cannot watch folder:', error.message);
  }
}

/** All files in the opened folder, as relative paths, for quick open. */
handle('fs:listFiles', () => listFiles(workspaceRoot));

handle('fs:reveal', (file) => shell.showItemInFolder(assertFileAllowed(file)));

// ---------------------------------------------------------------------------
// Settings: a JSON file in the user's app data folder
// ---------------------------------------------------------------------------

let settings = { ...DEFAULT_SETTINGS };

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const themeInfo = () => THEMES.find((theme) => theme.value === settings.theme);
const TITLE_BAR_HEIGHT = 35;

/** Colors of the window buttons, which the system draws over our title bar. */
const titleBarOverlay = () => ({
  color: themeInfo().bar || themeInfo().background, symbolColor: themeInfo().barForeground || themeInfo().foreground, height: TITLE_BAR_HEIGHT - 1,
});

function applySettings(next) {
  settings = next;
  nativeTheme.themeSource = themeInfo().base; // menus and dialogs
  if (!isMac && win && !win.isDestroyed()) win.setTitleBarOverlay(titleBarOverlay());
  send('settings:changed', settings);
}

function loadSettings() {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Ignoring unreadable settings file:', error.message);
  }
  applySettings(cleanSettings(saved, DEFAULT_SETTINGS));
}

/** Only values that differ from the defaults are stored. */
function saveSettings() {
  const changed = Object.fromEntries(SETTINGS.filter((s) => settings[s.key] !== s.default).map((s) => [s.key, settings[s.key]]));
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), `${JSON.stringify(changed, null, 2)}\n`);
}

handle('settings:get', () => settings);
handle('settings:update', (changes) => {
  applySettings(cleanSettings(changes, settings));
  saveSettings();
});
/** Let the user edit the settings file in a tab. */
handle('settings:file', () => {
  if (!fs.existsSync(settingsFile())) saveSettings();
  grantedFiles.add(settingsFile());
  return settingsFile();
});

// ---------------------------------------------------------------------------
// Features in their own files
// ---------------------------------------------------------------------------

const inUserData = (name) => path.join(app.getPath('userData'), name);
const getRoot = () => workspaceRoot;

const history = registerHistory({
  handle, assertFileAllowed, getBaseDir: () => inUserData('file-history'), isEnabled: () => settings.localHistory,
});
registerGit({ handle, getRoot, assertFileAllowed, isInside, trash: (file) => shell.trashItem(file) });
registerSearch({ handle, getRoot });
registerChat({ handle, send, safeStorage, getKeyFile: () => inUserData('zoro-key.bin'), getSettings: () => settings });

// ---------------------------------------------------------------------------
// The user's own picture for the welcome screen. A copy is kept in the app data folder.
// ---------------------------------------------------------------------------

const MAX_PICTURE_BYTES = 20 * 1024 * 1024;

handle('picture:exists', () => fs.existsSync(inUserData('welcome-picture')));
handle('picture:hasCutout', () => fs.existsSync(WELCOME_CUTOUT));
/** Returns false if the user cancelled. */
handle('picture:choose', async () => {
  const { canceled, filePaths: [file] } = await dialog.showOpenDialog(win, {
    title: 'Choose Welcome Picture',
    properties: ['openFile'],
    filters: [{ name: 'Pictures', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
  });
  if (canceled || !file) return false;
  if (!/\.(png|jpe?g|webp|gif)$/i.test(file)) throw new Error('Choose a PNG, JPEG, WebP or GIF picture');
  if ((await fsp.stat(file)).size > MAX_PICTURE_BYTES) throw new Error('The picture is larger than 20 MB');
  await fsp.copyFile(file, inUserData('welcome-picture'));
  return true;
});
handle('picture:reset', () => fsp.rm(inUserData('welcome-picture'), { force: true }));

// ---------------------------------------------------------------------------
// Terminals
// ---------------------------------------------------------------------------

const terminals = new Map(); // id (chosen by the renderer) -> pty

function defaultShell() {
  if (isWindows) {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // Both shells print their own banner unless told otherwise; show ours instead.
    const banner = `${APP_NAME} Terminal`;
    return fs.existsSync(powershell)
      ? { file: powershell, args: ['-NoLogo', '-NoExit', '-Command', `Write-Host '${banner}' -ForegroundColor Green; Write-Host`] }
      : { file: process.env.ComSpec || 'cmd.exe', args: ['/k', `echo ${banner}`] };
  }
  const file = process.env.SHELL || os.userInfo().shell || (isMac ? '/bin/zsh' : '/bin/bash');
  return { file, args: isMac ? ['-l'] : [] }; // macOS apps do not inherit the login environment
}

/** The program that runs a script file, or null if the type is not supported. */
function runnerFor(file) {
  const extension = path.extname(file).toLowerCase();
  if (/^\.[cm]?[jt]s$/.test(extension)) return 'node';
  if (extension === '.py') return pythonCommand();
  return null;
}

function pythonCommand() {
  if (!isWindows) return 'python3';
  const folders = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const has = (exe) => folders.some((dir) => !/\\WindowsApps\\?$/i.test(dir) && fs.existsSync(path.join(dir, exe)));
  // The python.exe in WindowsApps is usually just a link to the Microsoft Store.
  return !has('python.exe') && has('py.exe') ? 'py' : 'python';
}

/**
 * Shell arguments that run a script and then leave a normal prompt open. The
 * file name travels in an environment variable, so it never needs quoting.
 */
function runArguments(shellFile, runner, isTypeScript) {
  const name = path.basename(shellFile).toLowerCase();
  if (name === 'powershell.exe') {
    // Node.js runs TypeScript since 22.18. If the default one is older, use a
    // newer one from PATH. This is done in the shell as profiles can change PATH.
    const find = isTypeScript
      ? `$r = (Get-Command node -All -CommandType Application -ErrorAction SilentlyContinue | Where-Object { $_.Version -ge [version]'22.18' } | Select-Object -First 1).Source; if (-not $r) { $r = 'node'; Write-Host 'TypeScript files need Node.js 22.18 or newer.' -ForegroundColor Yellow }`
      : `$r = '${runner}'`;
    return ['-NoLogo', '-NoExit', '-Command', `${find}; Write-Host ('> ' + $r + ' ' + $env:ZORO_FILE) -ForegroundColor Green; & $r $env:ZORO_FILE`];
  }
  if (isWindows) return ['/k', `${runner} "%ZORO_FILE%"`];
  return [...(isMac ? ['-l'] : []), '-i', '-c', `trap : INT; ${runner} "$ZORO_FILE"; exec "$ZORO_SHELL" -i`];
}

/** Open a web page in the browser. */
handle('run:openPage', async (file) => {
  const target = assertFileAllowed(file);
  if (!/\.html?$/i.test(target)) throw new Error('Not a web page');
  const problem = await shell.openPath(target);
  if (problem) throw new Error(problem);
});

/** Start a shell. With `scriptFile`, it runs that file first. */
handle('terminal:create', (id, cols, rows, scriptFile) => {
  if (terminals.has(id)) throw new Error('Terminal already exists');
  const pty = require('node-pty'); // loaded late, so a broken native module only affects terminals
  let { file, args } = defaultShell();
  const env = { ...process.env, TERM_PROGRAM: 'ZoroCode', COLORTERM: 'truecolor' };
  delete env.ELECTRON_RUN_AS_NODE;
  let cwd = workspaceRoot && fs.existsSync(workspaceRoot) ? workspaceRoot : os.homedir();
  if (scriptFile) {
    const script = assertFileAllowed(scriptFile);
    const runner = runnerFor(script);
    if (!runner) throw new Error(`Cannot run ${path.extname(script) || 'this kind of'} files`);
    args = runArguments(file, runner, /ts$/i.test(script));
    env.ZORO_FILE = script;
    env.ZORO_SHELL = file;
    if (!workspaceRoot || !isInside(workspaceRoot, script)) cwd = path.dirname(script);
  }
  const terminal = pty.spawn(file, args, { name: 'xterm-256color', cols, rows, cwd, env });
  terminals.set(id, terminal);
  terminal.onData((data) => send('terminal:data', id, data));
  terminal.onExit(({ exitCode }) => {
    if (terminals.delete(id)) send('terminal:exit', id, exitCode);
  });
  return path.basename(file, '.exe');
});

handle('terminal:write', (id, data) => terminals.get(id)?.write(data));
handle('terminal:resize', (id, cols, rows) => {
  if (cols > 0 && rows > 0) terminals.get(id)?.resize(cols, rows);
});
handle('terminal:kill', (id) => killTerminal(id));

function killTerminal(id) {
  const terminal = terminals.get(id);
  terminals.delete(id);
  try {
    terminal?.kill();
  } catch (error) {
    console.warn('Cannot stop terminal:', error.message); // already exited
  }
}

// ---------------------------------------------------------------------------
// Window, menu and lifecycle
// ---------------------------------------------------------------------------

function showAbout() {
  return dialog.showMessageBox(win, {
    type: 'info',
    icon: logoFile().endsWith('.png') ? nativeImage.createFromBuffer(fs.readFileSync(logoFile())).resize({ width: 64, quality: 'best' }) : undefined,
    title: `About ${APP_NAME}`,
    message: APP_NAME,
    detail: [
      `Version ${app.getVersion()}`,
      `Electron ${process.versions.electron}, Chromium ${process.versions.chrome}, Node.js ${process.versions.node}`,
      '',
      'Built with the open-source projects Electron, Monaco Editor, xterm.js and node-pty.',
      'The Zoro chat uses Claude by Anthropic.',
    ].join('\n'),
    buttons: ['OK'],
    noLink: true,
  });
}

function buildMenu() {
  const command = (label, id, accelerator) => ({ label, accelerator, click: () => send('command', id) });
  // Keys that the editor handles itself are only shown in the menu.
  const editorCommand = (label, id, keys) => ({ ...command(label, id, isMac ? undefined : keys), registerAccelerator: false });
  const about = { label: `About ${APP_NAME}`, click: showAbout };
  const separator = { type: 'separator' };
  const template = [
    ...(isMac
      ? [{
          label: APP_NAME,
          submenu: [about, separator, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, separator, { role: 'quit' }],
        }]
      : []),
    {
      label: '&File',
      submenu: [
        command('Open File…', 'file.open', 'CmdOrCtrl+O'),
        command('Open Folder…', 'file.openFolder', 'CmdOrCtrl+Shift+O'),
        command('Open Recent Folder…', 'file.openRecent'),
        separator,
        command('Save', 'file.save', 'CmdOrCtrl+S'),
        command('Save All', 'file.saveAll', 'CmdOrCtrl+Shift+S'),
        separator,
        command('Settings', 'settings.open', 'CmdOrCtrl+,'),
        separator,
        command('Close Tab', 'file.closeTab', 'CmdOrCtrl+W'),
        ...(isMac ? [] : [{ role: 'quit' }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: '&Selection',
      submenu: [
        editorCommand('Select All in Editor', 'editor.action.selectAll', 'Ctrl+A'),
        editorCommand('Expand Selection', 'editor.action.smartSelect.expand', 'Shift+Alt+Right'),
        editorCommand('Shrink Selection', 'editor.action.smartSelect.shrink', 'Shift+Alt+Left'),
        separator,
        editorCommand('Copy Line Up', 'editor.action.copyLinesUpAction', 'Shift+Alt+Up'),
        editorCommand('Copy Line Down', 'editor.action.copyLinesDownAction', 'Shift+Alt+Down'),
        editorCommand('Move Line Up', 'editor.action.moveLinesUpAction', 'Alt+Up'),
        editorCommand('Move Line Down', 'editor.action.moveLinesDownAction', 'Alt+Down'),
        separator,
        editorCommand('Add Cursor Above', 'editor.action.insertCursorAbove', 'Ctrl+Alt+Up'),
        editorCommand('Add Cursor Below', 'editor.action.insertCursorBelow', 'Ctrl+Alt+Down'),
        editorCommand('Add Next Occurrence', 'editor.action.addSelectionToNextFindMatch', 'Ctrl+D'),
        editorCommand('Select All Occurrences', 'editor.action.selectHighlights'),
      ],
    },
    {
      label: '&View',
      submenu: [
        command('Command Palette…', 'palette.show', 'CmdOrCtrl+Shift+P'),
        separator,
        command('Explorer', 'view.explorer', 'CmdOrCtrl+Shift+E'),
        command('Search', 'view.search', 'CmdOrCtrl+Shift+F'),
        command('Source Control', 'view.scm', 'CmdOrCtrl+Shift+G'),
        command('Extensions', 'view.extensions', 'CmdOrCtrl+Shift+X'),
        command('Zoro Chat', 'zoro.toggle', 'CmdOrCtrl+L'),
        separator,
        command('Problems', 'view.problems', 'CmdOrCtrl+Shift+M'),
        command('Toggle Sidebar', 'view.toggleSidebar', 'CmdOrCtrl+B'),
        command('Color Theme…', 'settings.pickTheme'),
        command('Welcome Picture…', 'welcome.choosePicture'),
        separator,
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: '&Go',
      submenu: [
        editorCommand('Back', 'go.back', 'Alt+Left'),
        editorCommand('Forward', 'go.forward', 'Alt+Right'),
        separator,
        command('Go to File…', 'quickOpen.show', 'CmdOrCtrl+P'),
        command('Go to Symbol in File…', 'outline.goToSymbol'),
        editorCommand('Go to Line…', 'editor.action.gotoLine', 'Ctrl+G'),
      ],
    },
    { label: '&Run', submenu: [command('Run File', 'run.file', 'F5')] },
    {
      label: '&Terminal',
      submenu: [
        command('New Terminal', 'terminal.new', 'CmdOrCtrl+Shift+`'),
        command('Toggle Terminal', 'view.toggleTerminal', 'CmdOrCtrl+`'),
      ],
    },
    { role: 'help', label: '&Help', submenu: [about] },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

let rendererReady = false;
let quitting = false;

handle('app:about', async () => { await showAbout(); });

// The page draws its own menu bar (except on macOS), and opens the real menus below it.
handle('menu:labels', () => (isMac ? [] : Menu.getApplicationMenu().items.map((item) => item.label.replace('&', ''))));
handle('menu:popup', (index, x, y) => new Promise((resolve) => {
  const submenu = Menu.getApplicationMenu().items[index]?.submenu;
  if (submenu) submenu.popup({ window: win, x: Math.round(x), y: Math.round(y), callback: resolve });
  else resolve();
}));
handle('window:ready', () => { rendererReady = true; });
handle('window:closeReply', (shouldClose) => {
  if (!shouldClose) {
    quitting = false;
    return;
  }
  rendererReady = false;
  if (quitting) app.quit();
  else win.close();
});

function createWindow() {
  win = new BrowserWindow({
    title: APP_NAME,
    width: 1440,
    height: 900,
    minWidth: 860, // the menu bar and the buttons beside it need this
    minHeight: 400,
    show: false,
    // Packaged builds get their icon from electron-builder.
    icon: app.isPackaged ? undefined : personalOr(isWindows ? 'icon.ico' : 'icon.png', 'build/icon.png'),
    backgroundColor: themeInfo().background,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac ? {} : { titleBarOverlay: titleBarOverlay() }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // Let the renderer offer to save unsaved files before the window goes away.
  win.on('close', (event) => {
    if (!rendererReady) return;
    event.preventDefault();
    send('window:closeRequested');
  });
  win.webContents.on('render-process-gone', () => { rendererReady = false; });
  win.on('closed', () => {
    win = null;
    for (const id of [...terminals.keys()]) killTerminal(id);
  });
  win.loadURL(`${ORIGIN}/renderer/index.html`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    protocol.handle('zoro', serveAsset);
    loadSettings();
    buildMenu();
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
}
