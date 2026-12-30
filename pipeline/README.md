# Weekly employer review

Keep the two extracted collector ZIPs together outside the repo. Use the original Python environment (Python 3.10+ with its requirements installed) and Node on PATH. Back up the collector before the first refresh. Recheck updates local jobs, history and checkpoints in place. Never run two copies concurrently.

From the repository root in PowerShell, point the first line at the folder containing orbit_jobs.

```powershell
$collector = (Resolve-Path ..\startup-orbit-jobs).Path
$py = Join-Path $collector '.venv\Scripts\python.exe'
& $py -m unittest discover -s pipeline
& $py pipeline/weekly.py discover $collector
& $py pipeline/weekly.py audit $collector
```

Discover searches [Himalayas](https://himalayas.app/api) for startup and funding language in remote listings, up to five queries. It saves only pointers and review metadata. This source favors remote hiring and can include agencies or listed companies. Matching a keyword is weak evidence. No LLM or API key is required. Keep the attribution and link in each private report. Do not republish listings from this feed.

Review orbit-review/leads-YYYY-Www.json in the collector folder. UTC weeks start Monday. Preserve past files to prevent repeats. Rerunning fills remaining slots up to five, including rejected entries in that limit. Four is the target minimum, never a guarantee. HTTP challenges and rate limits stop discovery. Retry later after addressing the reported error.

1. Confirm the operating entity, private status, independence, headquarters and direct hiring page from primary sources. Check names and domain aliases against the directory. Reject agencies advertising for other employers.
2. Set status to approved only after filling website, careers and headquartersSource with verified HTTPS URLs. Use rejected for exclusions. The script checks URL syntax only.
3. Run the commands below. Review the generated data/review.json including coordinates, location precision and source evidence. Preserve the HQ evidence in the record sources. Only mark reviewed entries with decision approve. The existing publish command applies **all** approvals locally, so check the diff before committing.

```powershell
& $py pipeline/weekly.py seeds $collector
node scripts/collect.mjs collect "$collector\orbit-review\seeds.json"
# After manual review
node scripts/collect.mjs publish
node scripts/collect.mjs check
git diff -- src/companies.json
```

4. Append each approved new record to the private companies.new.json once with the same ID. Run the original collector from its folder with python -m orbit_jobs discover --company DOMAIN --url CAREERS_URL. Review the mapping and employer ownership before repeating with --save. Do a full refresh once website and collector IDs agree.

## First refresh and optional schedule

```powershell
& $py pipeline/weekly.py refresh $collector
# Install once in a stable checkout with this pipeline present
.\pipeline\install.ps1 -Collector $collector
Get-ScheduledTaskInfo -TaskName 'Startup Orbit weekly review'
# To remove later
# Unregister-ScheduledTask -TaskName 'Startup Orbit weekly review'
```

The Windows task runs weekly on Mondays at 09:00 local time under your user account. Sign in and keep the PC online. Missed starts are requested when available. The task runs weekly mode, combining discover and refresh. Refresh runs orbit_jobs recheck --resume then validate and audit. No spreadsheet or ZIP is needed. Audit alone reads an existing snapshot, checks timestamps and employer coverage and invokes the Node importer in dry-run mode.

Exit 0 means checks passed, 2 means inspect lead shortfall, feed errors or snapshot warnings, and 1 means failure. Inspect orbit-review/refresh.json, coverage.json, review.json and changes.json. A partial, blocked or missing board may make open jobs appear removed. Investigate each loss, retry and compare with the last published snapshot. The seven-day warning leaves time before the site's 14-day cutoff. The scheduled task never receives database credentials from this script and never publishes. Keep production import separate. Run audit after upgrading to recalculate the report without collecting again. The matching changes.json is required. Review missingByEmployer, missingAtFlaggedEmployers and confirmedClosed. Counts at flagged employers include all boards for that employer, so they do not establish the cause. The importer only unpublishes explicit confirmed-closed records with newer evidence. Other missing jobs keep their previous verification and can still age out. Never use an employer-only subset.
