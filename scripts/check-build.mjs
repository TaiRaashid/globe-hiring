import { readdirSync, readFileSync } from "node:fs";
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
