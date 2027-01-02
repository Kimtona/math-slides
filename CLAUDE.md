# MathSlides Development Instructions

Before starting substantial work on this repository, read:

- `docs/PROJECT_STATUS.md`: architecture, persistence model, important invariants, known legacy-data constraints.
- `HANDOFF.md`: state of the latest release, known limits, how to release.
- `CHANGELOG.md`: what changed in each version, and why 1.4.0 was never published.

The current version is 1.6.0, published and installed on 2027-01-02 (tag `v1.6.0` = `a35b07b`). No development is under way. **Each feature, each merge into `main`, each release and each change of the installed app needs its own approval by the user.** Start on a new branch from `main`.

- Backups and how to go back to 1.5.0: `HANDOFF.md`, "백업과 복원". Never delete or change `~/MathSlides-Backups` unless asked.
- Known limits: `HANDOFF.md` and, for users, the last chapter of `docs/USER_GUIDE.md`.
- Written down but not started, and not to be started without approval: Archive Manager, a choice of themes for the Slide Archive (`docs/PROJECT_STATUS.md`, "Planned after 1.6.0"), personalization (`docs/V2_PLAN.md`).

## Development rules

- Inspect only the code paths relevant to the requested task.
- Reuse existing architecture and patterns where possible.
- Avoid unrelated refactoring or redesign.
- Preserve existing behavior unless the task explicitly changes it.
- Run TypeScript checking (`npm run typecheck`) after implementation.
- Run the production build (`npm run build`).
- Run `npm test`.
- Add focused runtime validation when appropriate.
- A test that fails now and then may show a real bug. Look for the cause in the app before calling it a timing problem, and do not fix it by waiting longer.
- For persistence/lifecycle testing, use isolated temporary Electron `userData` profiles.
- Never use the user's real MathSlides data for destructive automated testing.
- Do not replace `/Applications/MathSlides.app` unless explicitly requested.
- Prefer one focused commit per completed feature.
- Do not amend an already approved checkpoint unless explicitly requested.
- Do not push unless explicitly requested.
- The app and `mslides` save files under one lock, `electron/fileLock.cjs`. Never write a second version of it.
- Real presentations are only read as copies, and never published without approval of each one.
- For significant UX/lifecycle features, prefer manual validation of the packaged app before creating the remote checkpoint.

## Testing discipline

Avoid excessive test execution during development.

- During implementation, prefer `npm run typecheck` and the smallest relevant focused test.
- Do not run the full `npm test` suite after every small change.
- Run `npm run build` when a meaningful implementation stage is complete, not after every edit.
- Run the full `npm test` suite at most once during final validation before a commit, unless the user explicitly asks otherwise.
- If the full suite fails, do not repeatedly rerun it. Investigate the failure and rerun only the failing or directly related focused test first. Rerun the full suite after a fix only when needed for final confidence.
- Do not create long-running polling, sampling, monitoring, retry, or repeated validation loops merely to verify that tests themselves are behaving.
- Prefer manual UI verification by the user for visual/interaction polish instead of repeatedly exercising the whole GUI suite.
- Before a merge the full CI has to pass on exactly the commit that is merged (`gh workflow run release.yml --ref <branch>`; see "CI" in `docs/DEVELOPMENT.md`). Merge by fast-forward, then it is not tested twice. Never try a failed test again to make it pass; only a part that got no machine may be started again.
- If sufficient validation has already been completed on the current tree, do not rerun tests merely because the work is being staged, committed, reorganized into commits, or pushed.
- Electron GUI tests run with hidden windows (`MATHSLIDES_TEST_HIDDEN`, set by `tests/electron-env.mjs`); set `MATHSLIDES_TEST_VISIBLE=1` to watch a run.
