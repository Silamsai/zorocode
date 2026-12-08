'use strict';
// Every setting, in the order it is shown. The main process uses this list to
// check settings.json, and the page uses it to build the Settings tab and the
// Extensions view. Settings with `extension` are features that can be switched off there.

const THEMES = [
  { value: 'dark', label: 'Zoro Dark', base: 'dark', background: '#141414', foreground: '#d6d6d6', bar: '#15573a', barForeground: '#eef8f1' },
  { value: 'light', label: 'Zoro Light', base: 'light', background: '#f3f8f3', foreground: '#26382c' },
  { value: 'forest', label: 'Forest', base: 'dark', background: '#0c1214', foreground: '#d5dedb' },
  { value: 'midnight', label: 'Midnight', base: 'dark', background: '#0f111a', foreground: '#c8d0e8' },
];

const options = (...values) => values.map(([value, label]) => ({ value, label }));

const SETTINGS = [
  { key: 'theme', group: 'Appearance', title: 'Color Theme', description: 'Colors of the whole window.', type: 'enum', default: 'dark', options: THEMES },
  { key: 'animations', group: 'Appearance', title: 'Animations', description: 'Move the welcome scene and draw a sword cut when you save. Always off if your system asks for reduced motion.', type: 'boolean', default: true },
  { key: 'restoreFolder', group: 'Appearance', title: 'Reopen Last Folder', description: 'Open the folder you last worked in when Zoro Code starts.', type: 'boolean', default: true },
  { key: 'breadcrumbs', group: 'Appearance', title: 'Breadcrumbs', description: 'Show the file path and current symbol above the editor.', type: 'boolean', default: true },

  { key: 'fontSize', group: 'Editor', title: 'Font Size', description: 'Text size in the editor, in pixels.', type: 'number', default: 14, min: 8, max: 40 },
  { key: 'fontFamily', group: 'Editor', title: 'Font Family', description: 'Fonts for the editor and the terminal, separated by commas.', type: 'string', default: 'Consolas, Menlo, "DejaVu Sans Mono", monospace' },
  { key: 'fontLigatures', group: 'Editor', title: 'Font Ligatures', description: 'Join characters such as => if the font supports it.', type: 'boolean', default: false },
  { key: 'tabSize', group: 'Editor', title: 'Tab Size', description: 'Spaces per indentation level, for files where it cannot be detected.', type: 'number', default: 4, min: 1, max: 8 },
  { key: 'insertSpaces', group: 'Editor', title: 'Insert Spaces', description: 'Indent with spaces instead of tabs, for files where it cannot be detected.', type: 'boolean', default: true },
  { key: 'wordWrap', group: 'Editor', title: 'Word Wrap', description: 'Wrap long lines at the edge of the editor.', type: 'boolean', default: false },
  { key: 'lineNumbers', group: 'Editor', title: 'Line Numbers', description: 'How line numbers are shown.', type: 'enum', default: 'on', options: options(['on', 'On'], ['relative', 'Relative to cursor'], ['off', 'Off']) },
  { key: 'renderWhitespace', group: 'Editor', title: 'Show Whitespace', description: 'Draw dots and arrows for spaces and tabs.', type: 'enum', default: 'selection', options: options(['none', 'Never'], ['selection', 'In the selection'], ['all', 'Always']) },
  { key: 'cursorStyle', group: 'Editor', title: 'Cursor Style', description: 'Shape of the text cursor.', type: 'enum', default: 'line', options: options(['line', 'Line'], ['block', 'Block'], ['underline', 'Underline']) },
  { key: 'smoothScrolling', group: 'Editor', title: 'Smooth Scrolling', description: 'Animate scrolling in the editor.', type: 'boolean', default: false },

  { key: 'autoSave', group: 'Files', title: 'Auto Save', description: 'Save changed files without pressing the save shortcut.', type: 'enum', default: 'off', options: options(['off', 'Off'], ['afterDelay', 'One second after typing'], ['onFocusChange', 'When the editor loses focus']) },

  { key: 'terminalFontSize', group: 'Terminal', title: 'Font Size', description: 'Text size in the terminal, in pixels.', type: 'number', default: 13, min: 8, max: 40 },
  { key: 'terminalCursorBlink', group: 'Terminal', title: 'Blinking Cursor', description: 'Let the terminal cursor blink.', type: 'boolean', default: false },
  { key: 'terminalScrollback', group: 'Terminal', title: 'Scrollback', description: 'Lines kept above the visible part of the terminal.', type: 'number', default: 5000, min: 100, max: 100000 },

  { key: 'zoroModel', group: 'Zoro', title: 'Model', description: 'The Claude model that answers in the chat. Larger models cost more per question.', type: 'enum', default: 'claude-opus-5-5', options: options(['claude-opus-5-5', 'Opus 5.5'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5']) },
  { key: 'zoroEffort', group: 'Zoro', title: 'Effort', description: 'How long Zoro thinks before answering. Higher is slower and costs more.', type: 'enum', default: 'medium', options: options(['low', 'Low'], ['medium', 'Medium'], ['high', 'High']) },
  { key: 'zoroAttachFile', group: 'Zoro', title: 'Attach Open File', description: 'Include the open file or selection with each question. You can also remove it per question.', type: 'boolean', default: true },

  { key: 'git', group: 'Extensions', title: 'Git', description: 'Source control view, branch in the status bar, and change marks in the explorer.', type: 'boolean', default: true, extension: 'source-control' },
  { key: 'localHistory', group: 'Extensions', title: 'Local History', description: 'Keep a copy of a file on every save and list the copies in the Timeline.', type: 'boolean', default: true, extension: 'history' },
  { key: 'minimap', group: 'Extensions', title: 'Minimap', description: 'A small overview of the file beside the editor.', type: 'boolean', default: true, extension: 'map' },
  { key: 'stickyScroll', group: 'Extensions', title: 'Sticky Scroll', description: 'Keep the current function or class visible at the top while scrolling.', type: 'boolean', default: true, extension: 'pinned' },
  { key: 'bracketColors', group: 'Extensions', title: 'Bracket Colors', description: 'Color matching brackets and show guides between them.', type: 'boolean', default: true, extension: 'symbol-namespace' },
  { key: 'todoHighlight', group: 'Extensions', title: 'TODO Highlighter', description: 'Highlight TODO, FIXME and HACK in the editor.', type: 'boolean', default: true, extension: 'checklist' },
  { key: 'formatOnSave', group: 'Extensions', title: 'Format on Save', description: 'Tidy up JavaScript, TypeScript, JSON, HTML and CSS files when you save them.', type: 'boolean', default: false, extension: 'wand' },
  { key: 'trimWhitespace', group: 'Extensions', title: 'Trim Trailing Whitespace', description: 'Remove spaces at the end of lines when you save, except in Markdown.', type: 'boolean', default: false, extension: 'whitespace' },
  { key: 'wordCount', group: 'Extensions', title: 'Word Count', description: 'Show the number of words in the status bar.', type: 'boolean', default: false, extension: 'symbol-string' },
];

const DEFAULT_SETTINGS = Object.fromEntries(SETTINGS.map((s) => [s.key, s.default]));

/** The value if it is valid (numbers are limited to their range), otherwise undefined. */
function cleanSetting(setting, value) {
  switch (setting.type) {
    case 'number': return Number.isFinite(value) ? Math.min(setting.max, Math.max(setting.min, Math.round(value))) : undefined;
    case 'boolean': return typeof value === 'boolean' ? value : undefined;
    case 'enum': return setting.options.some((o) => o.value === value) ? value : undefined;
    default: return typeof value === 'string' && value.trim() ? value.trim().slice(0, 500) : undefined;
  }
}

/** Keep valid values from `input` and take the rest from `fallback`. */
function cleanSettings(input, fallback) {
  const values = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(SETTINGS.map((s) => [s.key, cleanSetting(s, values[s.key]) ?? fallback[s.key]]));
}

if (typeof module !== 'undefined') module.exports = { SETTINGS, THEMES, DEFAULT_SETTINGS, cleanSettings };
