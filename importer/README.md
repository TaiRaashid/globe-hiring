# Jobs preview

The globe loads its existing company data. The optional positions panel contacts Supabase only after a click. Keep the orbit schema private. Only the search RPC belongs in the exposed public schema. No service key is used by the browser.

## Test on Windows with Node 24

From the repository root in PowerShell

```powershell
npm ci --prefix importer
node importer/test.mjs
$jobs = 'F:\PROJ\startup-orbit-jobs\jobs.json'
node importer/import.mjs $jobs
node importer/test.mjs $jobs
```

The last command uses a disposable embedded PostgreSQL instance. It expects fresh, India-eligible remote roles in the full snapshot. Refresh with the collector before testing old data.

## Publish to a dedicated Supabase development project

1. Apply the jobs, pagination and detail migrations in supabase/migrations in timestamp order once via migrations or the SQL editor. Keep RLS enabled. No existing tables are replaced.
2. Review coverage.json, validation-report.json and changes.json. Use only a complete validated collector export. Missing listings retain their verification timestamps and expire normally. Only confirmed-closed records with evidence dated after verification unpublish a matching employer and job. Use jobs.json and changes.json from the same run. The importer rejects older snapshots, fewer than 80% fresh rows and drops over 20%. Small partial losses still need review. Keep a backup before each run.
3. Provide ORBIT_DATABASE_URL privately through a local secret manager using a direct or session pooler URI without query parameters. Use a trusted CA via NODE_EXTRA_CA_CERTS if necessary. Never put this value in Vite, git or chat.
4. Run `node importer/import.mjs $jobs --changes (Join-Path (Split-Path $jobs) changes.json) --publish` in the same shell. Each import is transactional. Run after each successful collector refresh. Use the collector's full jobs.json file, never an employer-only subset.
5. The feat/jobs-database Cloudflare preview uses the dedicated demo project and its public browser key via vite.config.ts. Other builds stay disabled unless both VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are set. Remove the preview define block before merging. Test a company with multiple pages and one without listings.

Search accepts q, employer (company domain), remote_only, india_only, kind (employment type) and zero-based page. The RPC returns at most 20 rows. Locations are vacancy text, independent of headquarters. Date-only deadlines are inclusive through the UTC day. Jobs expire after 14 days without re-verification. No accounts or private user information are stored. The public RPC permits automated reads. Evaluate abuse controls before enabling production.

## Rehearse before exporting again

Run `node importer/rehearse.mjs $collector` after audit and before orbit_jobs export. This reads state/last-release.json and its saved gzip snapshot and runs both imports in a disposable PGlite database. It compares prior expiry against the collector detection time and verifies missing records retain their old verification timestamps. No database credentials are used. The baseline represents the last collector export and may differ from production. Both snapshots must pass importer freshness checks. Retained counts include expired jobs hidden by the public policy.
