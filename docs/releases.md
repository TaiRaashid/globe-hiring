# Shipping Startup Orbit from PowerShell

Your editor, Git, GitHub Actions, Cloudflare Pages and the test tools run independently of ChatGPT. You can write code yourself or use free chat suggestions. A green build only checks the cases we cover. Always review what changed.

## One-time setup

Use Node 24 LTS, Git for Windows, Python 3.11 or newer, Chrome or Edge and VS Code. GitHub CLI is optional for everyday work. Run commands from the web repository, never from the jobs collector.

```powershell
Set-Location H:\ORBIT\startup-orbit
git status --short
node --version
python --version
git --version
```

If status lists edits, commit them on their own branch or stash them before switching. While PR #12 is open, use `git fetch origin` and `git switch feat/orbit-discovery` to get the new tools. Once merged, start from main instead.

```powershell
git switch main
git pull --ff-only origin main
npm ci
npm run hooks:install
npm run check
```

The hook is opt-in per clone. It refuses to replace an existing hook path. Inspect your current hooks before combining them. To remove only this setup, confirm `git config --local --get core.hooksPath` is .githooks and run `git config --local --unset core.hooksPath`. Keep the GitHub rules.

If Python is installed in the collector environment, use `$env:ORBIT_PYTHON = "H:\ORBIT\startup-orbit-jobs\.venv\Scripts\python.exe"`. For a browser in a nonstandard location, set `$env:ORBIT_CHROME` to the full chrome.exe or msedge.exe path. The check uses isolated browser profiles, mocked job responses and an in-memory PostgreSQL instance. It does not publish jobs, run a scrape, send sign-in emails or deploy anything.

### Enforce the remote rules once

Check [GitHub rulesets](https://github.com/TaiRaashid/globe-hiring/settings/rules). A JSON file alone does not turn on protection. If Startup Orbit production is already enabled, only verify. Otherwise, as the repo owner, install GitHub CLI if needed with `winget install --id GitHub.cli -e`, reopen PowerShell and run from the repository root.

```powershell
gh auth login --hostname github.com --web
node scripts/protect-main.mjs --apply
node scripts/protect-main.mjs
```

The helper creates a new ruleset only if its name is absent. It requires a PR, resolved threads, an up-to-date branch and passing GitHub Actions verify and Cloudflare Pages checks on main. It blocks force pushes and deletion, including for the owner. No second reviewer is required for this solo project. It leaves existing rules in place. If the helper reports an existing rule without the expected checks, inspect it in Settings. The browser alternative is Settings → Rules → Rulesets → New ruleset → Import a ruleset. Choose .github/main-rules.json, review and activate. Confirm both required check names on a real PR.

## For each change

1. Start clean. Pick a new branch name for each change.

```powershell
Set-Location H:\ORBIT\startup-orbit
git switch main
git pull --ff-only origin main
git switch -c feat/job-label
code .
```

2. Ask a free chat for a small change with file paths and a test. Example prompt

> I use React, TypeScript, Vite and npm on Windows. Here is the relevant file and expected behavior. Give a minimal unified diff against this exact version, a regression test and manual checks. Explain new dependencies. Leave credentials, deployment, database permissions and existing tests intact.

Paste only relevant source files. Never paste .env, connection strings, credentials, user data or private exports. Review scripts, imports, package changes and URLs before running anything. Tests execute code on your PC. Use a disposable environment if you do not trust it.

3. Paste the edits in VS Code. For a patch saved outside the repository, use `git apply --check ..\change.patch` followed by `git apply ..\change.patch` only after the first command succeeds. If a patch fails, give the current file back to the chat instead of forcing it. For new packages use npm install and include both manifests. Run npm ci after pulling a changed lockfile.

```powershell
git status --short
git diff
npm run dev
```

Test the change in the browser and stop Vite with Ctrl+C. For the local Jobs view see README for the public Vite variables. Run `npm run check` to diagnose changes before committing if desired. The installed hook runs it on push automatically.

4. Stage the actual edited files. Replace the example paths below. Include new files explicitly.

```powershell
git add -- src/Jobs.tsx scripts/startup.test.mjs
git diff --cached --check
git diff --cached
git commit -m "Clarify the job location label"
git push -u origin HEAD
```

The hook rejects a dirty tree, a different commit than HEAD, or a direct main push. If a check fails, fix the first error, stage the corrected files, commit and push again. If a real secret was committed, remove it from every outgoing commit before pushing and rotate it. Do not use --no-verify or disable a failing test to make a build green.

5. Open the GitHub Compare & pull request banner or run `gh pr create --base main --fill`. Wait for both checks and open the Cloudflare branch preview linked in the PR. Check the changed feature, a phone layout, globe motion, Jobs, saved items and the appropriate error state. Use a trusted allowlisted preview for OAuth. A green preview does not prove live Google sign-in works.

6. After reviewing the diff and preview, choose Squash and merge. If GitHub requires an update, merge origin/main into your feature branch, resolve conflicts, then push and wait again. Cloudflare deploys main automatically. Never put a production database password in Actions or run the job publisher from a PR.

7. Watch [Actions](https://github.com/TaiRaashid/globe-hiring/actions) on main. The production job waits for release.json to match the merge SHA, then checks the app bundle, Privacy and Internships pages. It reports failure without rolling back automatically. For an independent check after deployment

```powershell
git switch main
git pull --ff-only origin main
node scripts/check-live.mjs (git rev-parse HEAD)
```

## Diagnose and maintain

| First failure | What to do |
| --- | --- |
| npm ci | Check Node 24 and package-lock.json. Regenerate with npm install only for intentional manifest changes. |
| Lint or TypeScript | Run npm run lint or npm run typecheck. Start at the first filename and line. |
| Data or routes | Run npm test and node scripts/collect.mjs check. Verify IDs, sources and the intended URL. |
| Database or pipeline | Run npm ci --prefix importer, node importer/test.mjs, node importer/saves.test.mjs and python -m unittest discover -s pipeline. Use a new forward migration for schema changes. |
| Audit | Inspect npm audit and npm audit --prefix importer. High or critical issues fail the check. Upgrade on a separate branch, then retest. Avoid forced major upgrades. |
| Browser | Check installed Chrome or Edge, then run node scripts/smoke.mjs against a jobs-enabled build. Check whether the user-visible behavior or the test expectation changed. |
| Cloudflare | Open Workers & Pages → startup-orbit → Deployments → build log. Keep main as production, npm run build as command, dist as output and Node 24. Check preview limits if a check stays pending. |
| Production | Match the deployed SHA with main and check Cloudflare first. Recheck after propagation. Verify real jobs, authentication and map tiles manually. |

GitHub runs on PRs, pushes to main, manual dispatch and Tuesdays at 03:20 UTC. Scheduled checks start when the workflow is on main. Cloudflare independently checks lint, fixtures, migrations, data and the production build. Browser tests and audits run locally and on Actions. Neither service needs an AI key. Usage counts toward provider quotas.

Each week inspect failed checks and the separate collector dashboard. Each month refresh locked dependencies in a small PR, review pinned Actions and test an expired job and account sign-out. Keep the verify job name stable. Add a regression test for every bug you fix. Keep credentials out of the repo and review workflow or hook changes before executing them.

For an urgent bad release, use Cloudflare Pages → Deployments → last known good production deployment → Rollback. Then create a fix branch from current main, run `git revert <squash-commit-sha>`, push and submit a PR. For a merge commit review its parents before using git revert -m 1. A Pages rollback does not reverse Supabase migrations or job imports.
