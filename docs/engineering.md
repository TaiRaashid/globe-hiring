# Startup Orbit engineering walkthrough

## A two-minute product demo

1. Search for a startup hub and change the directory page size. Every matching company stays on the globe while the list renders a single page.
2. Open a company and zoom back out. The markers follow the camera and the company remains selected.
3. Open Jobs, choose Remote and Open to India, then select a result. In the browser Network panel, filter by `orbit_`. A page request fetches short listings. A separate detail request returns only the visible role’s qualifications, duties and skills.
4. Select another job while the first request is pending. The previous request is cancelled and its response cannot replace the new selection. Blocking the detail endpoint leaves the original job link available.

## Why the data takes two paths

The company directory has 315 records. Filtering that local snapshot keeps map movement independent of database latency. The 26 December 2026 jobs export was 44,919,979 bytes before compression. Including it in the app would make every globe visitor download job data. Instead, the [importer](../importer/import.mjs) validates records, stages a snapshot and publishes changes in a transaction. A stale import or an unexpected coverage drop aborts publication.

The [page query](../supabase/migrations/202612280001_orbit_jobs_page.sql) uses PostgreSQL full-text search, a deterministic verification-time and ID sort, and a one-row lookahead. A 25-result page requests at most 26 records. That avoids a separate count query. Offset pagination is easy to operate at this scale, but deep pages cost more and a refresh between requests can shift results. A cursor over verification time and ID is a reasonable next step if those issues appear.

The [detail endpoint](../supabase/migrations/202612280002_job_detail.sql) runs with the caller’s permissions. The same row policy hides expired, unpublished and stale jobs from both paths. The [detail adapter](../importer/detail.mjs) keeps only selected fields, drops contradictory experience ranges and deduplicates list items. The [detail view](../src/RoleInfo.tsx) labels automatic extraction and omits missing fields. Employer headquarters and role locations are separate.

## A rendering bug worth explaining

A marker on the far side of the globe could appear near Dakar during zoom. A projected screen point alone was insufficient. The [visibility check](../src/components/globe/visibility.ts) compares the location against the coordinate recovered from the projection, accounting for longitude wrapping. The [regression suite](../scripts/startup.test.mjs) includes Dakar, the date line, the local land layer and fallback renderer resolution.

## Reproduce the checks

From the repository root in PowerShell, run the following.

```powershell
npm ci
npm test
npm run lint
npm run build
```

With the original or refreshed collector export stored outside the public folder, run this optional local check. It requires no database credentials.

```powershell
node importer/report.mjs "D:\OrbitData\jobs.json"
```

The December 26 export contained 19,167 records from 295 employers. The report found 18,930 with some detail, including 18,275 with duties and 14,840 with required skills. These are snapshot coverage counts. They measure field presence. They do not establish extraction accuracy, ongoing availability or user engagement.

## Operating the snapshot

Apply migrations in filename order before publishing a refreshed export. Keep the database connection string in the importer environment only. A deployment does not refresh the jobs. Without a refresh, records age out 14 days after verification, or earlier if their expiry date passes. Compare the coverage report with the previous snapshot and inspect a sample of original postings before publishing.
