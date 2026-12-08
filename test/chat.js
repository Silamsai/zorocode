'use strict';

const answers = (page) => page.locator('.chat-answer');

async function ask(page, text) {
  await page.locator('#chat-input').fill(text);
  await page.keyboard.press('Enter');
}

module.exports = {
  async 'Zoro asks for a key, stores it encrypted and then answers'(ctx) {
    const { assert, page, fs, path, claude } = ctx;
    await ctx.tab('shapes.ts').click();
    await page.keyboard.press(`${ctx.mod}+Home`);
    await page.keyboard.press('Shift+End');
    claude.reply = ['Use **this**:\n\n```js\nconst zo', 'ro = 1;\n```\n\n- one\n- two\n\n<img src=x onerror="document.title=\'bad\'">'];
    await ask(page, 'What is this?');
    await page.locator('.key-card input').fill('test-key');
    await page.locator('.key-card .primary').click();
    await answers(page).locator('li').nth(1).waitFor();
    assert.equal(await answers(page).locator('strong').textContent(), 'this');
    assert.equal(await answers(page).locator('img').count(), 0); // HTML in an answer stays text
    assert.equal(await page.locator('.key-card').count(), 0);
    const stored = fs.readFileSync(path.join(ctx.profile, 'zoro-key.bin'));
    assert.ok(!stored.includes('test-key'));
    await page.locator('#timeline-file', { hasText: 'shapes.ts' }).waitFor();
    await page.locator('#timeline .row .codicon-git-commit').waitFor();
    await ctx.shot('7-chat');

    const { body } = claude.requests.at(-1);
    assert.equal(body.model, 'claude-opus-5-5');
    assert.equal(body.messages[0].content[0].text, '<selection file="shapes.ts" language="typescript" lines="1-1">\nclass Circle {\n</selection>');
    assert.equal(body.messages[0].content[1].text, 'What is this?');
  },

  async 'the conversation continues, and an unchanged file is sent once'(ctx) {
    const { assert, page, claude } = ctx;
    await ctx.tab('shapes.ts').click();
    await page.keyboard.press(`${ctx.mod}+Home`); // nothing selected: the whole file is sent
    for (const reply of ['Second', 'Third']) {
      claude.reply = [reply];
      await ask(page, 'And then?');
      await ctx.until(async () => (await answers(page).last().textContent()) === reply, `the answer "${reply}"`);
      await page.locator('#chat-send[aria-label="Send"]').waitFor();
    }
    const { messages } = claude.requests.at(-1).body;
    assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user']);
    assert.match(messages[2].content[0].text, /<file path="shapes\.ts"[\s\S]*function draw/);
    assert.ok(!messages[4].content[0].text.includes('function draw'));
  },

  async 'the file can be left out'(ctx) {
    const { assert, page, claude } = ctx;
    await page.locator('#chat-context-toggle').click();
    await ask(page, 'Without file');
    await ctx.until(() => claude.requests.at(-1).body.messages.length === 7, 'the request');
    assert.equal(claude.requests.at(-1).body.messages[6].content.length, 1);
    await page.locator('#chat-send[aria-label="Send"]').waitFor();
  },

  async 'code can be inserted at the cursor'(ctx) {
    const { page } = ctx;
    await ctx.tab('notes.md').click();
    await page.keyboard.press(`${ctx.mod}+End`);
    await page.locator('.code-block button[title="Insert at Cursor"]').first().click();
    await page.locator('#editor .view-line', { hasText: 'const zoro = 1;' }).waitFor();
    await page.keyboard.press(`${ctx.mod}+z`);
    await ctx.until(async () => (await page.locator('.tab.dirty').count()) === 0, 'the undo');
  },

  async 'an answer can be stopped, and a new chat forgets everything'(ctx) {
    const { assert, page, claude } = ctx;
    Object.assign(claude, { reply: ['Partial'], hang: true });
    await ask(page, 'Long one');
    await answers(page).last().getByText('Partial').waitFor();
    await page.locator('#chat-send').click();
    await page.locator('.chat-note', { hasText: 'Stopped' }).waitFor();

    Object.assign(claude, { reply: ['Fresh'], hang: false });
    await page.locator('#titlebar [data-command="zoro.new"]').click();
    await page.locator('.chat-intro').waitFor();
    await ask(page, 'Again');
    await answers(page).getByText('Fresh').waitFor();
    assert.equal(claude.requests.at(-1).body.messages.length, 1);
  },
};
