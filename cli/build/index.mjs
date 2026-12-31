/**
 * npm run cli:build   builds dist-cli: a folder that runs on its own. Its only dependency is Electron, and the app
 *                     brings that along: build/afterPack.cjs puts the folder into it. The app build (dist) is not involved.
 * npm run cli:data    also writes what is generated from the code of the app: cli/data and docs/ai/LAYOUTS.md.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { engine } from '../lib/engine.mjs';
import { layoutsDoc } from './layouts-doc.mjs';
import { makeSchema } from './schema.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..'), at = (...p) => path.join(root, ...p);
rmSync(at('dist-cli'), { recursive: true, force: true }); // it goes into the app as a whole: nothing old may stay in it
const pretty = (x) => `${JSON.stringify(x, null, 1)}\n`;

await build({ configFile: at('cli/engine/vite.config.ts'), logLevel: 'warn' });
if (process.argv.includes('--data')) {
  mkdirSync(at('cli/data'), { recursive: true });
  const layouts = await engine('layouts');
  writeFileSync(at('cli/data/mslides.schema.json'), pretty(makeSchema(root)));
  writeFileSync(at('cli/data/layouts.json'), pretty(layouts));
  writeFileSync(at('docs/ai/LAYOUTS.md'), layoutsDoc(layouts));
}
for (const p of ['mslides.mjs', 'engine.cjs', 'lib', 'data', 'site']) cpSync(at('cli', p), at('dist-cli', p), { recursive: true });
cpSync(at('electron/fileLock.cjs'), at('dist-cli/lib/fileLock.cjs')); // instead of the reference to it
cpSync(at('docs/ai'), at('dist-cli/docs'), { recursive: true });
const { version, license, devDependencies, dependencies } = JSON.parse(readFileSync(at('package.json'), 'utf8'));
writeFileSync(at('dist-cli/package.json'), pretty({
  name: 'mslides', version, private: true, description: 'Read, make and edit MathSlides decks from the command line', ...(license ? { license } : {}),
  type: 'module', bin: { mslides: './mslides.mjs' }, engines: { node: '>=22' }, dependencies: { electron: (devDependencies?.electron ?? dependencies?.electron) },
}));
console.log('dist-cli is ready: node dist-cli/mslides.mjs help');
