/** How the tests call `mslides`: from the source, or, with MSLIDES_COMMAND, the one inside of a packaged app. That one gets no Node.js:
 * nothing of the environment of the developer reaches it, and the PATH has only what macOS brings along. */
import path from 'node:path';

const given = process.env.MSLIDES_COMMAND;
const [program, ...before] = given ? [given] : [process.execPath, path.join(import.meta.dirname, '../cli/mslides.mjs')];
/** For spawn and its relatives: spawn(...mslides('show', file), options) */
export const mslides = (...args) => [program, [...before, ...args]];
export const mslidesEnv = (extra = {}) => ({ ...(given ? { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } : process.env), ...extra });
