# Startup Orbit

[Start here — PowerShell, CI/CD and rollback](docs/releases.md)

[Explore the live globe](https://startup-orbit.pages.dev/)

Explore 315 technology companies across 66 countries. Rotate the globe, zoom into regional clusters, open a city list, or search the directory by name, location or industry. Each profile shows its evidence and review date.

The directory, Jobs list and company openings each offer 25, 50 or 100 rows per page. New filters and page sizes start at page one. The globe always shows the entire filtered result set. On desktop, collapse the directory to enlarge the globe, or choose **Hide results** while reading a role. On phones, tap the directory handle or **All results**.

[Engineering walkthrough and reproducible checks](docs/engineering.md)

[Accounts and saved items setup](docs/accounts.md)

[Sharing, Google branding and launch checks](docs/discovery.md)

## Jobs

Cloudflare Pages enables **Jobs** on production and previews. Other builds keep the standalone directory unless both `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are set at build time. Use only a publishable key. For a local preview, put these public values in `.env.local` and restart Vite.

The Jobs view searches title, company, location and skills through `orbit_jobs_page`. Apply `supabase/migrations/202612280001_orbit_jobs_page.sql` after the original jobs migration. Also apply `supabase/migrations/202612280002_job_detail.sql` before using the current importer. The page function requests one extra row to detect the last page and keeps the original access policy. The original search function remains available for older clients. Remote and Open to India can be combined with an employment type. The map opens the employer headquarters, which may differ from the advertised work location. Check eligibility and availability on the linked listing before applying.

The database policy hides expired roles and records verified more than 14 days ago. Refresh the snapshot before that window closes. Application builds do not refresh the database.

To smoke-test the preview, open Jobs, search for engineer, select Remote and Open to India, load another page and open a role. Check the original listing and headquarters link. Return to Jobs and verify that filters persist. On a phone, use All results to return to the list.

## Run on Windows

Use Node.js 22.14.0 or 24 and npm. Run from the project root in PowerShell.

```powershell
npm ci
npm run dev
```

Open the local URL Vite prints. Build and serve the production bundle locally with the following commands.

```powershell
npm test
npm run lint
npm run typecheck
npm run build
npm run preview
```

## Architecture

A single Vite application serves static assets. React filters the same local records for both views. MapLibre renders a globe from bundled Natural Earth boundaries. The overview stays underneath network-loaded OpenStreetMap tiles at higher zoom. If WebGL2 is unavailable, the app draws the same geography with D3 and Canvas and uses Leaflet for streets. Street detail needs network access. The map stays bright in both interface themes. A city cluster opens the matching directory. Markers indicate approximate centers even when the profile lists a full address.

- `src/App.tsx` owns search, filters, the directory and details.
- `src/components/globe/Globe.tsx` is the reusable map entry point. Pass filtered companies, the selected company, city, reset revision and a selection callback as defined in `types.ts`.
- `MapLibreGlobe.tsx` loads a bundled worker and reveals the globe once the local country data is ready. If WebGL fails, the context is lost, or startup stalls for 6.5 seconds, `CanvasGlobe.tsx` handles the session. Both renderers use the same marker, control and geography modules.
- `src/company.ts` describes display fields. `src/companies.json` is the published snapshot.
- `scripts/collect.mjs` handles candidate collection, geocoding and publication. `scripts/data.mjs` implements extraction, matching and validation.

For the standalone company directory, local search is sufficient. No API server, database, authentication, job pipeline, service worker or monorepo is required. The migration does not run SQL or touch backups. Keep the original Git branch for historical code.

## Data and attribution

Reviewed 24 December 2026. The workbook's real-company sheet supplied 40 candidates. See [rows 1–20](data/india-review.md) and [rows 21–40](data/india2-review.md) for the decisions. All fictional rows, hiring claims, demo jobs and approximate financial metrics were discarded.

Of the original 156 companies, 134 records match private entries in [Dealroom country tables](https://dealroom.co/unicorns/united-states/) and the [Crunchbase Unicorn Board](https://news.crunchbase.com/unicorn-company-list/). These sources favor later-stage companies. Private listings can lag acquisitions or IPOs. They are evidence of status, not a guarantee of independent ownership. City-only HQ entries are deliberate. Headquarters can differ from registered or founding locations. Profile sources identify each record's evidence. Recheck status before updates, especially pending IPOs. Do not infer an exact office from a pin.

The December 26, 2026 expansion adds 159 company profiles from a separately supplied jobs collection. All 159 use approximate city coordinates. The collector reports private status. The structural checks do not independently confirm current ownership. Job postings and collector state stay outside the frontend.

International city coordinates adapted from [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Globe boundaries from [Natural Earth](https://www.naturalearthdata.com/) via world-atlas. Company logos belong to their respective owners. Confirm provider terms before changing distribution or scaling traffic.

## Add or refresh companies

1. Edit `data/seeds.json` with trusted public HTTPS sites. Example input for refreshing a published record follows. Omit refresh for new companies. Supply known city and country if available.

   ```json
   [{"name":"Postman","website":"https://www.postman.com","refresh":true}]
   ```

2. Run `node scripts/collect.mjs collect`. The collector reads organization JSON-LD, description metadata and address tags, then follows at most one same-origin contact link. Review the local, Git-ignored `data/review.json`. Progress is saved per candidate. Remove a queue entry to retry it. Skip challenges and restricted pages. A contact or legal address is only a candidate. Confirm headquarters and active, independent, unlisted status using current sources. Add the URLs to sources.
3. Fill missing city, country and address. City plus country is sufficient for city precision. Run `node scripts/collect.mjs geocode`. Matching cities reuse existing coordinates. For new cities or a street lookup, optionally set GEOAPIFY_KEY in your shell using a private environment variable. Set streetLookup to true before geocoding a fresh record to bypass city reuse. The script sends the public address to [Geoapify](https://www.geoapify.com/), rejects conflicting or ambiguous matches and stores results for review. Never put the key in Vite variables, Git or source URLs. Without a key, enter sourced coordinates manually for unfamiliar places.
4. Compare the candidate against an existing record. Check longitude and latitude, address, precision, description, industry and all links. Remove unsupported optional fields. Set status to active-private, verified to the actual review date in YYYY-MM-DD format, and decision outside record to approve. Leave uncertain records in review. A refresh replaces the complete matching record, so preserve supported previous fields.
5. Run the following before deploying. Publish only changes the local JSON file. Archive approved queue entries locally after checking the diff. To retire a listed, closed or acquired company, remove its record and any queued approval, then rerun checks.

```powershell
node scripts/collect.mjs publish
git diff -- src/companies.json
npm test
npm run lint
npm run build
```

## Deployment

Publish only `dist/` to static hosting. Cloudflare Pages automatically deploys `main` from the repository root with `NODE_VERSION=24`, build command `npm run build` and output directory `dist`. No production secrets are needed. Before merging, test both themes and a shared city in the branch preview. Revert to a previous deployment or revert the corresponding Git commit to roll back.

Test normal WebGL2 rendering in Chrome or Edge and touch interaction on a phone before release. Verify the globe survives a theme change, a city cluster lists all members, a single point opens a profile, reset clears filters, and the map credits remain visible.


## Troubleshooting

After applying a release patch, stop the running Vite process, run `npm ci` from the repository root, then start `npm run dev`. This reinstalls the locked dependencies and refreshes Vite’s dependency cache. Leaflet is required for the non-WebGL fallback, even when the main renderer runs without it. Check the installation with `npm ls leaflet @types/leaflet`.

The build checks that the MapLibre worker is emitted and referenced. Deploy the complete `dist` folder together. Serve hashed assets as files and revalidate `index.html` on each visit. A missing worker must not return the app HTML. If the site falls back, check the Network panel for a JavaScript response to the hashed worker URL.

For a smoke test, run `npm run build` and `npm run preview`. Open the preview in a fresh browser profile, reload twice and verify both land and markers. Test zoom out, a city cluster, a profile, reset and a narrow screen. Block the worker request in browser developer tools and reload to verify the Canvas fallback. Unblock and reload to restore WebGL.


## Brand assets

The local [SVG sprite](public/company-marks.svg) contains 35 marks from [Simple Icons 16.42.0](https://github.com/simple-icons/simple-icons/tree/16.42.0), distributed under CC0. Brand names and trademarks belong to their respective owners. [Domain mappings](src/marks.json) are reviewed manually. Other profiles use their supplied logo or initials. No logo service key is required.

See the [weekly discovery and refresh guide](pipeline/README.md) for the private collector workflow.
