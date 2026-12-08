'use strict';

const isWindows = process.platform === 'win32';
const visibleText = (page) => page.locator('.terminal-host:not([hidden]) .xterm-rows').innerText();

/** Run a command and wait for `expected`, which must not appear in the command itself. */
async function run(ctx, command, expected) {
  await ctx.page.keyboard.type(command);
  await ctx.page.keyboard.press('Enter');
  await ctx.until(async () => (await visibleText(ctx.page)).replace(/\s/g, '').includes(expected), `"${expected}" in the terminal`);
}

module.exports = {
  async 'Ctrl+` opens a real shell in the opened folder'(ctx) {
    const { page } = ctx;
    await page.keyboard.press(`${ctx.mod}+Backquote`);
    await page.locator('#terminal-tabs .tab').waitFor();
    await ctx.until(async () => (await visibleText(page)).trim().length > 0, 'a prompt');
    ctx.assert.equal(await page.locator('#terminal-tabs .label').textContent(), '1: zoro');
    if (isWindows) {
      await ctx.until(async () => /Zoro\sCode\sTerminal/.test(await visibleText(page)), 'the Zoro Code banner');
      ctx.assert.doesNotMatch(await visibleText(page), /Microsoft/);
    }
    // Creating a file relative to the working directory proves where the shell runs.
    await run(ctx, isWindows ? 'Set-Content cwd.txt x; echo ("do"+"ne1")' : 'echo x > cwd.txt; echo do""ne1', 'done1');
    ctx.assert.ok(ctx.fs.existsSync(ctx.path.join(ctx.work, 'cwd.txt')));
    await ctx.shot('3-terminal');
  },

  async 'runs several terminals independently'(ctx) {
    const { assert, page } = ctx;
    await page.locator('[data-command="terminal.new"]').click();
    await ctx.until(async () => (await page.locator('#terminal-tabs .tab').count()) === 2, 'a second terminal');
    await ctx.until(async () => (await visibleText(page)).trim().length > 0, 'a prompt');
    await run(ctx, isWindows ? 'echo ("do"+"ne2")' : 'echo do""ne2', 'done2');
    assert.ok(!(await visibleText(page)).includes('done1'));
    await page.locator('#terminal-tabs .tab').first().click();
    await ctx.until(async () => (await visibleText(page)).includes('done1'), 'the first terminal');
  },

  async 'toggling keeps sessions, exit closes them'(ctx) {
    const { page } = ctx;
    await page.keyboard.press(`${ctx.mod}+Backquote`);
    await page.locator('#panel').waitFor({ state: 'hidden' });
    await page.keyboard.press(`${ctx.mod}+Backquote`);
    await ctx.until(async () => (await visibleText(page)).includes('done1'), 'the old session');
    await page.keyboard.type('exit');
    await page.keyboard.press('Enter');
    await ctx.until(async () => (await page.locator('#terminal-tabs .tab').count()) === 1, 'the tab to close');
    await page.locator('#terminal-tabs .close').click();
    await page.locator('#panel').waitFor({ state: 'hidden' });
  },
};
