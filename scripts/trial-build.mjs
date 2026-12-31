/**
 * Builds "MathSlides Trial": the same app under another name, identifier and data folder, for trying the first start of a downloaded build
 * beside an installed MathSlides. It opens `.mstrial` files from the Finder instead of `.mslides`, so the installed app keeps its files.
 *   npm run build && npm run cli:build && node scripts/trial-build.mjs     -> release/trial/MathSlides-Trial-<version>-arm64.dmg
 * `node scripts/trial-build.mjs B` makes another one, "MathSlides Trial B" in release/trial-b (.mstrialb): macOS remembers an approval, so a
 * second thing to try with an app that was never approved needs an app of its own.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), letter = process.argv[2] ?? '', small = letter.toLowerCase(), dash = small && `-${small}`, name = ['MathSlides Trial', letter].filter(Boolean).join(' '), folder = `release/trial${dash}`;
if (!/^[A-Z]?$/.test(letter)) throw new Error('one capital letter, or nothing');
const out = path.join(root, folder), source = path.join(out, 'electron');
const { build } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, 'electron'), source, { recursive: true });
const main = path.join(source, 'main.cjs'), text = fs.readFileSync(main, 'utf8'), rule = 'const MSLIDES = /\\.mslides$/i;';
if (text.split(rule).length !== 2) throw new Error('electron/main.cjs: the rule for file names has changed');
fs.writeFileSync(main, text.replace(rule, 'const MSLIDES = /\\.(mslides|mstrial' + small + ')$/i;'));

const type = structuredClone(build.mac.extendInfo.UTExportedTypeDeclarations[0]);
Object.assign(type, { UTTypeIdentifier: `com.mathslides.trial${small}.presentation`, UTTypeDescription: `${name} presentation`, UTTypeTagSpecification: { 'public.filename-extension': [`mstrial${small}`] } });
const config = {
  ...build, appId: `com.mathslides.trial${small}`, productName: name, extraMetadata: { name: `math-slides-trial${dash}` },
  directories: { ...build.directories, output: folder }, artifactName: `${name.replaceAll(' ', '-')}-\${version}-\${arch}.\${ext}`,
  files: ['dist/**', 'package.json', '!node_modules/**', { from: `${folder}/electron`, to: 'electron' }],
  mac: { ...build.mac, extendInfo: { UTExportedTypeDeclarations: [type] } },
  fileAssociations: [{ ...build.fileAssociations[0], ext: `mstrial${small}`, name: `${name} presentation`, description: `${name} presentation` }],
};
const file = path.join(out, 'config.json');
fs.writeFileSync(file, JSON.stringify(config, null, 1));
const { status } = spawnSync('npx', ['--no-install', 'electron-builder', '--mac', 'dmg', '--arm64', '--publish', 'never', '--config', file], { cwd: root, stdio: 'inherit' });
process.exit(status ?? 1);
