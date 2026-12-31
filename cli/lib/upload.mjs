import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { MslidesError } from './errors.mjs';
import { checkPublic, versionOf } from './site.mjs';
import { tempDir } from './temp.mjs';

/**
 * The only code of mslides that sends anything out. public/ becomes one commit without a history, so nothing that was taken down stays
 * readable in an older commit of the branch. The author of the commit is "mslides": the name and address of the user are not in it.
 * Without the right `confirm` nothing is sent; the answer says what would change.
 */
export function upload(dir, site, confirm) {
  if (!site.remote) throw new MslidesError('no-remote', 'the archive has no place online yet', 'mslides site set --remote <git address> --url <web address>');
  if (!site.url) throw new MslidesError('no-url', 'the web address of the archive is not set', 'mslides site set --url https://… (it is needed for previews of links)');
  checkPublic(dir, site);
  const temp = tempDir('mslides-push'), repo = path.join(temp.dir, 'git'), ref = `refs/heads/${site.branch}`;
  const env = { ...process.env, GIT_DIR: repo, GIT_WORK_TREE: path.join(dir, 'public'), GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' };
  for (const k of ['GIT_INDEX_FILE', 'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR', 'GIT_NAMESPACE']) delete env[k];
  const run = (args, input) => spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', '-c', 'push.gpgsign=false', '-c', 'user.name=mslides', '-c', 'user.email=mslides@localhost', ...args], { env, input, encoding: 'utf8', maxBuffer: 1 << 28 });
  const git = (args, input) => { const p = run(args, input); if (p.error || p.status !== 0) throw new MslidesError('git-failed', `git ${args[0]} did not work: ${(p.error?.message ?? p.stderr).trim().split('\n').slice(-3).join(' ')}`, 'Nothing online was changed. Check the address, the connection and that git can sign in.'); return p.stdout.trim(); };
  try {
    git(['init', '-q']);
    const old = git(['ls-remote', site.remote, ref]).split(/\s/)[0];
    if (old) {
      git(['fetch', '-q', '--depth=1', site.remote, `+${ref}:refs/online`]);
      const p = run(['show', 'refs/online:site.json']);
      let id;
      try { id = JSON.parse(p.stdout).id; } catch { /* not an archive */ }
      if (id !== site.id) throw new MslidesError('not-this-site', `the branch "${site.branch}" at ${site.remote} holds something other than this archive`, 'Its content would be lost. Use an empty repository, or a --branch of its own.');
    }
    git(['add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], Object.keys(site.files).join('\0'));
    const tree = git(['write-tree']), lines = old ? git(['-c', 'core.quotePath=false', 'diff-tree', '-r', '--no-renames', '--name-status', 'refs/online^{tree}', tree]).split('\n').filter(Boolean).map((l) => l.split('\t')) : Object.keys(site.files).map((f) => ['A', f]);
    const online = new Set(old ? git(['ls-tree', '-d', '--name-only', 'refs/online']).split('\n') : []), touched = new Set(lines.map(([, f]) => f.split('/')[0])), slugs = new Set(site.decks.map((d) => d.slug)), parts = new Set(['ui', 'r', 'fonts', 'assets']);
    const plan = {
      add: site.decks.filter((d) => !online.has(d.slug)).map((d) => d.slug), update: site.decks.filter((d) => online.has(d.slug) && touched.has(d.slug)).map((d) => d.slug),
      remove: [...online].filter((s) => s && !slugs.has(s) && !parts.has(s)), files: { added: lines.filter(([k]) => k === 'A').length, changed: lines.filter(([k]) => k === 'M').length, removed: lines.filter(([k]) => k === 'D').length },
    };
    const version = versionOf(site.files), to = { remote: site.remote, branch: site.branch, url: site.url };
    if (!lines.length) return { sent: false, same: true, version, to, plan };
    if (confirm === undefined) return { sent: false, version, to, plan };
    if (confirm !== version) throw new MslidesError('other-version', `version ${confirm} was confirmed, but the archive is now ${version}`, 'Look at what would change (mslides site push) and confirm that version.');
    const commit = git(['commit-tree', tree, '-m', 'Slides']);
    git(['push', '-q', `--force-with-lease=${ref}:${old}`, site.remote, `${commit}:${ref}`]);
    return { sent: true, version, to, plan };
  } finally { temp.remove(); }
}
