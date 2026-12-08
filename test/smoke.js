'use strict';
// End-to-end smoke test: drives the real app against a temporary folder and a
// temporary profile. Run with `npm test`. Optional environment variables:
//   ZORO_EXE    test a packaged build instead of the source tree
//   ZORO_SHOTS  folder to write screenshots to

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'zoro-test-')));
const work = path.join(tmp, 'project');
const profile = path.join(tmp, 'profile');

const samples = {
  'app.js': 'const answer = 42;\n',
  'types.ts': 'const n: number = 1;\n',
  'page.html': '<p class="x">hi</p>\n',
  'style.css': 'p { color: red; }\n',
  'data.json': '{ "a": 1 }\n',
  'script.py': 'def f():\n    return 1\n',
  'notes.md': '# Title\n\nSome *text*\n',
};
fs.mkdirSync(path.join(work, 'src', 'deep'), { recursive: true });
for (const [name, text] of Object.entries(samples)) fs.writeFileSync(path.join(work, name), text);
fs.writeFileSync(path.join(work, 'src', 'deep', 'nested.js'), 'let nested;\n');
fs.writeFileSync(path.join(work, 'image.bin'), Buffer.from([1, 0, 2, 0]));

async function until(check, what) {
  const end = Date.now() + 15000;
  for (;;) {
    const value = await Promise.resolve().then(check).catch(() => false);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const ctx = {
  assert, fs, path, work, profile, until,
  mod: process.platform === 'darwin' ? 'Meta' : 'Control',
  problems: [],

  async launch() {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE; // set in some editors' terminals; would break Electron
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    Object.assign(env, {
      ANTHROPIC_BASE_URL: ctx.claude.url, // tests never reach the real service
      GIT_CONFIG_GLOBAL: path.join(tmp, 'gitconfig'),
      GIT_CEILING_DIRECTORIES: tmp,
    });
    const exe = process.env.ZORO_EXE;
    ctx.app = await _electron.launch({
      executablePath: exe || require('electron'),
      args: [...(exe ? [] : [path.join(__dirname, '..')]), `--user-data-dir=${profile}`],
      env,
    });
    ctx.page = await ctx.app.firstWindow();
    ctx.page.setDefaultTimeout(15000);
    ctx.page.on('pageerror', (e) => ctx.problems.push(String(e.stack || e)));
    ctx.page.on('console', (m) => { if (m.type() === 'error') ctx.problems.push(m.text()); });
    await ctx.page.waitForSelector('body[data-ready]', { timeout: 30000 });
  },

  // Native dialogs cannot be driven by a test, so answer them in the main process.
  stubOpenDialog: (filePaths) => ctx.app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files });
  }, filePaths),
  stubMessageBox: (response) => ctx.app.evaluate(({ dialog }, r) => {
    global.lastMessageBox = null;
    dialog.showMessageBox = async (_win, options) => { global.lastMessageBox = options; return { response: r }; };
  }, response),
  lastMessageBox: () => ctx.app.evaluate(() => global.lastMessageBox),

  clickMenu: (label) => ctx.app.evaluate(({ Menu }, text) => {
    Menu.getApplicationMenu().items.flatMap((i) => i.submenu.items).find((i) => i.label === text).click();
  }, label),
  tab: (name) => ctx.page.locator('#tabs .tab', { hasText: name }),
  async shot(name) {
    if (process.env.ZORO_SHOTS) await ctx.page.screenshot({ path: path.join(process.env.ZORO_SHOTS, `${name}.png`) });
  },
};

(async () => {
  let failed = false;
  try {
    fs.writeFileSync(path.join(tmp, 'gitconfig'), '[user]\n\tname = Tester\n\temail = tester@example.com\n[init]\n\tdefaultBranch = main\n');
    ctx.claude = await require('./fake-claude')();
    await ctx.launch();
    for (const suite of ['editor', 'explorer', 'terminal', 'run', 'features', 'chat', 'workbench']) {
      const file = path.join(__dirname, `${suite}.js`);
      if (!fs.existsSync(file)) continue;
      for (const [title, run] of Object.entries(require(file))) {
        try {
          await run(ctx);
        } catch (error) {
          console.error(`FAIL ${suite}: ${title}`);
          throw error;
        }
        console.log(`ok   ${suite}: ${title}`);
      }
    }
    assert.deepEqual(ctx.problems, [], 'the renderer logged errors');
    console.log('ok   no renderer errors');
  } catch (error) {
    failed = true;
    console.error(error, '\nrenderer errors:', ctx.problems);
    await ctx.shot('failure').catch(() => {});
  }
  await ctx.app?.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await new Promise((r) => setTimeout(r, 500));
  try {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.warn(`Could not remove ${tmp}: ${error.message}`);
  }
  process.exit(failed ? 1 : 0);
})();
