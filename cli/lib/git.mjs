import { spawn, spawnSync } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import path from 'node:path';
import { MslidesError } from './errors.mjs';
import { redact } from './privacy.mjs';
import { tempDir } from './temp.mjs';

/** git signs in by itself, the way it is set up on this computer. mslides never asks for, sees or keeps a password or token. */
const QUIET = ['GIT_INDEX_FILE', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_AUTHOR_DATE', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_COMMITTER_DATE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PUSH_OPTION_COUNT'];
const SETUP = ['core.hooksPath=/dev/null', 'core.autocrlf=false', 'core.fsmonitor=false', 'commit.gpgsign=false', 'push.gpgsign=false', 'push.followTags=false', 'push.recurseSubmodules=no', 'user.name=mslides', 'user.email=mslides@localhost',
  'http.lowSpeedLimit=100', 'http.lowSpeedTime=30'].flatMap((c) => ['-c', c]);
export const MINUTE = 60_000;

/** The git of macOS is a stand-in that opens a window for installing the developer tools when they are missing. So that is looked up first. */
export function findGit() {
  const found = (process.env.PATH ?? '').split(path.delimiter).map((d) => path.join(d, process.platform === 'win32' ? 'git.exe' : 'git')).find((f) => { try { accessSync(f, constants.X_OK); return path.isAbsolute(f); } catch { return false; } });
  if (!found || (process.platform === 'darwin' && found === '/usr/bin/git' && spawnSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore' }).status !== 0)) {
    throw new MslidesError('no-git', 'git is not installed', process.platform === 'darwin' ? 'Install the command line tools of Apple once: xcode-select --install' : 'Install git: https://git-scm.com');
  }
  return found;
}

const WHY = [
  ['online-changed', /stale info|fetch first|non-fast-forward|cannot lock ref|failed to update ref|reference already exists/i],
  ['server-refused', /protected branch|GH0\d\d|hook declined|rule violations|push declined|unpacker error|insufficient permission for adding/i],
  ['no-access', /Authentication failed|could not read (?:Username|Password)|Permission (?:to .* )?denied|denied to|returned error: 40[13]|Host key verification failed|terminal prompts disabled/i],
  ['not-found', /Repository not found|returned error: 404|does not appear to be a git repository|No such file or directory/i],
  ['offline', /Could not resolve host|Failed to connect|Could(?:n't| not) connect|timed out|unexpected disconnect|hung up|RPC failed|early EOF|Operation too slow|Connection (?:reset|refused|closed)|Empty reply|network is (?:down|unreachable)|unable to access/i],
];
const FIX = {
  'online-changed': 'Something else was uploaded there meanwhile.',
  'server-refused': 'The server does not take this upload. Look at the rules of the branch in the settings of the repository.',
  'no-access': 'git could not sign in, or this account may not write there. Sign in with git once (for GitHub: gh auth login), then try again.',
  'not-found': 'Check the address of the repository (mslides site set --remote …) and that this account may see it.',
  offline: 'Check the connection and try again.',
  'git-failed': 'Check the address, the connection and that git can sign in.',
};
/** A failed call as an error with a fixed code. */
export function gitError({ command, text, late }) {
  const code = late ? 'offline' : WHY.find(([, re]) => re.test(text))?.[0] ?? 'git-failed', said = redact(text).trim().split('\n').filter((l) => !/^(?:hint:|To |remote:\s*$)/.test(l)).slice(-3).join(' ').slice(0, 400);
  return new MslidesError(code, `git ${command} did not work: ${late ? 'no answer in time' : said || 'no reason given'}`, FIX[code]);
}

/** A repository in a temporary folder, with public/ of the archive as its files. It is gone afterwards, also after Ctrl+C. */
export function workshop(tree) {
  const program = findGit();
  let child;
  const temp = tempDir('mslides-push', () => child?.kill('SIGKILL')), env = { ...process.env, GIT_DIR: path.join(temp.dir, 'git'), GIT_WORK_TREE: tree, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' };
  for (const k of Object.keys(env)) if (QUIET.includes(k) || /^GIT_(?:TRACE|CURL_VERBOSE)/.test(k)) delete env[k]; // traces contain how git signs in
  const run = (args, { input, limit = 5 * MINUTE } = {}) => new Promise((resolve) => {
    const c = child = spawn(program, [...SETUP, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] }), out = [];
    let err = '', late = false, done = false;
    const timer = setTimeout(() => { late = true; c.kill('SIGKILL'); end(null); }, limit);
    const end = (status) => { if (done) return; done = true; clearTimeout(timer); child = null; c.stdout.destroy(); c.stderr.destroy(); resolve({ ok: status === 0 && !late, out: Buffer.concat(out).toString('utf8').trim(), command: args.find((a) => /^[a-z-]+$/.test(a)), text: err, late }); };
    c.stdout.on('data', (d) => out.push(d)); c.stderr.on('data', (d) => { err = (err + d).slice(-8000); });
    c.on('error', (e) => { err += e.message; end(-1); }); c.on('close', end);
    c.stdin.on('error', () => {}); c.stdin.end(input);
  });
  return { run, git: async (args, options) => { const r = await run(args, options); if (!r.ok) throw gitError(r); return r.out; }, remove: () => temp.remove() };
}
