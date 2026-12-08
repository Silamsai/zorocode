'use strict';

const { execFileSync } = require('node:child_process');

const view = (page, name) => page.locator(`[data-view-button="${name}"]`);
const git = (ctx, ...args) => execFileSync('git', args, {
  cwd: ctx.work, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: ctx.path.join(ctx.work, '..', 'gitconfig') },
}).trim();

async function openByName(ctx, name) {
  await ctx.page.keyboard.press(`${ctx.mod}+p`);
  await ctx.page.locator('#picker-input').fill(name);
  await ctx.page.keyboard.press('Enter');
  await ctx.tab(name).waitFor();
}

module.exports = {
  async 'the title bar has all menus, and every logo loads'(ctx) {
    const { assert, page } = ctx;
    if (process.platform !== 'darwin') {
      assert.deepEqual(await page.locator('#menubar button').allTextContents(), ['File', 'Edit', 'Selection', 'View', 'Go', 'Run', 'Terminal', 'Help']);
    }
    assert.equal(await page.locator('#window-title').textContent(), 'project');
    assert.equal(await page.locator('#status-folder').textContent(), 'project');
    const broken = await page.evaluate(async () => {
      const names = [...extensionIcons.values(), ...nameIcons.values(), 'file', 'zoro', ...[...folderIcons.values(), 'folder'].flatMap((f) => [f, `${f}-open`])];
      const loads = (name) => new Promise((resolve) => { const i = logo(name); i.onload = () => resolve(true); i.onerror = () => resolve(false); });
      const results = await Promise.all(names.map(loads));
      return names.filter((_, i) => !results[i]);
    });
    assert.deepEqual(broken, []);
  },

  async 'Go Back and Go Forward move between files'(ctx) {
    const { page } = ctx;
    const isActive = (name) => ctx.until(async () => (await page.title()).startsWith(name), name);
    await ctx.tab('types.ts').click();
    await ctx.tab('data.json').click();
    await page.locator('#titlebar [data-command="go.back"]').click();
    await isActive('types.ts');
    await page.locator('#titlebar [data-command="go.forward"]').click();
    await isActive('data.json');
    await page.locator('#titlebar [data-command="go.forward"]:disabled').waitFor();
    if (process.platform !== 'darwin') {
      await page.keyboard.press('Alt+ArrowLeft');
      await isActive('types.ts');
    }
  },

  async 'the Selection menu acts on the editor'(ctx) {
    await ctx.tab('types.ts').click();
    await ctx.clickMenu('Copy Line Down');
    await ctx.until(() => ctx.page.evaluate(() => editor.getModel().getLineCount() === 3), 'the copied line');
    await ctx.page.keyboard.press(`${ctx.mod}+z`);
    await ctx.until(async () => !(await ctx.page.locator('.tab.dirty').count()), 'the undo');
  },

  async 'the bell keeps messages'(ctx) {
    const { page } = ctx;
    await page.locator('#status-bell').click();
    await page.locator('#notifications p', { hasText: 'binary' }).waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#notifications').waitFor({ state: 'hidden' });
  },

  async 'the outline lists symbols and follows the cursor'(ctx) {
    const { assert, page, fs, path } = ctx;
    fs.writeFileSync(path.join(ctx.work, 'shapes.ts'), 'class Circle {\n  area() {\n    return 1; // TODO use the radius\n  }\n}\n\nfunction draw() {}\n');
    await openByName(ctx, 'shapes.ts');
    const row = (name) => page.locator('#outline .row', { hasText: name });
    await row('draw').waitFor();
    assert.deepEqual(await page.locator('#outline .label').allTextContents(), ['Circle', 'area', 'draw']);
    await row('draw').click();
    await page.locator('#status-position', { hasText: 'Ln 7,' }).waitFor();
    await page.locator('#breadcrumbs', { hasText: 'draw' }).waitFor();
    await page.locator('#editor .todo-mark').first().waitFor();

    await ctx.tab('notes.md').click();
    await row('Title').waitFor();
    await ctx.tab('script.py').click();
    await page.locator('#outline .row:has-text("f")').first().waitFor();
  },

  async 'the timeline compares saved versions'(ctx) {
    const { page } = ctx;
    await ctx.tab('shapes.ts').click();
    await page.keyboard.press(`${ctx.mod}+End`);
    await page.keyboard.type('// later');
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(async () => (await page.locator('#timeline .row').count()) === 2, 'the original and the new version');
    await page.locator('#timeline .row').last().click();
    await page.locator('#diff .view-line', { hasText: 'later' }).first().waitFor();
    await ctx.shot('6-timeline');
    await page.keyboard.press(`${ctx.mod}+w`);
    await page.locator('#diff').waitFor({ state: 'hidden' });
  },

  async 'finds text in files'(ctx) {
    const { assert, page } = ctx;
    await view(page, 'search').click();
    await page.locator('#search-input').fill('AREA(');
    await page.locator('#search-summary', { hasText: '1 result in 1 file' }).waitFor();
    await page.locator('[data-option="matchCase"]').click();
    await page.locator('#search-summary', { hasText: 'No results' }).waitFor();
    await page.locator('[data-option="matchCase"]').click();
    await page.locator('[data-option="isRegex"]').click();
    await page.locator('#search-input').fill('(a+)+$('); // invalid
    await page.locator('#search-summary', { hasText: 'Invalid regular expression' }).waitFor();
    await page.locator('#search-input').fill('class \\w+le');
    await page.locator('#search-results mark', { hasText: 'class Circle' }).click();
    await ctx.until(async () => (await page.title()).includes('shapes.ts'), 'the file');
    assert.equal(await page.locator('#status-position').textContent(), 'Ln 1, Col 13');
    await ctx.shot('6-search');
    await page.locator('[data-option="isRegex"]').click();
  },

  async 'initializes a repository, stages and commits'(ctx) {
    const { assert, page } = ctx;
    await view(page, 'scm').click();
    await page.locator('#scm-notice button').click();
    const change = (name) => page.locator('#scm-lists .row[data-git]', { hasText: name });
    await change('shapes.ts').hover();
    await change('shapes.ts').locator('[title="Stage"]').click();
    await page.locator('#scm-lists .heading', { hasText: 'Staged Changes' }).waitFor();
    await page.locator('#commit-message').fill('Add "shapes" & more\n\nBody');
    await page.locator('#commit-message').press(`${ctx.mod}+Enter`);
    await page.locator('#scm-lists .row', { hasText: 'Add "shapes" & more' }).waitFor();
    assert.equal(git(ctx, 'log', '--format=%s'), 'Add "shapes" & more');
    assert.equal(git(ctx, 'show', '--format=', '--name-only'), 'shapes.ts');
    assert.equal(await page.locator('#commit-message').inputValue(), '');

    await ctx.stubMessageBox(0); // Stage All and Commit
    await page.locator('#commit-message').fill('Everything else');
    await page.locator('#commit-message').press(`${ctx.mod}+Enter`);
    await page.locator('#scm-lists', { hasText: 'No changes.' }).waitFor();
    assert.equal(git(ctx, 'status', '--porcelain'), '');
  },

  async 'shows, marks and discards changes'(ctx) {
    const { assert, page, fs, path } = ctx;
    const file = path.join(ctx.work, 'src', 'deep', 'nested.js');
    const before = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, 'changed outside\n');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const row = page.locator('#scm-lists .row[data-git="M"]', { hasText: 'nested.js' });
    await row.click();
    await page.locator('#diff .view-line', { hasText: 'changed outside' }).first().waitFor();
    await ctx.shot('6-git');
    await view(page, 'explorer').click();
    await page.locator('#tree .row[data-git="M"]', { hasText: 'nested.js' }).waitFor();
    await page.locator('#tree .row[data-git="•"]', { hasText: 'src' }).waitFor();
    assert.equal(await page.locator('#tree .row', { hasText: '.git' }).count(), 0);

    await view(page, 'scm').click();
    await ctx.stubMessageBox(1); // Cancel
    await row.hover();
    await row.locator('[title="Discard Changes"]').click();
    await ctx.until(ctx.lastMessageBox, 'the question');
    assert.equal(fs.readFileSync(file, 'utf8'), 'changed outside\n');
    await ctx.stubMessageBox(0);
    await row.hover();
    await row.locator('[title="Discard Changes"]').click();
    await ctx.until(() => fs.readFileSync(file, 'utf8').trim() === before.trim(), 'the old content');
    await ctx.tab('nested.js (Working Tree)').locator('.close').click();
  },

  async 'creates and switches branches'(ctx) {
    const { page } = ctx;
    await page.locator('#status-branch').click();
    await page.locator('#picker-input').fill('feature/x');
    await page.keyboard.press('Enter');
    await page.locator('#status-branch', { hasText: 'feature/x' }).waitFor();
    await page.locator('#status-branch').click();
    await page.locator('#picker-input').fill('main');
    await page.keyboard.press('Enter');
    await page.locator('#status-branch', { hasText: 'main' }).waitFor();
  },

  async 'the footer publishes a branch and synchronizes it'(ctx) {
    const { assert, page, path } = ctx;
    const remote = path.join(ctx.work, '..', 'remote.git');
    execFileSync('git', ['init', '--bare', '-q', remote]);
    git(ctx, 'remote', 'add', 'origin', remote);
    await ctx.stubMessageBox(0);
    await page.locator('#status-sync[title="Publish Branch"]').click();
    await page.locator('#status-sync[title^="Synchronize with origin/main"]').waitFor();
    assert.equal(git(ctx, 'rev-parse', 'origin/main'), git(ctx, 'rev-parse', 'HEAD'));

    git(ctx, 'commit', '-q', '--allow-empty', '-m', 'Ahead');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('#status-sync[title*="1 to push"]').click();
    await page.locator('#status-sync[title*="0 to push"]:enabled').waitFor();
    assert.equal(git(ctx, 'ls-remote', 'origin', 'main').split('\t')[0], git(ctx, 'rev-parse', 'HEAD'));
  },

  async 'git calls cannot leave the repository or pass options'({ assert, page }) {
    const attempt = (name, ...args) => page.evaluate(([n, a]) => window.zoro.git[n](...a).then(() => 'ok', String), [name, args]);
    assert.match(await attempt('discard', '../evil', true), /Access denied/);
    assert.match(await attempt('diff', { path: '.git/config', status: 'M' }, false), /Access denied/);
    assert.match(await attempt('switchBranch', '--orphan', false), /Invalid branch name/);
    assert.match(await attempt('commitDiff', '--output=x', { path: 'a' }), /Invalid commit/);
  },

  async 'the Settings tab changes, filters and resets settings'(ctx) {
    const { page, fs, path } = ctx;
    const saved = () => JSON.parse(fs.readFileSync(path.join(ctx.profile, 'settings.json'), 'utf8'));
    await page.locator('#activitybar [data-command="settings.open"]').click();
    await page.locator('#settings-search').fill('tab size');
    await ctx.until(async () => (await page.locator('.setting:visible').count()) === 1, 'one match');
    await page.locator('[data-key="tabSize"] input').fill('2');
    await page.keyboard.press('Enter');
    await ctx.until(() => saved().tabSize === 2, 'the saved value');
    await page.locator('[data-key="tabSize"] input').fill('99');
    await page.keyboard.press('Enter');
    await ctx.until(() => saved().tabSize === 8, 'the limited value');
    await page.locator('[data-key="tabSize"] [title="Reset to Default"]').click();
    await ctx.until(() => !('tabSize' in saved()), 'the default');
    await page.locator('#settings-search').fill('');
    await ctx.shot('6-settings');
  },

  async 'extensions can be switched off and on'(ctx) {
    const { page } = ctx;
    await view(page, 'extensions').click();
    await ctx.shot('6-extensions');
    const button = page.locator('[data-extension="git"] button');
    await button.click();
    await page.locator('#status-branch').waitFor({ state: 'hidden' });
    await button.click();
    await page.locator('#status-branch').waitFor();

    const trim = page.locator('[data-extension="trimWhitespace"] button');
    await trim.click();
    await ctx.tab('script.py').click();
    await page.keyboard.press(`${ctx.mod}+End`);
    await page.keyboard.type('x = 1   ');
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(() => /x = 1$/.test(ctx.fs.readFileSync(ctx.path.join(ctx.work, 'script.py'), 'utf8')), 'the trimmed file');
    await trim.click();
  },

  async 'the Problems panel lists syntax errors'(ctx) {
    const { page, fs, path } = ctx;
    fs.writeFileSync(path.join(ctx.work, 'broken.js'), 'let = ;\n');
    await openByName(ctx, 'broken.js');
    await page.locator('#status-problems').click();
    await page.locator('#problems .severity-error').first().waitFor();
    await ctx.shot('6-problems');
    await page.locator('#panel [data-command="view.togglePanel"]').click();
    await ctx.tab('broken.js').locator('.close').click();
    await ctx.until(async () => !(await page.locator('#problems .severity-error').count()), 'the list to clear');
    await view(page, 'explorer').click();
  },

  async 'clicking the icon of the open view hides the sidebar'({ page }) {
    await view(page, 'explorer').click();
    await page.locator('#sidebar').waitFor({ state: 'hidden' });
    await view(page, 'explorer').click();
    await page.locator('#tree').waitFor();
  },
};
