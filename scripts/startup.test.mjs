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
      "/src/components/map/globeStyle.ts",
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
    const result = await server.transformRequest("/src/VectorGlobe.tsx");
    assert.match(result.code, /from "[^"]*\/leaflet(?:-src)?(?:\.esm)?\.js[?"]/);
    assert.match(result.code, /leaflet\/dist\/leaflet\.css/);
  } finally {
    await server.close();
  }
});
