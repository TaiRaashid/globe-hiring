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
