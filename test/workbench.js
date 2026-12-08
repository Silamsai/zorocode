'use strict';

async function palette(ctx, text) {
  await ctx.page.keyboard.press(`${ctx.mod}+Shift+P`);
  await ctx.page.locator('#picker-input').fill(text);
  await ctx.page.keyboard.press('Enter');
}

const theme = (page) => page.evaluate(() => document.body.dataset.theme);
const savedSettings = (ctx) => JSON.parse(ctx.fs.readFileSync(ctx.path.join(ctx.profile, 'settings.json'), 'utf8'));

module.exports = {
  async 'Ctrl+P opens a file by name'(ctx) {
    const { page } = ctx;
    await ctx.tab('nested.js').locator('.close').click({ force: true });
    await ctx.until(async () => (await ctx.tab('nested.js').count()) === 0, 'the tab to close');
    await page.keyboard.press(`${ctx.mod}+p`);
    await page.locator('#picker-input').fill('nstd');
    await ctx.shot('4-quick-open');
    await page.keyboard.press('Enter');
    await ctx.tab('nested.js').waitFor();
  },

  async 'Ctrl+B toggles the sidebar'({ page, mod }) {
    await page.keyboard.press(`${mod}+b`);
    await page.locator('#sidebar').waitFor({ state: 'hidden' });
    await page.keyboard.press(`${mod}+b`);
    await page.locator('#sidebar').waitFor();
  },

  async 'Escape closes the palette and returns to the editor'(ctx) {
    const { page } = ctx;
    await ctx.tab('nested.js').click();
    await page.keyboard.press(`${ctx.mod}+Shift+P`);
    await ctx.shot('4-palette');
    await page.keyboard.press('Escape');
    await page.locator('#picker').waitFor({ state: 'hidden' });
    ctx.assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest('#editor'))));
  },

  async 'switches theme and font size and saves them'(ctx) {
    const { assert, page } = ctx;
    await page.keyboard.press(`${ctx.mod}+Backquote`); // the terminal must follow the theme too
    await page.locator('#terminal-tabs .tab').waitFor();
    await palette(ctx, 'theme light');
    await ctx.until(async () => (await theme(page)) === 'light', 'the light theme');
    await page.keyboard.press(`${ctx.mod}+Equal`);
    await ctx.until(() => savedSettings(ctx).fontSize === 15, 'the font size to be saved');
    assert.deepEqual(savedSettings(ctx), { fontSize: 15, theme: 'light' });
    await ctx.shot('4-light');
  },

  async 'the About dialog names the app'(ctx) {
    await ctx.stubMessageBox(0);
    await palette(ctx, 'about');
    const box = await ctx.until(ctx.lastMessageBox, 'the About dialog');
    ctx.assert.equal(box.title, 'About Zoro Code');
    ctx.assert.equal(box.message, 'Zoro Code');
  },

  async 'closes cleanly and restores settings after a restart'(ctx) {
    const closed = ctx.app.waitForEvent('close');
    await ctx.app.evaluate(({ BrowserWindow }) => { setTimeout(() => BrowserWindow.getAllWindows()[0].close(), 0); });
    if (process.platform === 'darwin') await ctx.app.evaluate(({ app }) => { app.quit(); }).catch(() => {});
    await closed;
    await ctx.launch();
    ctx.assert.equal(await theme(ctx.page), 'light');
    await ctx.shot('4-welcome');
  },

  async 'the welcome picture can be replaced and restored'(ctx) {
    const { page } = ctx;
    const shows = (part) => ctx.until(() => page.evaluate((text) => {
      const art = document.getElementById('welcome-art');
      return art.src.includes(text) && art.complete && art.naturalWidth > 0;
    }, part), part);
    const hasCutout = await page.evaluate(() => window.zoro.picture.hasCutout());
    const original = hasCutout ? 'welcome-cutout' : 'voyage.svg';
    await shows(original);
    await ctx.stubOpenDialog([ctx.path.join(__dirname, '..', 'build', 'icon.png')]);
    await page.locator('#welcome-picture').click();
    await shows('welcome-picture');
    await palette(ctx, 'restore original picture');
    await shows(original);
    ctx.assert.equal(ctx.fs.existsSync(ctx.path.join(ctx.profile, 'welcome-picture')), false);
    await page.evaluate(() => window.zoro.updateSettings({ animations: false }));
    await shows(hasCutout ? original : 'voyage.svg#still');
    await page.evaluate(() => window.zoro.updateSettings({ animations: true }));
  },

  async 'applies settings edited by hand'(ctx) {
    const { page } = ctx;
    await palette(ctx, 'settings.json');
    await ctx.tab('settings.json').waitFor();
    await page.keyboard.press(`${ctx.mod}+a`);
    await page.keyboard.press('Delete');
    await page.evaluate(() => window.monaco.editor.getEditors()[0].trigger('test', 'type', { text: '{"theme":"dark","fontSize":999}' }));
    await page.keyboard.press(`${ctx.mod}+s`);
    await ctx.until(async () => (await theme(page)) === 'dark', 'the dark theme');
    ctx.assert.equal((await page.evaluate(() => window.zoro.getSettings())).fontSize, 40);
  },
};
