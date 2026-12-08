'use strict';

const languages = {
  'app.js': 'javascript', 'types.ts': 'typescript', 'page.html': 'html', 'style.css': 'css',
  'data.json': 'json', 'script.py': 'python', 'notes.md': 'markdown',
};

module.exports = {
  async 'window is named Zoro Code and the renderer has no Node access'({ assert, app, page }) {
    assert.equal(await page.title(), 'Zoro Code');
    assert.equal(await app.evaluate(({ app: a }) => a.getName()), 'Zoro Code');
    assert.equal(await page.evaluate(() => typeof window.process), 'undefined');
  },

  async 'opens files with the right language and highlighting'(ctx) {
    const { assert, page } = ctx;
    await ctx.stubOpenDialog(Object.keys(languages).map((f) => ctx.path.join(ctx.work, f)));
    await ctx.clickMenu('Open File…');
    await ctx.until(async () => (await page.locator('#tabs .tab').count()) === 7, '7 tabs');
    for (const [name, language] of Object.entries(languages)) {
      await ctx.tab(name).click();
      assert.equal(await page.locator('#status-language').textContent(), language);
      await ctx.until(() => page.evaluate(() => {
        const spans = document.querySelectorAll('#editor .view-line span span');
        return new Set([...spans].map((s) => s.className)).size > 1;
      }), `${name} to be highlighted`);
    }
    await ctx.shot('1-editor');
  },

  async 'language workers run'({ page, until }) {
    await until(() => page.evaluate(async () => {
      const { monaco } = window;
      const ts = monaco.typescript || monaco.languages.typescript;
      const { uri } = monaco.editor.getModels().find((m) => m.getLanguageId() === 'typescript');
      const client = await (await ts.getTypeScriptWorker())(uri);
      return (await client.getSyntacticDiagnostics(uri.toString())).length === 0;
    }), 'the TypeScript worker');
  },

  async 'cannot read files the user did not open'({ assert, page, path, work }) {
    const error = await page.evaluate((f) => window.zoro.readFile(f).then(() => '', String), path.join(work, 'image.bin'));
    assert.match(error, /Access denied/);
  },
};
