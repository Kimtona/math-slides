const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('native', {
  printToPDF: (suggestedName) => ipcRenderer.invoke('print-to-pdf', suggestedName),
  fetchText: (url) => ipcRenderer.invoke('fetch-text', url),
  // .mslides files opened through the OS. openReady() resolves with the requests queued before the renderer was ready.
  openReady: () => ipcRenderer.invoke('native-open-ready'),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_event, file) => cb(file)),
  // The dialogs for .mslides files. They answer with the path, so that every save goes through writeFile, its lock and its comparison.
  ...(process.argv.includes('--without-file-dialogs') ? {} : {
    chooseOpen: () => ipcRenderer.invoke('native-choose-open'),
    chooseSave: (suggestedName, current) => ipcRenderer.invoke('native-choose-save', suggestedName, current),
  }),
  // Only paths that were opened through the OS or chosen in these dialogs are writable.
  // `options.expected` = the version (sha) it may replace, null = none; `options.backup` = keep that version beside it.
  writeFile: (target, text, options) => ipcRenderer.invoke('native-write', target, text, options),
  statFile: (target) => ipcRenderer.invoke('native-stat', target),
  readFile: (target) => ipcRenderer.invoke('native-read', target),
  // User configuration file (config.txt in userData): read it, or create-if-missing and open it in the default editor.
  readConfig: () => ipcRenderer.invoke('config-read'),
  openConfig: (template) => ipcRenderer.invoke('config-open', template),
  // Settings: replaces the file if it still has the `expected` content (null = no file yet).
  writeConfig: (text, expected) => ipcRenderer.invoke('config-write', text, expected),
  // Publishing (electron/publish.cjs): fixed actions, never a command. `onPublishJob` tells how the publication under way goes on.
  publish: (action, input) => ipcRenderer.invoke('publish', action, input),
  onPublishJob: (cb) => ipcRenderer.on('publish-job', (_event, job) => cb(job)),
  // Menu accelerators (Cmd+, / Cmd+Shift+,) arrive as 'open' | 'reload'.
  onConfigCommand: (cb) => ipcRenderer.on('config-command', (_event, command) => cb(command)),
});
