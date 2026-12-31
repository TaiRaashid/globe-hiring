# Accounts and saved items

Exploring, filtering and applying remain public. Saved searches stay on the device. The account dialog loads Supabase Auth on demand and stores a display name in Auth metadata. That name grants no permissions.

## Setup

1. Configure the same Vite Supabase URL and publishable key as Jobs. Never put a database password, service key or OAuth secret in a Vite variable.
2. On a fresh project apply the jobs migrations before the saves migration. The hosted Startup Orbit database already has the saves migration.
3. Create a [Google web OAuth client](https://console.cloud.google.com/auth/clients). Copy the callback URL from the Google provider in Supabase into Google's authorized redirect URIs. Save the client ID and secret in the Supabase provider and enable it. In testing mode, add the intended test accounts.
4. Under Supabase Auth URL configuration, use https://startup-orbit.pages.dev/ as the site URL. Allow the exact preview origin with a trailing slash and, for development, http://localhost:5173/. Remove temporary URLs after review.
5. Start and finish sign-in in the same browser tab. The app exchanges the returned code using PKCE and asks for confirmation before saving a pending item.

## Release checks

Run `npm ci --prefix importer` and `node importer/saves.test.mjs` for local database policy tests. Verify two real accounts in separate browser profiles before release. Save a company and a job, reload, reopen the company on the globe, change the display name, and sign out. Check that the second account cannot see the first account's bookmarks. Test cancelling sign-in and browsing as a guest.

Only the owner can list or remove saves. Job details follow the existing live job policy. A bookmark remains removable after the job disappears. Company IDs are domain-shaped strings resolved against the local directory. The database does not verify directory membership.
