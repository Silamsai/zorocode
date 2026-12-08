'use strict';

// ---------------------------------------------------------------------------
// File and folder logos. The SVG files in icons/ come from Material Icon Theme
// (MIT, see icons/LICENSE). Each line: an icon, and what it is used for.
// ---------------------------------------------------------------------------

const ICONS_BY_EXTENSION = {
  javascript: 'js mjs cjs', typescript: 'ts mts cts', react: 'jsx', react_ts: 'tsx', vue: 'vue', svelte: 'svelte',
  json: 'json jsonc', html: 'html htm', css: 'css', sass: 'scss sass', less: 'less', xml: 'xml', markdown: 'md markdown',
  python: 'py pyw', java: 'java jar', kotlin: 'kt kts', swift: 'swift', dart: 'dart', c: 'c', h: 'h', cpp: 'cpp cc cxx', hpp: 'hpp',
  csharp: 'cs', go: 'go', rust: 'rs', ruby: 'rb', php: 'php', lua: 'lua', r: 'r', console: 'sh bash zsh bat cmd', powershell: 'ps1 psm1',
  yaml: 'yml yaml', toml: 'toml', settings: 'ini cfg conf', tune: 'env', database: 'sql db sqlite', table: 'csv tsv xlsx',
  svg: 'svg', image: 'png jpg jpeg gif ico webp bmp', font: 'ttf otf woff woff2', video: 'mp4 webm mov', audio: 'mp3 wav ogg',
  pdf: 'pdf', word: 'doc docx', zip: 'zip gz tar 7z rar', exe: 'exe msi', log: 'log', lock: 'lock', key: 'pem key', document: 'txt',
};
const ICONS_BY_NAME = {
  nodejs: 'package.json package-lock.json', tsconfig: 'tsconfig.json', npm: '.npmrc', git: '.gitignore .gitattributes .gitmodules',
  docker: 'dockerfile docker-compose.yml', readme: 'readme.md', license: 'license license.txt license.md',
  vite: 'vite.config.js vite.config.ts', eslint: 'eslint.config.js .eslintrc.json', tune: '.env .env.local .env.example',
};
const ICONS_BY_FOLDER = {
  'folder-src': 'src source', 'folder-node': 'node_modules', 'folder-dist': 'dist build out', 'folder-test': 'test tests __tests__',
  'folder-lib': 'lib', 'folder-scripts': 'scripts', 'folder-github': '.github', 'folder-vscode': '.vscode', 'folder-public': 'public',
  'folder-docs': 'docs doc',
};

const invertIcons = (icons) => new Map(Object.entries(icons).flatMap(([name, uses]) => uses.split(' ').map((use) => [use, name])));
const extensionIcons = invertIcons(ICONS_BY_EXTENSION);
const nameIcons = invertIcons(ICONS_BY_NAME);
const folderIcons = invertIcons(ICONS_BY_FOLDER);

const logo = (name) => el('img', { className: 'logo', src: `icons/${name}.svg`, alt: '', draggable: false });

/** The logo for a file, given its path or name. */
function fileIcon(path) {
  const name = path.split(/[\\/]/).pop().toLowerCase();
  return logo(nameIcons.get(name) || extensionIcons.get(name.slice(name.lastIndexOf('.') + 1)) || 'file');
}

const folderIcon = (name, isOpen) => logo(`${folderIcons.get(name.toLowerCase()) || 'folder'}${isOpen ? '-open' : ''}`);
