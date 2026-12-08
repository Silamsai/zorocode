# Zoro Code

A desktop code editor for fans of Zoro and One Piece, built with Electron, Monaco Editor and xterm.js, written in plain JavaScript. There is no bundler or compile step.

## Features

- File explorer: open a folder; create, rename and delete files and folders (deleted items go to the Recycle Bin or Trash)
- Tabbed editor with syntax highlighting for JavaScript, TypeScript, HTML, CSS, JSON, Python, Markdown and the other languages Monaco knows
- A dot marks unsaved tabs, and you are asked before unsaved or externally changed files are overwritten or closed
- Integrated terminal with several tabs, running your default shell in the opened folder
- Run button for JavaScript, TypeScript, Python and HTML files
- Activity bar with Explorer, Search, Source Control and Extensions, and settings and chat at the bottom
- Outline of the current file, and a Timeline of its saved versions and commits that you can compare
- Git: stage, discard, commit, pull, push, branches, recent commits and side-by-side changes
- Zoro, a chat assistant that sees your open file or selection and can insert code at the cursor
- Search in all files, Problems panel, breadcrumbs, quick open and command palette
- Settings page with search, and four color themes, with a neutral dark one with green bars as the default
- Animated welcome scene, which you can replace with your own picture (camera button, or View > Welcome Picture), and a sword cut when you save. Both animations can be switched off in the settings

## Setup

You need [Node.js](https://nodejs.org) 22.12 or newer.

```
npm install
```

On Windows and macOS the terminal uses prebuilt binaries. On Linux `node-pty` is compiled during installation, which needs Python 3, `make` and a C++ compiler (`sudo apt install python3 make g++` on Debian and Ubuntu). If your npm version blocks install scripts, allow them for `node-pty`.

## Run in development

```
npm start
```

The first start downloads Electron. After changing code, close the app and start it again.

Run the end-to-end tests, which drive the real app in a temporary folder:

```
npm test
```

## Build installers

```
npm run build
```

The result is written to `dist/`. Build on the system you are targeting:

| System  | Output                  |
| ------- | ----------------------- |
| Windows | `.exe` installer (NSIS) |
| macOS   | `.dmg`                  |
| Linux   | `.AppImage`             |

`npm run pack` creates the unpacked app only, which is quicker for testing.

The installers are not code signed, so Windows SmartScreen and macOS Gatekeeper will warn about them. To sign them, see the [electron-builder documentation](https://www.electron.build/code-signing).

## Website

`client/` is the download website: plain HTML and CSS without a build step. Open `client/index.html` to see it.

Its download button points to `Zoro-Code-Setup.exe` in the latest GitHub release. To publish a version:

1. Run `npm run build:public`. This build leaves out the `personal` folder.
2. Create a release on GitHub and attach `dist/public/Zoro-Code-Setup.exe`. Keep the file name.
3. Upload the `client` folder to any static web host.

## Keyboard shortcuts

On macOS use Cmd instead of Ctrl, except for switching tabs.

| Shortcut                  | Action                       |
| ------------------------- | ---------------------------- |
| F5                        | Save and run the current file |
| Ctrl+P                    | Go to file by name           |
| Ctrl+Shift+P or F1        | Command palette              |
| Ctrl+Shift+E              | Explorer                     |
| Ctrl+Shift+F              | Search in files              |
| Ctrl+Shift+G              | Source control               |
| Ctrl+Shift+X              | Extensions                   |
| Ctrl+Shift+M              | Problems                     |
| Ctrl+L                    | Zoro chat                    |
| Ctrl+,                    | Settings                     |
| Ctrl+B / Ctrl+J           | Toggle sidebar / bottom panel |
| Ctrl+`                    | Toggle terminal              |
| Ctrl+Shift+`              | New terminal                 |
| Ctrl+S / Ctrl+Shift+S     | Save / save all              |
| Ctrl+O / Ctrl+Shift+O     | Open file / open folder      |
| Alt+Left / Alt+Right      | Go back / forward            |
| Ctrl+W                    | Close tab                    |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab          |
| Ctrl+= / Ctrl+- / Ctrl+0  | Larger / smaller / reset font |
| F2 / Delete               | Rename / delete in explorer  |

While a terminal has focus, the file shortcuts (such as Ctrl+W and Ctrl+S) and Ctrl+L go to the shell.

## Running files

The green Run button (or F5) saves the current file and runs it in its own terminal tab. Running again stops the previous run.

| File                   | Runs with                                                      |
| ---------------------- | -------------------------------------------------------------- |
| `.js`, `.mjs`, `.cjs`  | `node`                                                         |
| `.ts`, `.mts`, `.cts`  | Node.js 22.18 or newer, without type checking                  |
| `.py`                  | `python` or `py` on Windows, `python3` on macOS and Linux      |
| `.html`                | Opens in the default browser                                   |

Node.js and Python are not bundled; they must be installed. On Windows, if your default Node.js is too old for TypeScript, a newer one on your `PATH` is used.

## Zoro chat

Zoro answers with Claude by Anthropic, so it needs internet access and a Claude API key. Create a key at [platform.claude.com](https://platform.claude.com/settings/keys) and enter it in the chat panel or in Settings; Anthropic bills your account for what you use. The key is encrypted by the operating system and is not part of `settings.json`. Without a saved key, `ANTHROPIC_API_KEY` or an `ant auth login` sign-in is used if present.

The label above the message box shows what is sent with your question: the selected text, or else the whole open file. Click the cross to leave it out. Zoro cannot open other files, run commands or change files. Conversations are not stored; they end with "New Chat" or when the app closes.

## Extensions

The Extensions view switches built-in features on and off. Extensions from the Visual Studio Code marketplace are not supported.

## Local history

On every save, a copy of the file is kept in the `file-history` folder next to `settings.json`, up to 40 versions per file and 1 MB per version. This includes files with secrets, such as `.env`. Disable "Local History" in the Extensions view to stop it; delete the folder to remove existing copies.

## Settings

Open the Settings page with Ctrl+, or the gear icon. Values that differ from the defaults are stored in `settings.json`, which you can also edit by hand.

| System  | Location                                                |
| ------- | ------------------------------------------------------- |
| Windows | `%APPDATA%\Zoro Code\settings.json`                     |
| macOS   | `~/Library/Application Support/Zoro Code/settings.json` |
| Linux   | `~/.config/Zoro Code/settings.json`                     |

```json
{
  "fontSize": 16,
  "theme": "midnight"
}
```

All names and allowed values are listed in `renderer/settings-schema.js`.

## Project structure

| File                  | Purpose                                                           |
| --------------------- | ----------------------------------------------------------------- |
| `main.js`             | Main process: window, menu, file access, settings, shell sessions |
| `lib/`                | Main process: git, search, local history and the Zoro chat        |
| `preload.js`          | The API exposed to the page through `contextBridge`               |
| `renderer/index.html` | Page layout                                                       |
| `renderer/app.js`     | Editor, tabs, explorer, layout, terminal panel, palette           |
| `renderer/*.js`       | One file per feature: outline and timeline, git, search, settings, chat |
| `renderer/styles.css` | Layout and theme colours                                          |
| `build/`              | App icon                                                          |
| `test/`               | End-to-end tests                                                  |

The page runs sandboxed with context isolation and no Node.js access. The main process only lets it read and write inside the opened folder, plus files you opened yourself. If that folder is part of a larger git repository, source control covers the whole repository.

## Limitations

- Only UTF-8 text files up to 50 MB can be opened.
- Quick open skips `node_modules` and version control folders, and lists at most 20,000 files.
- Search skips the same folders, and files over 2 MB.
- Opening another folder does not move terminals that are already running.
- On Linux, outside changes appear when the window regains focus.

## Your own logo

To use your own picture as the app logo, icon and welcome picture, save it as `personal/picture.jpg` and run `npm run icon`. The crop positions at the top of `scripts/make-icon.js` may need adjusting. The app and `npm run build` then use it instead of the built-in logo.

The `personal` folder is not in git. Only share builds that contain a picture if you have the rights to it. `npm run build:public` always uses the built-in logo.

## License

Zoro Code is an unofficial fan project, not affiliated with or endorsed by the owners of One Piece. Its logo and welcome scene are original artwork.

Zoro Code is released under the [MIT License](LICENSE). Its dependencies are open source and keep their own licenses. The file and folder logos are from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT). The other icons are Microsoft's [Codicons](https://github.com/microsoft/vscode-codicons) (CC BY 4.0), which come with Monaco Editor. Packaged builds include them in `resources/licenses`, next to Electron's and Chromium's.
