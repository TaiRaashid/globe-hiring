import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { domain, norm, extract, match, validate } from "./data.mjs";
const read = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
function save(p, data) {
  writeFileSync(p + ".tmp", JSON.stringify(data, null, 2) + "\n");
  renameSync(p + ".tmp", p);
}
const published = "src/companies.json",
  file = "data/review.json";
const rows = read(published),
  queue = existsSync(file) ? read(file) : [];
const mode = process.argv[2] || "collect";
validate(rows);
if (mode === "check") {
  console.log(rows.length, "records validated");
  process.exit(0);
} else if (mode === "publish") {
  const next = [...rows];
  for (const { decision, record } of queue) {
    if (decision !== "approve") continue;
    const i = next.findIndex((c) => c.id === record.id);
    if (i < 0) next.push(record);
    else next[i] = record;
  }
  validate(next);
  save(
    published,
    next.sort((a, b) => a.name.localeCompare(b.name)),
  );
  console.log(next.length, "published locally");
} else if (mode === "collect") {
  for (const seed of read(process.argv[3] || "data/seeds.json")) {
    const id = domain(seed.website);
    const same = (c) => c.id === id || norm(c.name) === norm(seed.name);
    if (
      queue.some((q) => same(q.record)) ||
      (rows.some(same) && !seed.refresh)
    ) {
      console.log("Already recorded", seed.name);
      continue;
    }
    const existing = rows.find((c) => c.id === id);
    const record = { ...seed, id, sources: [seed.website] };
    if (existing)
      for (const k of ["city", "country", "region", "industry", "address"])
        record[k] ??= existing[k];
    delete record.refresh;
    const entry = { decision: "review", record };
    try {
      let url = seed.website;
      for (let i = 0; i < 2 && url; i++) {
        const res = await fetch(url, {
          signal: AbortSignal.timeout(12000),
          headers: { "User-Agent": "StartupOrbit/1.0 HQ review" },
        });
        if (!res.ok) throw Error("HTTP " + res.status);
        if (domain(res.url) !== id) throw Error("Review redirected domain");
        const { contact, ...info } = extract(await res.text(), res.url);
        for (const [k, v] of Object.entries(info))
          if (!record[k] && typeof v === "string" && v) record[k] = v;
        if (!record.sources.includes(res.url)) record.sources.push(res.url);
        if (record.address || !contact || contact === res.url) break;
        url = contact;
        await wait(1100);
      }
    } catch (e) {
      entry.note = e.message;
    }
    queue.push(entry);
    save(file, queue);
  }
} else if (mode === "geocode") {
  for (const e of queue) {
    const r = e.record;
    if (
      e.decision !== "review" ||
      !r.address ||
      !r.city ||
      !r.country ||
      r.latitude != null
    )
      continue;
    const known = rows.find(
      (c) =>
        c.precision === "city" &&
        norm(c.city) === norm(r.city) &&
        norm(c.country) === norm(r.country) &&
        (!r.region || norm(c.region) === norm(r.region)),
    );
    if (known && !r.streetLookup) {
      Object.assign(r, {
        latitude: known.latitude,
        longitude: known.longitude,
        precision: "city",
      });
      r.sources.push(
        ...known.sources.filter((s) => s.includes("geonames.org")),
      );
    } else if (process.env.GEOAPIFY_KEY) {
      const params = new URLSearchParams({
        text: [r.address, r.city, r.country].join(", "),
        format: "json",
        apiKey: process.env.GEOAPIFY_KEY,
      });
      try {
        const res = await fetch(
          "https://api.geoapify.com/v1/geocode/search?" + params,
          { signal: AbortSignal.timeout(10000) },
        );
        if (!res.ok) throw Error();
        const result = match(r, (await res.json()).results);
        if (result) {
          const { matched, ...coords } = result;
          Object.assign(r, coords);
          e.match = matched;
          r.sources.push("https://www.geoapify.com/");
        } else e.note = "Ambiguous or mismatched geography";
      } catch {
        e.note = "Geocoder unavailable";
      }
      await wait(1100);
    } else e.note = "Enter coordinates or set GEOAPIFY_KEY";
    save(file, queue);
  }
} else throw Error("Use collect, geocode or publish");
console.log("Review HQ, sources and independent private status in", file);
