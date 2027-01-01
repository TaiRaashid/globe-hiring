import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "vite";
test("first globe frame uses bundled geography and a persistent land layer", async () => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { globeStyle: style } = await server.ssrLoadModule(
      "/src/components/globe/globeStyle.ts",
    );
    assert.equal(style.projection.type, "globe");
    assert.ok(style.sources.world.data.features.length > 150);
    assert.equal(style.layers.find((l) => l.id === "land").maxzoom, undefined);
    assert.equal(style.layers.find((l) => l.id === "land").source, "world");
    assert.ok(style.layers.find((l) => l.id === "details").minzoom >= 4);
    assert.equal(style.terrain, undefined);
  } finally {
    await server.close();
  }
});

test("Vite resolves the fallback renderer and Leaflet CSS", async () => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const result = await server.transformRequest(
      "/src/components/globe/CanvasGlobe.tsx",
    );
    assert.match(
      result.code,
      /from "[^"]*\/leaflet(?:-src)?(?:\.esm)?\.js[?"]/,
    );
    assert.match(result.code, /leaflet\/dist\/leaflet\.css/);
  } finally {
    await server.close();
  }
});

test("the tiled globe has no country edges spanning the date line", async () => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { tiledLand, land } = await server.ssrLoadModule(
      "/src/components/globe/geography.ts",
    );
    assert.equal(tiledLand.features.length, land.features.length);
    for (const country of tiledLand.features) {
      const polygons = country.geometry.coordinates;
      assert.ok(polygons.length, country.properties.name);
      for (const polygon of polygons)
        for (const ring of polygon) {
          assert.deepEqual(ring[0], ring.at(-1));
          for (let i = 1; i < ring.length; i++) {
            assert.ok(
              Math.abs(ring[i][0] - ring[i - 1][0]) <= 180.001,
              country.properties.name,
            );
          }
        }
    }
  } finally {
    await server.close();
  }
});

test("Dakar rejects far-side markers and accepts wrapped coordinates", async () => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { sameLocation } = await server.ssrLoadModule(
      "/src/components/globe/visibility.ts",
    );
    const surface = { lng: -17.44, lat: 14.69 };
    for (const [longitude, latitude] of [
      [126.98, 37.56],
      [121.56, 25.03],
      [114.17, 22.32],
    ]) {
      assert.equal(sameLocation(surface, { longitude, latitude }), false);
    }
    const wave = { longitude: -17.44, latitude: 14.69 };
    assert.ok(sameLocation(surface, wave));
    assert.ok(sameLocation({ ...surface, lng: 342.56 }, wave));
    assert.equal(sameLocation({ ...surface, lat: NaN }, wave), false);
  } finally {
    await server.close();
  }
});

test("job search sends filters, supports cancellation and rejects unsafe links", async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
        "https://example.test",
      ),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        "sb_publishable_demo",
      ),
    },
  });
  t.after(() => server.close());
  const { searchJobs, jobsEnabled } =
    await server.ssrLoadModule("/src/jobs.ts");
  assert.equal(jobsEnabled, true);
  const query = { q: "engineer", remote_only: true, india_only: true, page: 1 };
  const row = {
    id: "1",
    title: "Engineer",
    company: "Example",
    verified: "2026-12-26",
    apply_url: "https://example.test/apply",
    source_url: "https://example.test/job",
  };
  const request = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.pathname, "/rest/v1/rpc/orbit_search_jobs");
    assert.deepEqual(JSON.parse(options.body), query);
    options.signal.throwIfAborted();
    return Response.json([row]);
  });
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual(await searchJobs(query), [row]);
  await assert.rejects(searchJobs(query, AbortSignal.abort()), {
    name: "AbortError",
  });
  row.source_url = "javascript:void(0)";
  await assert.rejects(searchJobs(query), /Invalid listing/);
});

test("paged job discovery passes page size and filters to the dedicated endpoint", async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
        "https://example.test",
      ),
      "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
        "sb_publishable_demo",
      ),
    },
  });
  t.after(() => server.close());
  const { searchJobs } = await server.ssrLoadModule("/src/jobs.ts");
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json([]),
  );
  for (const page_size of [25, 50, 100]) {
    const query = { page_size, page: 1, q: "design", remote_only: true };
    await searchJobs(query);
    const [url, options] = request.mock.calls.at(-1).arguments;
    assert.equal(url.pathname, "/rest/v1/rpc/orbit_jobs_page");
    assert.deepEqual(JSON.parse(options.body), query);
  }
});

test("job enrichment keeps zero years, removes duplicates and drops unsupported fields", async () => {
  const { jobDetail } = await import("../importer/detail.mjs");
  assert.deepEqual(
    jobDetail({
      requiredSkills: [" SQL ", "SQL"],
      experienceMinYears: 0,
      description: "private",
    }),
    { requiredSkills: ["SQL"], experienceMinYears: 0 },
  );
  assert.deepEqual(
    jobDetail({ experienceMinYears: 7, experienceMaxYears: 2 }),
    {},
  );
  assert.throws(() => jobDetail({ languages: "English" }), /languages/);
});

test("local marks cover only mapped companies and each symbol is available", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const ids = new Set(
    JSON.parse(read("../src/companies.json")).map((c) => c.id),
  );
  const marks = JSON.parse(read("../src/marks.json"));
  const svg = read("../public/company-marks.svg");
  for (const [id, slug] of Object.entries(marks)) {
    assert(ids.has(id));
    assert(svg.includes('id="mark-' + slug + '"'));
  }
  assert.equal(marks["investbamboo.com"], undefined);
  assert.equal(marks["relaypro.com"], undefined);
});

test("details load by job id, tolerate missing records and reject malformed lists", async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
        "https://example.test",
      ),
    },
  });
  t.after(() => server.close());
  const { loadDetail } = await server.ssrLoadModule("/src/jobs.ts");
  let payload = { requiredSkills: ["Go"], ignored: "private" };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.pathname, "/rest/v1/rpc/orbit_job_detail");
    assert.deepEqual(JSON.parse(options.body), { job_id: "example" });
    options.signal.throwIfAborted();
    return Response.json(payload);
  });
  const load = () => loadDetail("example", new AbortController().signal);
  assert.deepEqual(await load(), { requiredSkills: ["Go"] });
  payload = null;
  assert.equal(await load(), null);
  payload = { responsibilities: [null] };
  await assert.rejects(load(), /Invalid details/);
  await assert.rejects(loadDetail("example", AbortSignal.abort()), {
    name: "AbortError",
  });
});

test("discovery links select exact jobs, companies and existing filters", async (t) => {
  const server = await createServer({
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
    define: {
      "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(
        "https://example.test",
      ),
    },
  });
  t.after(() => server.close());
  const { entry } = await server.ssrLoadModule("/src/discovery.ts");
  assert.equal(entry("/company/example.org/").companyId, "example.org");
  assert.equal(entry("/job/a%3Ab%3A1").jobId, "a:b:1");
  assert.equal(entry("/job/%XX").jobId, "");
  assert.equal(entry("/jobs/india/").filters.india_only, true);
  assert.equal(entry("/jobs/remote").filters.remote_only, true);
  assert.equal(entry("/jobs/internships/").filters.kind, "internship");
  const { searchJobs } = await server.ssrLoadModule("/src/jobs.ts");
  let rows = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url.pathname, "/rest/v1/rpc/orbit_shared_job");
    assert.deepEqual(JSON.parse(opts.body), { job_id: "a:b:1" });
    return Response.json(rows);
  });
  const load = () => searchJobs({ job_id: "a:b:1", page: 0, page_size: 25 });
  assert.deepEqual(await load(), []);
  rows = [
    {
      id: "different",
      title: "Role",
      verified: "today",
      company: "Example",
      source_url: "https://example.org",
      apply_url: "https://example.org",
    },
  ];
  await assert.rejects(load(), /Invalid listing/);
  rows[0].id = "a:b:1";
  assert.deepEqual(await load(), rows);
});

test("share metadata escapes titles and preserves literal replacement tokens", async () => {
  const { card } = await import("./cards.mjs");
  const html = card(
    '<title>old</title></head><div id="root"></div>',
    "/job/a",
    "A & B </title><script>",
    "$&" + '"',
  );
  assert(!html.includes("<script>"));
  assert(html.includes("A &amp; B"));
  assert(html.includes("$&amp;&quot;"));
});
