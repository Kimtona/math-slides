/**
 * Has exactly this commit already passed the full tests? Then a push to main need not repeat them. Used by the `plan` job of release.yml
 * (never for a release tag). The commit fixes the code, the tests, the lockfile and this workflow, so an equal SHA means equal conditions;
 * what a commit does not fix is asked here. Any doubt or error answers "run".
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const JOB = 'Full tests', WORKFLOW = '.github/workflows/release.yml', DAYS = 7;

/** Why this run is no proof for the commit ('' = it is one). `jobs` of the run. */
export function refusal(run, jobs, { sha, repo, id, now }) {
  if (run.head_sha !== sha) return 'another commit';
  if (String(run.id) === String(id)) return 'this run';
  if (run.path?.split('@')[0] !== WORKFLOW || run.repository?.full_name !== repo || run.head_repository?.full_name !== repo) return 'another workflow or repository';
  if (!['push', 'workflow_dispatch'].includes(run.event)) return `event ${run.event}`;
  if (run.run_attempt !== 1) return 'it was run again: something had failed the first time';
  if (!(now - Date.parse(run.created_at) < DAYS * 86400e3)) return `older than ${DAYS} days: the machines of GitHub may have changed`;
  const verdict = jobs.filter((j) => j.name === JOB);
  if (verdict.length !== 1 || verdict[0].conclusion !== 'success') return `"${JOB}" did not pass there`;
  return '';
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, GITHUB_RUN_ID: id, GH_TOKEN: token, GITHUB_API_URL: api = 'https://api.github.com' } = process.env;
  const get = async (p) => { const r = await fetch(`${api}/repos/${repo}/actions/${p}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } }); if (!r.ok) throw new Error(`GitHub answers ${r.status}`); return r.json(); };
  let proof = null;
  try {
    for (const run of (await get(`runs?head_sha=${sha}&per_page=50`)).workflow_runs) {
      const why = refusal(run, (await get(`runs/${run.id}/jobs?per_page=100`)).jobs, { sha, repo, id, now: Date.now() });
      console.log(`run ${run.id} (${run.event}, ${run.head_branch}): ${why || 'passed the full tests'}`);
      if (!why) { proof = run; break; }
    }
  } catch (e) { proof = null; console.log(`::warning::${e.message}: the full tests run`); }
  const text = proof ? `Full tests not repeated: ${sha} passed them in ${proof.html_url}` : `Full tests run: no earlier proof for ${sha}`;
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `tests=${proof ? 'reuse' : 'run'}\n`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
