'use strict';
// Builds the installer, or only the unpacked app with --dir. The settings are in
// package.json; this only picks the icon from personal/ when there is one.
// --public leaves personal/ out and writes to dist/public: the build to share.

const { build } = require('electron-builder');
const fs = require('node:fs');
const path = require('node:path');

const personal = (name) => path.join(__dirname, '..', 'personal', name);
const config = {};
if (process.argv.includes('--public')) {
  const { files } = require('../package.json').build;
  config.files = [...files.filter((f) => !f.startsWith('personal/')), '!personal/**'];
  config.directories = { output: 'dist/public' };
  // No version in the name, so the website's download link never changes.
  config.nsis = { artifactName: 'Zoro-Code-Setup.${ext}' };
} else {
  if (fs.existsSync(personal('icon.png'))) config.icon = personal('icon.png');
  if (fs.existsSync(personal('icon.ico'))) config.win = { icon: personal('icon.ico') };
}

build({ dir: process.argv.includes('--dir'), config }).catch((error) => {
  console.error(error);
  process.exit(1);
});
