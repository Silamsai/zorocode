'use strict';

const { execFileSync } = require('node:child_process');

const output = async (page) => (await page.locator('.terminal-host:not([hidden]) .xterm-rows').innerText()).replace(/\s/g, '');
const shows = (ctx, text) => ctx.until(async () => (await output(ctx.page)).includes(text), `"${text}" in the terminal`);

/** Open a new file through quick open. */
async function open(ctx, name, text) {
  ctx.fs.writeFileSync(ctx.path.join(ctx.work, name), text);
  await ctx.page.keyboard.press(`${ctx.mod}+p`);
  await ctx.page.locator('#picker-input').fill(name.replace(/\s/g, ''));
  await ctx.page.keyboard.press('Enter');
  await ctx.tab(name).waitFor();
}

function hasPython() {
  return [['py', '-V'], ['python3', '-V'], ['python', '-V']].some(([exe, arg]) => {
    try {
      return /^Python 3/.test(execFileSync(exe, [arg], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    } catch {
      return false;
    }
  });
}

module.exports = {
  async 'the button saves and runs a file, even with an awkward name'(ctx) {
    const { page } = ctx;
    const name = "it's a $test & more.js";
    await open(ctx, name, '');
    await page.keyboard.type("console.log('sum' + (40 + 2))");
    await page.locator('#run-button').click();
    await shows(ctx, 'sum42');
    ctx.assert.equal(await page.locator('.tab.dirty').count(), 0);
    await ctx.shot('5-run');
  },

  async 'F5 stops the previous run, and Ctrl+C returns to a prompt'(ctx) {
    const { page } = ctx;
    await open(ctx, 'loop.ts', "const n: number = 7; console.log('tick' + n); setInterval(() => {}, 1000);\n");
    await page.keyboard.press('F5');
    await shows(ctx, 'tick7');
    await page.keyboard.press('F5'); // from inside the terminal
    await shows(ctx, 'tick7');
    ctx.assert.equal(await page.locator('#terminal-tabs .tab').count(), 1);
    await page.keyboard.press('Control+c');
    await new Promise((r) => setTimeout(r, 1000));
    await page.keyboard.type('node -p 6*111');
    await page.keyboard.press('Enter');
    await shows(ctx, '666');
  },

  async 'runs Python'(ctx) {
    if (!hasPython()) {
      console.log('skip run: Python is not installed');
      return;
    }
    await open(ctx, 'hello.py', "print('py' + str(20 + 3))\n");
    await ctx.page.keyboard.press('F5');
    await shows(ctx, 'py23');
  },

  async 'opens web pages in the browser and hides the button for other files'(ctx) {
    const { page } = ctx;
    await ctx.app.evaluate(({ shell }) => { shell.openPath = async (p) => { global.openedPage = p; return ''; }; });
    await ctx.tab('page.html').click();
    await page.keyboard.press('F5');
    await ctx.until(() => ctx.app.evaluate(() => /page\.html$/.test(global.openedPage)), 'the page to open');
    await ctx.tab('style.css').click();
    await page.locator('#run-button').waitFor({ state: 'hidden' });
    while (await page.locator('#terminal-tabs .tab').count()) await page.locator('#terminal-tabs .tab.active .close').click();
  },
};
