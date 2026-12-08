'use strict';

// ---------------------------------------------------------------------------
// Markdown for chat answers. It builds elements directly and never parses
// HTML, so nothing in an answer can become markup or script.
// ---------------------------------------------------------------------------

/** Text with `code`, **bold**, *italic* and [links](https://…). */
function renderInline(text) {
  const nodes = [];
  const pattern = /(`+)(.+?)\1(?!`)|\*\*(.+?)\*\*|(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    nodes.push(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [, , code, bold, italic, label, href] = match;
    if (code !== undefined) nodes.push(el('code', { textContent: code }));
    else if (bold !== undefined) nodes.push(el('strong', {}, ...renderInline(bold)));
    else if (italic !== undefined) nodes.push(el('em', {}, ...renderInline(italic)));
    else nodes.push(el('a', { href, target: '_blank', rel: 'noreferrer', title: href }, ...renderInline(label)));
  }
  nodes.push(text.slice(last));
  return nodes.filter((node) => node !== '');
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^(\s*)(`{3,}|~{3,})\s*([\w+#.-]*)/;
const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * Turn Markdown into elements. `renderCode(code, language, isComplete)` builds
 * code blocks; a block is incomplete while its end has not arrived yet.
 */
function renderMarkdown(text, renderCode) {
  const lines = text.split('\n');
  const nodes = [];
  let i = 0;

  const isBlockStart = (line) => FENCE.test(line) || LIST_ITEM.test(line) || /^\s*(#{1,6}\s|>|([-*_])(\s*\2){2,}\s*$)/.test(line);
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'));

  while (i < lines.length) {
    const line = lines[i];
    const fence = FENCE.exec(line);
    const item = LIST_ITEM.exec(line);

    if (!line.trim()) {
      i++;
    } else if (fence) {
      const [, indent, mark, language] = fence;
      const code = [];
      const isEnd = (l) => l.trim().startsWith(mark) && !l.trim().slice(mark.length).replaceAll(mark[0], '');
      for (i++; i < lines.length && !isEnd(lines[i]); i++) {
        code.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i].trimStart());
      }
      nodes.push(renderCode(code.join('\n'), language, i < lines.length));
      i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      nodes.push(el('hr'));
      i++;
    } else if (/^\s*#{1,6}\s/.test(line)) {
      nodes.push(el('h3', {}, ...renderInline(line.replace(/^\s*#+\s+|\s+#+\s*$/g, ''))));
      i++;
    } else if (/^\s*>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*> ?/, ''));
      nodes.push(el('blockquote', {}, ...renderMarkdown(quote.join('\n'), renderCode)));
    } else if (item) {
      // Everything indented deeper than the bullet belongs to the item, including nested lists and code.
      const isOrdered = /\d/.test(item[2]);
      const list = el(isOrdered ? 'ol' : 'ul');
      if (isOrdered) list.start = parseInt(item[2], 10);
      const base = item[1].length;
      while (i < lines.length) {
        const next = LIST_ITEM.exec(lines[i]);
        if (!next || next[1].length > base + 1 || next[1].length < base || /\d/.test(next[2]) !== isOrdered) break;
        const body = [next[3]];
        const belongs = (l) => l.trim() && l.length - l.trimStart().length > base;
        for (i++; i < lines.length; i++) {
          if (!belongs(lines[i]) && !(lines[i].trim() === '' && lines[i + 1] !== undefined && belongs(lines[i + 1]))) break;
          body.push(lines[i]);
        }
        const rest = body.slice(1);
        const indent = Math.min(...rest.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
        const content = renderMarkdown([body[0], ...rest.map((l) => l.slice(Number.isFinite(indent) ? indent : 0))].join('\n'), renderCode);
        // A single paragraph needs no wrapper.
        if (content[0]?.tagName === 'P') content.splice(0, 1, ...content[0].childNodes);
        list.append(el('li', {}, ...content));
        while (i < lines.length && !lines[i].trim() && LIST_ITEM.test(lines[i + 1] || '')) i++;
      }
      nodes.push(list);
    } else if (line.includes('|') && TABLE_LINE.test(lines[i + 1] || '')) {
      const row = (tag, l) => el('tr', {}, ...cells(l).map((cell) => el(tag, {}, ...renderInline(cell))));
      const table = el('table', {}, row('th', line));
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) table.append(row('td', lines[i]));
      nodes.push(table);
    } else {
      const paragraph = [line.trim()];
      for (i++; i < lines.length && lines[i].trim() && !isBlockStart(lines[i]); i++) paragraph.push(lines[i].trim());
      nodes.push(el('p', {}, ...renderInline(paragraph.join(' '))));
    }
  }
  return nodes;
}
