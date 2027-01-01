import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";

const assets = new URL("../dist/assets/", import.meta.url);
const files = readdirSync(assets);
const worker = files.find((name) =>
  /^maplibre-gl-worker-[\w-]+\.js$/.test(name),
);
assert.ok(worker, "Missing MapLibre worker in production assets");
const read = (name) => readFileSync(new URL(name, assets), "utf8");
assert.ok(
  read(worker).trim() && !read(worker).trimStart().startsWith("<"),
  "Invalid MapLibre worker",
);
assert.ok(
  files.some(
    (name) =>
      name !== worker && name.endsWith(".js") && read(name).includes(worker),
  ),
  "Globe does not reference the emitted worker",
);
console.log("Verified MapLibre worker and production bundle reference");

const dist = new URL("../dist/", import.meta.url);
const headers = readFileSync(new URL("_headers", dist), "utf8");
assert.ok(headers.includes("frame-ancestors 'none'"), "Missing framing policy");
assert.ok(
  headers.includes("X-Content-Type-Options: nosniff"),
  "Missing nosniff",
);
for (const name of readdirSync(dist, { recursive: true })) {
  const parts = name.split(/[\\/]/);
  assert.ok(
    !parts.some((part) =>
      /^(?:\.env(?:\..*)?|\.git|\.cache|orbit_jobs|state|evidence|(?:jobs|review|changes|coverage|companies\.new|validation-report)\.json|.*\.(?:pem|key|sqlite3?|dump|zip|xlsx))$/i.test(
        part,
      ),
    ),
    "Unexpected private file in build: " + name,
  );
}

if (process.env.CF_PAGES === "1" && process.env.CF_PAGES_COMMIT_SHA) {
  const sha = process.env.CF_PAGES_COMMIT_SHA;
  assert.match(sha, /^[a-f0-9]{40}$/i);
  writeFileSync(new URL("release.json", dist), JSON.stringify({ sha }));
}
