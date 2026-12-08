'use strict';

const row = (page, name) => page.locator('#tree .row', { has: page.locator(`.label:text-is("${name}")`) });

async function menu(page, name, action) {
  await row(page, name).click({ button: 'right' });
  await page.locator('#context-menu button', { hasText: action }).click();
}

module.exports = {
  async 'opens a folder and expands directories'(ctx) {
    const { page } = ctx;
    await ctx.stubOpenDialog([ctx.work]);
    await page.locator('#no-folder button').click();
    await row(page, 'src').click();
    await row(page, 'deep').click();
    await row(page, 'nested.js').click();
    await ctx.tab('nested.js').waitFor();
  },

  async 'edits, marks as unsaved and saves with Ctrl+S'(ctx) {
    const { assert, page, fs } = ctx;
    const file = ctx.path.join(ctx.work, 'src', 'deep', 'nested.js');
    const dirty = () => page.locator('.tab.dirty').count();
    assert.equal(await dirty(), 0);
    await page.keyboard.press(`${ctx.mod}+Home`);
    await page.keyboard.type('// edited ');
    assert.equal(await dirty(), 1);
    assert.equal(await page.title(), '● nested.js - Zoro Code');
    await ctx.shot('2-explorer');
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(async () => (await dirty()) === 0, 'the unsaved dot to clear');
    assert.equal(fs.readFileSync(file, 'utf8'), '// edited let nested;\n');
  },

  async 'keeps CRLF line endings and the byte order mark'(ctx) {
    const { page, fs } = ctx;
    const file = ctx.path.join(ctx.work, 'crlf.js');
    fs.writeFileSync(file, '﻿a;\r\nb;\r\n');
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); // how Linux notices outside changes
    await row(page, 'crlf.js').click();
    await ctx.tab('crlf.js').waitFor();
    await page.keyboard.press(`${ctx.mod}+End`);
    await page.keyboard.type('c;');
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(() => fs.readFileSync(file, 'utf8') === '﻿a;\r\nb;\r\nc;', 'the save');
  },

  async 'reloads clean files changed on disk but asks before overwriting'(ctx) {
    const { assert, page, fs } = ctx;
    const file = ctx.path.join(ctx.work, 'app.js');
    await row(page, 'app.js').click();
    await ctx.until(async () => (await page.title()).startsWith('app.js'), 'app.js to be active');
    fs.writeFileSync(file, 'external one\n');
    if (process.platform === 'linux') await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.locator('#editor .view-line', { hasText: 'external' }).waitFor();
    assert.equal(await page.locator('.tab.dirty').count(), 0);

    await page.keyboard.type('mine');
    fs.writeFileSync(file, 'external two\n');
    await ctx.stubMessageBox(1); // Cancel
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(ctx.lastMessageBox, 'the conflict question');
    assert.equal(fs.readFileSync(file, 'utf8'), 'external two\n');
    await ctx.stubMessageBox(0); // Overwrite
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(() => fs.readFileSync(file, 'utf8').includes('mine'), 'the overwrite');
  },

  async 'creates files and folders'(ctx) {
    const { page, fs } = ctx;
    await menu(page, 'src', 'New Folder');
    await page.locator('.name-input').fill('lib');
    await page.keyboard.press('Enter');
    await row(page, 'lib').waitFor();
    await menu(page, 'lib', 'New File');
    await page.locator('.name-input').fill('util.js');
    await page.keyboard.press('Enter');
    await ctx.tab('util.js').waitFor();
    ctx.assert.ok(fs.statSync(ctx.path.join(ctx.work, 'src', 'lib', 'util.js')).isFile());
  },

  async 'rejects clashing names and paths outside the folder'(ctx) {
    const { assert, page, path, work } = ctx;
    const attempt = (fn, ...args) => page.evaluate(([f, a]) => window.zoro[f](...a).then(() => 'ok', String), [fn, args]);
    assert.match(await attempt('create', work, 'app.js', false), /already exists/);
    assert.match(await attempt('create', work, '../evil.js', false), /not a valid name/);
    assert.match(await attempt('create', path.dirname(work), 'evil.js', false), /Access denied/);
    assert.match(await attempt('rename', path.join(work, 'app.js'), 'types.ts'), /already exists/);
    assert.match(await attempt('trash', work), /Access denied/);
  },

  async 'renames, keeping unsaved edits and updating the language'(ctx) {
    const { assert, page, fs } = ctx;
    await ctx.tab('util.js').click();
    await page.keyboard.type('x = 1');
    await menu(page, 'util.js', 'Rename');
    await page.locator('.name-input').fill('Util.py');
    await page.keyboard.press('Enter');
    await ctx.tab('Util.py').waitFor();
    assert.equal(await page.locator('#status-language').textContent(), 'python');
    assert.equal(await page.locator('.tab.dirty').count(), 1);
    await menu(page, 'lib', 'Rename'); // renaming a parent folder moves the open tab too
    await page.locator('.name-input').fill('Lib');
    await page.keyboard.press('Enter');
    await row(page, 'Lib').waitFor();
    await ctx.tab('Util.py').click();
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(() => fs.readFileSync(ctx.path.join(ctx.work, 'src', 'Lib', 'Util.py'), 'utf8') === 'x = 1', 'the save');
  },

  async 'deletes only after confirmation'(ctx) {
    const { page, fs } = ctx;
    const file = ctx.path.join(ctx.work, 'src', 'Lib', 'Util.py');
    await ctx.stubMessageBox(1);
    await menu(page, 'Util.py', 'Delete');
    await ctx.until(ctx.lastMessageBox, 'the confirmation');
    ctx.assert.ok(fs.existsSync(file));
    await ctx.stubMessageBox(0);
    await menu(page, 'Util.py', 'Delete');
    await ctx.until(() => !fs.existsSync(file), 'the file to go');
    await ctx.until(async () => (await ctx.tab('Util.py').count()) === 0, 'its tab to close');
  },

  async 'refuses binary files'(ctx) {
    await row(ctx.page, 'image.bin').click();
    await ctx.page.locator('.toast', { hasText: 'binary' }).waitFor();
  },

  async 'asks before closing a tab or the window with unsaved changes'(ctx) {
    const { assert, page } = ctx;
    await ctx.tab('app.js').click();
    await page.keyboard.type('unsaved');
    await ctx.stubMessageBox(2); // Cancel
    await page.keyboard.press(`${ctx.mod}+w`);
    await ctx.until(ctx.lastMessageBox, 'the question');
    assert.equal(await ctx.tab('app.js').count(), 1);

    await ctx.stubMessageBox(2);
    await ctx.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await ctx.until(ctx.lastMessageBox, 'the question');
    assert.equal(await page.title(), '● app.js - Zoro Code');

    await ctx.stubMessageBox(1); // Don't Save
    await page.keyboard.press(`${ctx.mod}+w`);
    await ctx.until(async () => (await ctx.tab('app.js').count()) === 0, 'the tab to close');
  },
};
