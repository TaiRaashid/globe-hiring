# Discovery and launch

## Release checks

Apply the shared job function after the jobs migration on new projects. The Startup Orbit project already has it. It selects only the public fields for a single matching ID using the caller’s row-level access. Open a known job and a missing ID as a guest before release. Neither missing nor expired jobs should show an Apply link.

Run `npm ci`, `npm run lint`, `npm test`, `npm run typecheck`, and `npm run build`. Use `npm run preview` to inspect static output. Local builds require the public Supabase configuration described in the README for live jobs. The Vite preview does not run Cloudflare Functions.

The build generates per-company HTML and a sitemap. Cloudflare serves static pages except for direct visits to `/job/*`. Those visits use a Pages Function to render social metadata with the same public lookup. If that lookup times out the app still loads and requests live availability. Normal browsing and copying a link do not invoke the Function. Monitor Pages Functions requests and errors during launch. Company and job cards use a shared image with individual titles and descriptions.

## Google branding

Review the public copy and support inbox before publishing. Leave the Supabase callback unchanged. After the release, use Startup Orbit as the app name and supply these production URLs to Google Auth Platform.

- Home page https://startup-orbit.pages.dev/about/
- Privacy https://startup-orbit.pages.dev/privacy/
- Terms https://startup-orbit.pages.dev/terms/

Confirm external audience and publishing status, confirm only basic sign-in scopes, and check the domain ownership requirements in the Google verification center. Verify required domains through Search Console before submitting. If Google requests proof for a domain you cannot verify, resolve that with the provider before submitting. Do not authorize wildcard previews. For a full preview login test, allow the exact trusted branch URL in Supabase and remove it afterward.

## First week

Share the internships link with students and the India link with placement groups that welcome job posts. Ask whether people found a role they could actually apply to. Check that the employer still accepts applications before highlighting an individual listing.

Compare the paths below in Cloudflare HTTP Traffic. Requests may include bots and link previews. Use Web Analytics for visits if enabled. Run pipeline/engagement.sql privately to compare registrations and current bookmarks at the beginning and end of the week. Last sign-in does not measure return visits by users who stayed signed in. No per-user tracking or outbound click tracking is included.

- https://startup-orbit.pages.dev/jobs/internships/
- https://startup-orbit.pages.dev/jobs/india/
- https://startup-orbit.pages.dev/jobs/remote/

## Suggested launch copy after release

Looking for an internship? I built Startup Orbit to explore startups and their openings. Browse internships, select Open to India and check the employer’s listing before you apply. No sign-in needed to browse. If a role looks interesting, save it or copy its link for a friend. I’d love to hear which filter you wish you had.

https://startup-orbit.pages.dev/jobs/internships/
