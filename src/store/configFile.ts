import { configTemplate, DEFAULT_CONFIG, describeConfigErrors, getConfig, hasOldSizes, parseConfig, setConfig, withSizeSettings, type Config, type SizeSettings } from '../model/config';
import { flash, isUntouched, startOver } from './persistence';

/**
 * Renderer side of the user configuration file (`config.txt` in Electron's userData folder; see electron/main.cjs).
 * The file is the only source of truth, also for the Settings popover, which edits its text sizes. It is read at startup and on an explicit reload, parsed as a whole, and only a
 * fully valid result replaces the in-memory config (model/config.ts). Nothing here touches a presentation, its undo
 * history or autosave; only one that is still empty and untouched starts over with the new defaults. Browser-only runs have no file: the
 * built-in defaults stay in effect and the shortcuts do nothing.
 */

function apply(next: Config) {
  const fresh = isUntouched(), before = JSON.stringify(getConfig());
  setConfig(next);
  if (fresh && JSON.stringify(getConfig()) !== before) startOver();
}

interface ConfigRead { path: string; text: string | null; error?: string }

const read = (): Promise<ConfigRead | null> => (window.native?.readConfig ? window.native.readConfig() : Promise.resolve(null));

/**
 * Startup: apply a valid config.txt before anything is created. A missing file means defaults; an unreadable or invalid
 * one also means defaults, with a warning (the file itself is left exactly as it is).
 */
export async function loadConfig() {
  let r: ConfigRead | null = null;
  try { r = await read(); } catch (e) { console.error('config read failed', e); }
  if (!r) return;
  if (r.error) return void flash(`Could not read config.txt: ${r.error} — using built-in defaults`, 5000);
  if (r.text === null) return;
  const parsed = parseConfig(r.text);
  if (parsed.ok) setConfig(parsed.config);
  else flash(`${describeConfigErrors(parsed.errors)} — using built-in defaults`, 5000);
}

/** Cmd+Shift+, : re-read the file; a valid one replaces the active config, anything else keeps the previous one. */
export async function reloadConfig() {
  let r: ConfigRead | null = null;
  try { r = await read(); } catch (e) { return void flash(`Could not read config.txt: ${String(e)}`, 5000); }
  if (!r) return;
  if (r.error) return void flash(`Could not read config.txt: ${r.error}`, 5000);
  if (r.text === null) { apply({ ...DEFAULT_CONFIG }); return void flash('No config.txt — built-in defaults restored'); }
  const parsed = parseConfig(r.text);
  if (!parsed.ok) return void flash(describeConfigErrors(parsed.errors), 6000);
  apply(parsed.config);
  flash('Configuration reloaded');
}

/** Settings: writes these sizes into the file (everything else in it stays) and applies it. False = nothing was changed. */
export function saveSizes(sizes: Partial<SizeSettings>): Promise<boolean> {
  const run = saving.then(() => writeSizes(sizes));
  saving = run;
  return run;
}
/** One at a time: each save starts from the file the previous one left. */
let saving: Promise<unknown> = Promise.resolve();
async function writeSizes(sizes: Partial<SizeSettings>): Promise<boolean> {
  const write = window.native?.writeConfig;
  if (!write) { flash('설정은 MathSlides 앱에서 저장할 수 있습니다'); return false; }
  try {
    const r = await read();
    if (!r || r.error) { flash(`config.txt를 읽지 못했습니다: ${r?.error ?? ''}`, 5000); return false; }
    const text = withSizeSettings(r.text, sizes);
    if (text === null) { const p = parseConfig(r.text!); flash(`config.txt에 오류가 있어 저장하지 않았습니다. ${p.ok ? '' : describeConfigErrors(p.errors)}`, 6000); return false; }
    const parsed = parseConfig(text);
    if (!parsed.ok) { flash(`설정을 저장하지 못했습니다: ${describeConfigErrors(parsed.errors)}`, 5000); return false; }
    const w = await write(text, r.text);
    if (!w.ok) { flash(`설정을 저장하지 못했습니다: ${w.error}`, 5000); return false; }
    apply(parsed.config);
    return true;
  } catch (e) { flash(`설정을 저장하지 못했습니다: ${String(e)}`, 5000); return false; }
}
export const resetSizes = () => { const { heading1, heading2, heading3, bodySize, captionSize } = DEFAULT_CONFIG; return saveSizes({ heading1, heading2, heading3, bodySize, captionSize }); };

/** A file from before 1.4 may still show the built-in sizes of that time: bring those lines up to date before the user reads it. Any other file is left alone. */
async function updateOldFile() {
  const r = await read();
  if (!r?.text || r.error || !hasOldSizes(r.text)) return;
  const text = withSizeSettings(r.text);
  if (text !== null && text !== r.text) await window.native?.writeConfig?.(text, r.text);
}

/** Cmd+, : create config.txt from the commented template if it does not exist (never overwriting it), then open it in the default editor. */
export async function openConfig() {
  if (!window.native?.openConfig) return;
  try {
    await updateOldFile();
    const r = await window.native.openConfig(configTemplate());
    if (!r.ok) flash(`Could not open config.txt (${r.error ?? 'unknown error'}) — it is at ${r.path}`, 6000);
    else if (r.created) flash('Created config.txt');
  } catch (e) {
    flash(`Could not open config.txt: ${String(e)}`, 6000);
  }
}

// The menu accelerator and the renderer key fallback can both fire for one key press: run each command once per burst.
const lastRun: Record<string, number> = {};
export function runConfigCommand(command: string) {
  if (command !== 'open' && command !== 'reload') return;
  const now = Date.now();
  if (now - (lastRun[command] ?? -Infinity) < 400) return;
  lastRun[command] = now;
  void (command === 'open' ? openConfig() : reloadConfig());
}

const isMac = /Mac/i.test(navigator.platform);
/**
 * Fallback for the menu accelerators: `code` is layout-independent, unlike `key` (Shift+, is "<" on some layouts).
 * Only in the desktop app — in a browser these keys keep their normal meaning.
 */
export function configShortcut(e: KeyboardEvent): 'open' | 'reload' | null {
  if (!window.native?.openConfig || e.code !== 'Comma' || e.altKey) return null;
  if (!(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return null;
  return e.shiftKey ? 'reload' : 'open';
}

/** Subscribe to the Electron menu items (Open Configuration… / Reload Configuration). */
export function startConfigCommands() {
  window.native?.onConfigCommand?.(runConfigCommand);
}
