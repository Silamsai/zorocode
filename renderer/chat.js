'use strict';

// ---------------------------------------------------------------------------
// Zoro, the chat panel
// ---------------------------------------------------------------------------

let chatId = 0; // of the latest question; older events are ignored
let chatAnswer = null; // { text, node } while an answer is arriving
let skipContext = false; // the user removed the file from the next question
let chatRender = null; // a pending animation frame

function setChatVisible(visible) {
  $('chat').hidden = !visible;
  $('chat-sash').hidden = !visible;
  $('zoro-button').classList.toggle('active', visible);
  saveLayout({ chat: visible });
}

// --- What is sent along with a question --------------------------------------

/** The selected text, or else the whole open file. */
function chatContext() {
  const tab = activeFile();
  if (!tab || tab.path === settingsPath) return null;
  const context = { path: relativePath(tab.path), language: tab.model.getLanguageId() };
  const selection = editor.getSelection();
  if (!selection || selection.isEmpty()) return { ...context, content: tab.model.getValue() };
  return {
    ...context,
    selection: { text: tab.model.getValueInRange(selection), start: selection.startLineNumber, end: selection.endLineNumber },
  };
}

function describeSelection() {
  const tab = activeFile();
  if (!tab || tab.path === settingsPath) return null;
  const selection = editor.getSelection();
  if (!selection || selection.isEmpty()) return basename(tab.path);
  const { startLineNumber: start, endLineNumber: end } = selection;
  return `${basename(tab.path)}:${start}${end > start ? `-${end}` : ''}`;
}

const isContextUsed = () => settings.zoroAttachFile !== skipContext;

function updateChatContext() {
  const name = describeSelection();
  $('chat-context').hidden = !name;
  if (!name) return;
  const isUsed = isContextUsed();
  $('chat-context-name').textContent = name;
  $('chat-context').classList.toggle('off', !isUsed);
  $('chat-context').title = isUsed ? 'Sent to Claude with your question' : 'Not sent';
  $('chat-context-toggle').replaceChildren(icon(isUsed ? 'close' : 'add'));
  $('chat-context-toggle').title = isUsed ? 'Do not send' : 'Send with the question';
  $('chat-context-toggle').setAttribute('aria-label', $('chat-context-toggle').title);
}

// --- Showing the conversation --------------------------------------------------

function createCodeBlock(code, language, isComplete) {
  const block = el('code', { textContent: code });
  const actions = el('div', { className: 'actions' });
  const node = el('div', { className: 'code-block' }, el('header', {}, language || 'text', actions), el('pre', {}, block));
  if (!isComplete) return node;
  actions.append(
    iconButton('copy', 'Copy', () => navigator.clipboard.writeText(code).catch((error) => showError('Cannot copy', error))),
    iconButton('insert', 'Insert at Cursor', () => insertCode(code)),
  );
  const known = language && monaco.languages.getLanguages().find((l) => l.id === language.toLowerCase()
    || l.aliases?.some((alias) => alias.toLowerCase() === language.toLowerCase()) || l.extensions?.includes(`.${language.toLowerCase()}`));
  if (known) {
    // Monaco escapes the code; its HTML only adds <span> and <br>.
    monaco.editor.colorize(code, known.id, {}).then((html) => { block.innerHTML = html; }, () => {});
  }
  return node;
}

function insertCode(code) {
  if (!activeFile()) {
    showError('Cannot insert', 'Open a file first');
    return;
  }
  editor.pushUndoStop();
  editor.executeEdits('zoro', [{ range: editor.getSelection(), text: code, forceMoveMarkers: true }]);
  editor.pushUndoStop();
  editor.focus();
}

function addToLog(node) {
  $('chat-log').append(node);
  $('chat-log').scrollTop = $('chat-log').scrollHeight;
  return node;
}

/** Runs `change`, and keeps the end in view unless the user scrolled up. */
function keepScrolled(change) {
  const log = $('chat-log');
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  change();
  if (atEnd) log.scrollTop = log.scrollHeight;
}

function renderAnswer({ text, node }) {
  keepScrolled(() => node.replaceChildren(...renderMarkdown(text, createCodeBlock)));
}

function showChatIntro() {
  const suggestions = [['Explain this code', 'comment-discussion'], ['Find bugs in this code', 'bug'], ['Write tests for this code', 'beaker']];
  $('chat-log').replaceChildren(el('div', { className: 'chat-intro' }, el('h3', { textContent: 'Hi, I\'m Zoro. What are we cutting through?' }),
    el('p', { textContent: 'Ask me about your code. I see the open file or your selection, as shown below. My answers can be wrong, so check them.' }),
    ...suggestions.map(([text, mark]) => {
      const button = el('button', {}, icon(mark), ` ${text}`);
      button.addEventListener('click', () => ask(text));
      return button;
    })));
}

function showKeyCard(message, question) {
  const card = el('div', { className: 'key-card' }, el('p', { textContent: message }));
  card.append(el('p', {}, 'Create a key at ', el('a', { href: 'https://platform.claude.com/settings/keys', target: '_blank', textContent: 'platform.claude.com' }),
    '. Anthropic bills your account for what you use. The key is stored encrypted on this computer.'),
  createKeyForm(() => { card.remove(); if (question) ask(question); }));
  addToLog(card);
}

// --- Asking ----------------------------------------------------------------------

function setAnswering(isAnswering) {
  const label = isAnswering ? 'Stop' : 'Send';
  $('chat-send').replaceChildren(icon(isAnswering ? 'debug-stop' : 'arrow-up'));
  $('chat-send').title = isAnswering ? 'Stop' : 'Send (Enter)';
  $('chat-send').setAttribute('aria-label', label);
}

async function ask(question) {
  if (chatAnswer || !question.trim()) return;
  const id = ++chatId;
  const contextName = isContextUsed() ? describeSelection() : null;
  const context = contextName ? chatContext() : null;
  skipContext = false;
  updateChatContext();
  $('chat-log').querySelector('.chat-intro')?.remove();
  const asked = addToLog(el('div', { className: 'chat-question', textContent: question }));
  if (contextName) asked.append(el('small', { textContent: contextName }));
  const answer = { text: '', node: addToLog(el('div', { className: 'chat-answer' }, el('span', { className: 'chat-working', textContent: 'Drawing swords' }))) };
  chatAnswer = answer;
  setAnswering(true);

  let result;
  try {
    result = await api.chat.send(id, question, context);
  } catch (error) {
    result = { kind: 'error', message: errorText(error) };
  }
  if (id !== chatId) return; // a new chat was started meanwhile
  cancelAnimationFrame(chatRender);
  chatRender = null;
  chatAnswer = null;
  setAnswering(false);
  if (answer.text) renderAnswer(answer);
  else answer.node.remove();

  if (result.kind === 'auth') {
    asked.remove();
    showKeyCard(result.message, question);
    return;
  }
  const notes = { stopped: 'Stopped.', truncated: 'The answer was cut off because it became too long.', error: result.message };
  if (notes[result.kind]) addToLog(el('p', { className: `chat-note ${result.kind}`, textContent: notes[result.kind] }));
  if (result.kind === 'error' && !$('chat-input').value) $('chat-input').value = question; // ready to try again
}

async function newChat() {
  chatId++;
  cancelAnimationFrame(chatRender);
  chatRender = null;
  chatAnswer = null;
  setAnswering(false);
  showChatIntro();
  setChatVisible(true);
  $('chat-input').focus();
  await api.chat.reset();
}

function setupChat() {
  const { options: models } = SETTINGS.find((s) => s.key === 'zoroModel');
  $('chat-model').append(...models.map(({ value, label }) => el('option', { value, textContent: label })));
  $('chat-model').addEventListener('change', () => changeSetting('zoroModel', $('chat-model').value));
  $('chat-context-toggle').addEventListener('click', () => {
    skipContext = !skipContext;
    updateChatContext();
  });

  const submit = () => {
    if (chatAnswer) {
      api.chat.stop();
      return;
    }
    const question = $('chat-input').value;
    if (!question.trim()) return;
    $('chat-input').value = '';
    ask(question);
  };
  $('chat-form').addEventListener('submit', (event) => { event.preventDefault(); submit(); });
  $('chat-input').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!chatAnswer) submit(); // Enter never stops an answer
  });

  api.chat.onDelta((id, delta) => {
    if (id !== chatId || !chatAnswer) return;
    chatAnswer.text += delta;
    chatRender ??= requestAnimationFrame(() => {
      chatRender = null;
      if (chatAnswer) renderAnswer(chatAnswer);
    });
  });
  showChatIntro();
}

addCommand('zoro.toggle', 'Zoro: Toggle Chat', 'Mod+L', () => {
  const isClick = document.activeElement?.closest('button');
  const isFocused = document.activeElement === $('chat-input');
  if (!$('chat').hidden && (isClick || isFocused)) {
    setChatVisible(false);
    if (activeFile()) editor.focus();
    return;
  }
  setChatVisible(true);
  $('chat-input').focus();
});
addCommand('zoro.new', 'Zoro: New Chat', null, newChat);
for (const [id, title, question] of [
  ['zoro.explain', 'Zoro: Explain This Code', 'Explain this code.'],
  ['zoro.fix', 'Zoro: Find Bugs in This Code', 'Find bugs in this code and show how to fix them.'],
]) {
  addCommand(id, title, null, () => {
    if (!activeFile()) throw new Error('Open a file first');
    setChatVisible(true);
    return ask(question);
  });
}
