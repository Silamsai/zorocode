'use strict';
// Builds the installer, or only the unpacked app with --dir. The settings are in
// package.json; this only picks the icon from personal/ when there is one.

const { build } = require('electron-builder');
const fs = require('node:fs');
const path = require('node:path');

const personal = (name) => path.join(__dirname, '..', 'personal', name);
const config = {};
if (fs.existsSync(personal('icon.png'))) config.icon = personal('icon.png');
if (fs.existsSync(personal('icon.ico'))) config.win = { icon: personal('icon.ico') };

build({ dir: process.argv.includes('--dir'), config }).catch((error) => {
  console.error(error);
  process.exit(1);
});
