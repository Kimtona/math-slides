const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  printToPDF: (suggestedName) => ipcRenderer.invoke('print-to-pdf', suggestedName),
  fetchText: (url) => ipcRenderer.invoke('fetch-text', url),
  // .mslides files opened through the OS. openReady() resolves with the requests queued before the renderer was ready.
  openReady: () => ipcRenderer.invoke('native-open-ready'),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_event, file) => cb(file)),
  // Only paths that were opened through the OS are writable.
  // `options.expected` = the version (sha) it may replace, `options.backup` = keep that version beside it.
  writeFile: (target, text, options) => ipcRenderer.invoke('native-write', target, text, options),
  statFile: (target) => ipcRenderer.invoke('native-stat', target),
  readFile: (target) => ipcRenderer.invoke('native-read', target),
  // User configuration file (config.txt in userData): read it, or create-if-missing and open it in the default editor.
  readConfig: () => ipcRenderer.invoke('config-read'),
  openConfig: (template) => ipcRenderer.invoke('config-open', template),
  // Settings: replaces the file if it still has the `expected` content (null = no file yet).
  writeConfig: (text, expected) => ipcRenderer.invoke('config-write', text, expected),
  // Menu accelerators (Cmd+, / Cmd+Shift+,) arrive as 'open' | 'reload'.
  onConfigCommand: (cb) => ipcRenderer.on('config-command', (_event, command) => cb(command)),
});
