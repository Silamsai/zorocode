'use strict';

// ---------------------------------------------------------------------------
// Outline: the symbols of the current file
// ---------------------------------------------------------------------------

// Each symbol: { name, kind (a codicon symbol name), line, column, depth, endLine }
let symbols = [];
let outlineRequest = 0;

const TS_KINDS = {
  class: 'class', interface: 'interface', enum: 'enum', 'enum member': 'enum-member', module: 'namespace', type: 'class',
  function: 'method', 'local function': 'method', method: 'method', constructor: 'method', getter: 'property', setter: 'property',
  property: 'property', const: 'constant', let: 'variable', var: 'variable',
};

/** JavaScript and TypeScript: ask the language worker that Monaco already runs. */
async function scriptSymbols(model) {
  const ts = monaco.typescript || monaco.languages.typescript;
  const getWorker = await (model.getLanguageId() === 'typescript' ? ts.getTypeScriptWorker() : ts.getJavaScriptWorker());
  const client = await getWorker(model.uri);
  const version = model.getVersionId();
  const root = await client.getNavigationTree(model.uri.toString());
  if (!root || model.isDisposed() || model.getVersionId() !== version) return null; // changed meanwhile; another refresh follows
  const found = [];
  const visit = (node, depth) => {
    const kind = TS_KINDS[node.kind];
    const span = node.nameSpan || node.spans[0];
    if (kind && span) {
      const start = model.getPositionAt(span.start);
      const end = model.getPositionAt(node.spans[0].start + node.spans[0].length);
      found.push({ name: node.text, kind, line: start.lineNumber, column: start.column, depth, endLine: end.lineNumber });
    }
    for (const child of node.childItems || []) visit(child, kind ? depth + 1 : depth);
  };
  for (const child of root.childItems || []) visit(child, 0);
  return found;
}

/** Languages whose structure shows in single lines. Each rule: [pattern with the name as group 1, kind]. */
const LINE_RULES = {
  python: [[/^\s*class\s+(\w+)/, 'class'], [/^\s*(?:async\s+)?def\s+(\w+)/, 'method'], [/^([A-Za-z_]\w*)\s*(?::[^=]+)?=(?!=)/, 'variable']],
  css: [[/^\s*([^\s@{}/*][^{}]*?)\s*\{/, 'class'], [/^\s*(@[\w-]+[^{};]*?)\s*\{/, 'namespace']],
  html: [[/<h[1-6][^>]*>\s*([^<]+)/i, 'string'], [/<[a-z][\w-]*[^>]*\sid=["']([^"']+)/i, 'field'], [/<(head|body|header|nav|main|section|article|aside|footer|form|script|style)\b/i, 'namespace']],
  go: [[/^func\s+(?:\([^)]*\)\s*)?(\w+)/, 'method'], [/^type\s+(\w+)/, 'class'], [/^(?:var|const)\s+(\w+)/, 'variable']],
  rust: [[/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/, 'method'], [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|mod|type)\s+(\w+)/, 'class'], [/^\s*impl(?:<[^>]*>)?\s+([^{]+?)\s*\{/, 'class']],
  ruby: [[/^\s*(?:class|module)\s+([\w:]+)/, 'class'], [/^\s*def\s+([\w.?!=]+)/, 'method']],
  php: [[/^\s*(?:abstract\s+|final\s+)*(?:class|interface|trait)\s+(\w+)/, 'class'], [/^\s*(?:\w+\s+)*function\s+(\w+)/, 'method']],
  shell: [[/^\s*(?:function\s+)?([\w-]+)\s*\(\)/, 'method']],
  powershell: [[/^\s*function\s+([\w-]+)/i, 'method']],
  java: [[/^\s*(?:\w+\s+)*(?:class|interface|enum|record)\s+(\w+)/, 'class'], [/^\s*(?:(?:public|private|protected|static|final|abstract|synchronized)\s+)+[\w<>[\],.? ]+\s+(\w+)\s*\(/, 'method']],
  csharp: [[/^\s*(?:\w+\s+)*(?:class|interface|enum|struct|record|namespace)\s+([\w.]+)/, 'class'], [/^\s*(?:(?:public|private|protected|internal|static|virtual|override|async|abstract)\s+)+[\w<>[\],.? ]+\s+(\w+)\s*\(/, 'method']],
};
LINE_RULES.scss = LINE_RULES.css;
LINE_RULES.less = LINE_RULES.css;

/** Nesting follows the indentation. */
function lineSymbols(model, rules) {
  const found = [];
  const parents = []; // indentation of the symbols around the current line
  model.getLinesContent().forEach((text, i) => {
    for (const [pattern, kind] of rules) {
      const match = pattern.exec(text.slice(0, 1000));
      if (!match) continue;
      const indent = text.length - text.trimStart().length;
      while (parents.length && parents.at(-1) >= indent) parents.pop();
      found.push({ name: match[1].trim(), kind, line: i + 1, column: indent + 1, depth: parents.length });
      parents.push(indent);
      break;
    }
  });
  return found;
}

function markdownSymbols(model) {
  const found = [];
  let fence = null;
  model.getLinesContent().forEach((text, i) => {
    const mark = /^\s*(```|~~~)/.exec(text)?.[1];
    if (mark && (!fence || fence === mark)) fence = fence ? null : mark;
    const heading = !fence && /^(#{1,6})\s+(.+?)\s*#*$/.exec(text);
    if (heading) found.push({ name: heading[2], kind: 'string', line: i + 1, column: 1, depth: heading[1].length - 1 });
  });
  const top = Math.min(...found.map((s) => s.depth));
  return found.map((s) => ({ ...s, depth: s.depth - top }));
}

function jsonSymbols(model) {
  const found = [];
  let depth = 0;
  model.getLinesContent().forEach((text, i) => {
    for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|\/\/.*|[[\]{}]/g)) {
      if (token[1]) {
        const value = text.slice(token.index + token[0].length).trimStart()[0];
        const kind = value === '{' ? 'namespace' : value === '[' ? 'array' : 'property';
        found.push({ name: token[0].slice(1, token[0].lastIndexOf('"')), kind, line: i + 1, column: token.index + 1, depth: Math.max(0, depth - 1) });
      } else if ('[{'.includes(token[0])) depth++;
      else if (']}'.includes(token[0])) depth--;
    }
  });
  return found;
}

async function findSymbols(model) {
  const language = model.getLanguageId();
  if (language === 'javascript' || language === 'typescript') return scriptSymbols(model);
  if (language === 'markdown') return markdownSymbols(model);
  if (language === 'json') return jsonSymbols(model);
  return LINE_RULES[language] ? lineSymbols(model, LINE_RULES[language]) : [];
}

const MAX_SYMBOLS = 2000;

async function refreshOutline() {
  const request = ++outlineRequest;
  const model = activeFile()?.model;
  let found = [];
  try {
    if (model) found = await findSymbols(model);
  } catch (error) {
    if (!model.isDisposed()) console.warn('Cannot build the outline:', error);
  }
  if (!found || request !== outlineRequest) return;
  symbols = found.slice(0, MAX_SYMBOLS);
  // Where the end is not known, a symbol reaches up to the next one that is not inside it.
  symbols.forEach((symbol, i) => {
    symbol.endLine ??= (symbols.slice(i + 1).find((next) => next.depth <= symbol.depth)?.line ?? Infinity) - 1;
  });

  const rows = symbols.map((symbol) => {
    const mark = icon(`symbol-${symbol.kind}`);
    const row = el('div', { className: 'row', title: symbol.name }, mark, el('span', { className: 'label', textContent: symbol.name }));
    row.style.setProperty('--depth', symbol.depth + 1);
    return makeClickable(row, () => { goTo(symbol); editor.focus(); });
  });
  if (!rows.length) {
    rows.push(el('p', { className: 'empty', textContent: model ? 'No symbols found in this file.' : 'Open a file to see its outline.' }));
  }
  $('outline').replaceChildren(...rows);
  markCurrentSymbol();
  updateBreadcrumbs();
}

/** The symbols around the cursor, outermost first. */
function currentSymbols() {
  const line = activeFile() && editor.getPosition()?.lineNumber;
  if (!line) return [];
  const path = [];
  for (const symbol of symbols) {
    if (symbol.line > line || symbol.endLine < line) continue;
    path.length = Math.min(path.length, symbol.depth);
    path.push(symbol);
  }
  return path;
}

function markCurrentSymbol() {
  const index = symbols.indexOf(currentSymbols().at(-1));
  [...$('outline').children].forEach((row, i) => {
    const isCurrent = i === index;
    if (isCurrent && !row.classList.contains('selected')) row.scrollIntoView({ block: 'nearest' });
    row.classList.toggle('selected', isCurrent);
  });
}

addCommand('outline.goToSymbol', 'Go to Symbol in File…', 'Mod+Shift+.', () => {
  if (!activeFile()) throw new Error('Open a file first');
  showPicker('Go to symbol…', symbols.map((symbol) => ({
    label: symbol.name, detail: `line ${symbol.line}`, run: () => { goTo(symbol); editor.focus(); },
  })));
});

// ---------------------------------------------------------------------------
// Timeline: saved copies and commits of the current file
// ---------------------------------------------------------------------------

let timelineRequest = 0;

const refreshTimeline = debounce(async () => {
  const request = ++timelineRequest;
  const tab = activeFile();
  const { path } = tab || {};
  const empty = (text) => $('timeline').replaceChildren(el('p', { className: 'empty', textContent: text }));
  $('timeline-file').textContent = tab ? basename(path) : '';
  if (!tab) {
    empty('Open a file to see its history.');
    return;
  }
  const [saves, commits] = await Promise.all([
    settings.localHistory ? api.listHistory(path).catch(() => []) : [],
    settings.git && gitStatus.state === 'ready' ? api.git.fileLog(path).catch(() => []) : [],
  ]);
  if (request !== timelineRequest || !tabs.includes(tab)) return;

  const name = basename(path);
  const entries = [
    ...saves.map((time) => ({
      time, mark: 'save', label: 'File saved', tooltip: 'Compare this saved version with the current text',
      open: async () => openDiff({
        key: `save:${path}:${time}`, title: `${name} (${formatTime(time)} ↔ now)`, file: path,
        original: await api.readHistory(path, time), modified: modelText(tab.model),
      }),
    })),
    ...commits.map((commit) => ({
      time: commit.time, mark: 'git-commit', label: commit.subject, detail: commit.author, tooltip: `${commit.hash.slice(0, 8)} by ${commit.author}`,
      open: () => openCommitDiff(commit, commit.files[0]),
    })),
  ].sort((a, b) => b.time - a.time);

  if (!entries.length) {
    empty('No history yet. Saving the file adds an entry.');
    return;
  }
  $('timeline').replaceChildren(...entries.map((entry) => {
    const row = el('div', { className: 'row', title: `${entry.label}\n${entry.tooltip}\n${new Date(entry.time).toLocaleString()}` },
      icon(entry.mark), el('span', { className: 'label', textContent: entry.label }),
      el('span', { className: 'detail', textContent: entry.detail || '' }), el('small', { textContent: formatTime(entry.time) }));
    row.style.setProperty('--depth', 1);
    return makeClickable(row, () => entry.open().catch((error) => showError('Cannot show this version', error)));
  }));
}, 200);
