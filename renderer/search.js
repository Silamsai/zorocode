'use strict';

// ---------------------------------------------------------------------------
// Search in files
// ---------------------------------------------------------------------------

const searchOptions = { matchCase: false, wholeWord: false, isRegex: false };
const closedResults = new Set(); // paths whose matches are folded
let searchResults = [];

async function runSearch() {
  const query = $('search-input').value;
  closedResults.clear();
  if (!query) {
    clearSearch();
    return;
  }
  if (!rootPath) {
    $('search-summary').textContent = 'Open a folder to search in it.';
    return;
  }
  $('search-summary').textContent = 'Searching…';
  try {
    const answer = await api.search({ query, ...searchOptions });
    if (!answer || query !== $('search-input').value) return; // replaced by a newer search
    searchResults = answer.results;
    const files = searchResults.length;
    $('search-summary').textContent = answer.count
      ? `${answer.count}${answer.limited ? '+' : ''} ${answer.count === 1 ? 'result' : 'results'} in ${files} ${files === 1 ? 'file' : 'files'}${answer.limited ? ' (stopped early)' : ''}`
      : 'No results found.';
  } catch (error) {
    searchResults = [];
    $('search-summary').textContent = errorText(error);
  }
  renderSearch();
}

function renderSearch() {
  $('search-results').replaceChildren(...searchResults.flatMap((result) => {
    const isOpen = !closedResults.has(result.path);
    const folder = dirname(result.file);
    const heading = el('div', { className: 'row', title: result.path }, el('i', { className: 'codicon codicon-chevron-right twisty' }),
      fileIcon(result.file), el('span', { className: 'label', textContent: basename(result.file) }),
      el('span', { className: 'detail', textContent: folder === sep ? '' : folder }), el('span', { className: 'count', textContent: result.matches.length }));
    heading.setAttribute('aria-expanded', String(isOpen));
    makeClickable(heading, () => {
      if (!closedResults.delete(result.path)) closedResults.add(result.path);
      renderSearch();
    });
    return [heading, ...(isOpen ? result.matches.map((match) => {
      const row = el('div', { className: 'row', title: `Line ${match.line}` },
        el('span', { className: 'label' }, match.before, el('mark', { textContent: match.text }), match.after));
      row.style.setProperty('--depth', 3);
      return makeClickable(row, () => openFile(result.path, match));
    }) : [])];
  }));
}

function clearSearch() {
  searchResults = [];
  $('search-input').value = '';
  $('search-summary').textContent = '';
  renderSearch();
}

function setupSearch() {
  const searchSoon = debounce(runSearch, 300);
  $('search-input').addEventListener('input', searchSoon);
  $('search-input').addEventListener('keydown', (event) => { if (event.key === 'Enter') runSearch(); });
  for (const button of document.querySelectorAll('[data-option]')) {
    button.addEventListener('click', () => {
      const name = button.dataset.option;
      searchOptions[name] = !searchOptions[name];
      button.setAttribute('aria-pressed', String(searchOptions[name]));
      runSearch();
    });
  }
}

addViewCommand('search', 'Search', 'Mod+Shift+F', () => {
  const selection = activeFile() && editor.getSelection();
  const text = selection && selection.startLineNumber === selection.endLineNumber ? activeTab.model.getValueInRange(selection) : '';
  if (text && text !== $('search-input').value) {
    $('search-input').value = text;
    runSearch();
  }
  $('search-input').focus();
  $('search-input').select();
});
addCommand('search.clear', 'Search: Clear Results', null, clearSearch);
