'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

// Listeners never see the raw IPC event, only the payload.
const on = (channel) => (listener) => {
  ipcRenderer.on(channel, (_event, ...args) => listener(...args));
};

contextBridge.exposeInMainWorld('zoro', {
  platform: process.platform,
  onCommand: on('command'),

  notifyReady: call('window:ready'),
  onCloseRequested: on('window:closeRequested'),
  replyToClose: call('window:closeReply'),

  openFilesDialog: call('dialog:openFiles'),
  openFolderDialog: call('dialog:openFolder'),
  restoreFolder: call('workspace:restore'),
  getRecentFolders: call('workspace:recent'),
  openRecentFolder: call('workspace:openRecent'),
  ask: call('dialog:ask'),
  getMenuLabels: call('menu:labels'),
  popupMenu: call('menu:popup'),

  readFile: call('fs:readFile'),
  writeFile: call('fs:writeFile'),
  modifiedTime: call('fs:modifiedTime'),
  readDir: call('fs:readDir'),
  create: call('fs:create'),
  rename: call('fs:rename'),
  trash: call('fs:trash'),
  listFiles: call('fs:listFiles'),
  reveal: call('fs:reveal'),
  onFilesChanged: on('fs:changed'),
  search: call('search:run'),
  listHistory: call('history:list'),
  readHistory: call('history:read'),

  git: {
    status: call('git:status'),
    init: call('git:init'),
    stage: call('git:stage'),
    unstage: call('git:unstage'),
    discard: call('git:discard'),
    commit: call('git:commit'),
    pull: call('git:pull'),
    push: call('git:push'),
    branches: call('git:branches'),
    switchBranch: call('git:switch'),
    log: call('git:log'),
    fileLog: call('git:fileLog'),
    diff: call('git:diff'),
    commitDiff: call('git:commitDiff'),
  },

  chat: {
    hasKey: call('chat:hasKey'),
    setKey: call('chat:setKey'),
    send: call('chat:send'),
    stop: call('chat:stop'),
    reset: call('chat:reset'),
    onDelta: on('chat:delta'),
  },

  picture: {
    exists: call('picture:exists'),
    hasCutout: call('picture:hasCutout'),
    choose: call('picture:choose'),
    reset: call('picture:reset'),
  },

  showAbout: call('app:about'),
  getSettings: call('settings:get'),
  updateSettings: call('settings:update'),
  getSettingsFile: call('settings:file'),
  onSettingsChanged: on('settings:changed'),

  openPage: call('run:openPage'),
  createTerminal: call('terminal:create'),
  writeTerminal: call('terminal:write'),
  resizeTerminal: call('terminal:resize'),
  killTerminal: call('terminal:kill'),
  onTerminalData: on('terminal:data'),
  onTerminalExit: on('terminal:exit'),
});
