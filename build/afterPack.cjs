/**
 * Puts the command `mslides` into the app for macOS (docs/PROJECT_STATUS.md, "The command inside the app"):
 *
 *   Contents/Helpers/<name> Engine.app   an app of its own, with the frameworks of Electron and the command. It has another identifier,
 *                                        no file types and no place in the Dock, so macOS never takes it for the editor.
 *   Contents/Frameworks/*.framework      links to the frameworks in there: Electron is in the bundle once.
 *   Contents/Resources/bin/mslides       starts the command. Nothing else has to be installed.
 *
 * It runs before the signing. electron-builder then signs from the inside out: the frameworks, the engine app, the app.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const launcher = (engine) => `#!/bin/sh
# mslides, the command of MathSlides: reads, makes and edits .mslides decks. Start with: mslides docs
self=$(/usr/bin/readlink -f "$0") || exit 1
engine="\${self%/Resources/bin/mslides}/Helpers/${engine}.app/Contents"
if [ ! -x "$engine/MacOS/${engine}" ]; then
  echo "mslides: the engine is missing beside $self. Install MathSlides again; do not copy this file, link to it." >&2
  exit 1
fi
unset MSLIDES_ELECTRON NODE_OPTIONS
ELECTRON_RUN_AS_NODE=1 exec "$engine/MacOS/${engine}" "$engine/Resources/mslides/mslides.mjs" "$@"
`;

exports.default = async ({ appOutDir, packager, electronPlatformName }) => {
  if (electronPlatformName !== 'darwin') return;
  const name = packager.appInfo.productFilename, engine = `${name} Engine`;
  const app = path.join(appOutDir, `${name}.app/Contents`), inner = path.join(app, 'Helpers', `${engine}.app/Contents`);
  for (const dir of ['MacOS', 'Frameworks', 'Resources/app']) fs.mkdirSync(path.join(inner, dir), { recursive: true });
  fs.copyFileSync(path.join(app, 'MacOS', name), path.join(inner, 'MacOS', engine));
  for (const entry of fs.readdirSync(path.join(app, 'Frameworks'))) {
    const from = path.join(app, 'Frameworks', entry), to = path.join(inner, 'Frameworks', entry);
    if (entry.endsWith('.app')) fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true }); // the small helpers have to be beside each program
    else { fs.renameSync(from, to); fs.symlinkSync(`../Helpers/${engine}.app/Contents/Frameworks/${entry}`, from); }
  }
  fs.renameSync(path.join(app, 'Resources/mslides'), path.join(inner, 'Resources/mslides'));
  fs.copyFileSync(path.join(__dirname, 'engine/start.cjs'), path.join(inner, 'Resources/app/start.cjs'));
  fs.writeFileSync(path.join(inner, 'Resources/app/package.json'), '{"name":"mslides-engine","main":"start.cjs"}\n');

  const plist = path.join(inner, 'Info.plist'), set = (...args) => execFileSync('/usr/bin/plutil', [...args, plist]);
  fs.copyFileSync(path.join(app, 'Info.plist'), plist);
  const keys = Object.keys(JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist], { encoding: 'utf8' })));
  for (const key of ['CFBundleDocumentTypes', 'UTExportedTypeDeclarations', 'CFBundleURLTypes', 'CFBundleIconFile', 'ElectronAsarIntegrity']) if (keys.includes(key)) set('-remove', key);
  // CFBundleName stays the name of the app: Electron looks for its helpers by it.
  for (const [key, value] of [['CFBundleIdentifier', `${packager.appInfo.id}.engine`], ['CFBundleExecutable', engine], ['CFBundleDisplayName', engine]]) set('-replace', key, '-string', value);
  set('-replace', 'LSUIElement', '-bool', 'true');

  fs.mkdirSync(path.join(app, 'Resources/bin'), { recursive: true });
  fs.writeFileSync(path.join(app, 'Resources/bin/mslides'), launcher(engine), { mode: 0o755 });
};
