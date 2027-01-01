// Only direct links to jobs run this Function. The app rechecks availability on open.
import { card } from "../../scripts/cards.mjs";
import client from "../../public-client.json";
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const shell = await env.ASSETS.fetch(new URL("/", url).href);
  if (!shell.ok) return shell;
  const html = await shell.text();
  let output = html;
  let found = false;
  try {
    const id = decodeURIComponent(url.pathname.slice(5).replace(/\/$/, ""));
    if (id.length > 0 && id.length <= 512 && !/[\p{Cc}]/u.test(id)) {
      const response = await fetch(
        new URL(
          "/rest/v1/rpc/orbit_shared_job",
          env.VITE_SUPABASE_URL || client.url,
        ),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY || client.publishableKey,
          },
          body: JSON.stringify({ job_id: id }),
          signal: AbortSignal.timeout(2500),
        },
      );
      const job = response.ok ? (await response.json())[0] : null;
      if (job?.id === id) {
        output = card(
          html,
          "/job/" + encodeURIComponent(id),
          job.title + " at " + job.company,
          [
            job.location_text,
            job.employment,
            "Check eligibility and apply on the employer’s site.",
          ]
            .filter(Boolean)
            .join(" · "),
        );
        found = true;
      }
    }
  } catch {
    /* Keep the app usable during a metadata timeout. */
  }
  const headers = new Headers(shell.headers);
  for (const h of [
    "etag",
    "content-length",
    "content-encoding",
    "last-modified",
  ])
    headers.delete(h);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set(
    "Content-Security-Policy",
    "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
  );
  if (!found) headers.set("X-Robots-Tag", "noindex");
  return new Response(output, { headers });
}
