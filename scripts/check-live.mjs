import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

const expected = process.argv[2] || process.env.GITHUB_SHA;
assert.match(
  expected || "",
  /^[a-f0-9]{40}$/i,
  "Supply the full deployed commit SHA",
);
const site = new URL(process.argv[3] || "https://startup-orbit.pages.dev");
assert(
  site.protocol === "https:" &&
    (site.hostname === "startup-orbit.pages.dev" ||
      site.hostname.endsWith(".startup-orbit.pages.dev")),
);
async function get(path) {
  const url = new URL(path, site);
  assert.equal(url.origin, site.origin);
  url.searchParams.set("release", expected + "-" + Date.now());
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(9000),
  });
  assert(res.ok, path + " HTTP " + res.status);
  return res.text();
}
const limit = Date.now() + (process.env.GITHUB_ACTIONS ? 360000 : 0);
for (;;) {
  try {
    const marker = await get("/release.json");
    assert(
      marker.startsWith("{") && JSON.parse(marker).sha === expected,
      "Waiting for the expected Pages deployment",
    );
    const html = await get("/");
    const js = html.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1];
    assert(js, "Missing app script");
    assert((await get(js)).includes("Startup Orbit"), "Missing app bundle");
    assert(
      (await get("/privacy/")).includes("<h1>Privacy policy</h1>"),
      "Missing privacy page",
    );
    assert(
      (await get("/jobs/internships/")).includes("<title>Startup internships"),
      "Wrong jobs page",
    );
    console.log("Live checks passed", site.origin, expected);
    break;
  } catch (err) {
    if (Date.now() >= limit) throw err;
    console.log(err.message);
    await sleep(15000);
  }
}
