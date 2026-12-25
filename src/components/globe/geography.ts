import { geoEquirectangular, geoStream } from "d3-geo";
import type { Position } from "geojson";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import countries from "world-atlas/countries-110m.json";

const topology = countries as unknown as Topology;
export const land = feature(topology, topology.objects.countries);
if (land.type !== "FeatureCollection")
  throw new Error("Missing country features");

// Natural Earth uses spherical rings. Split at ±180° before planar tiling,
// otherwise the edges of Fiji and Russia can stretch across whole continents.
const projection = geoEquirectangular()
  .scale(180 / Math.PI)
  .translate([0, 0])
  .reflectY(true)
  .precision(0);
function splitPolygon(rings: Position[][]): Position[][][] {
  if (
    !rings[0].some(
      ([lng], i) => i > 0 && Math.abs(lng - rings[0][i - 1][0]) > 180,
    )
  )
    return [rings];
  // These date-line crossings in countries-110m are exterior rings.
  const pieces: Position[][][] = [];
  let ring: Position[] = [];
  geoStream(
    { type: "Polygon", coordinates: rings },
    projection.stream({
      polygonStart() {},
      polygonEnd() {},
      sphere() {},
      lineStart() {
        ring = [];
      },
      point(x, y) {
        ring.push([x, y]);
      },
      lineEnd() {
        if (ring.length >= 3) pieces.push([[...ring, ring[0]]]);
      },
    }),
  );
  return pieces;
}
export const tiledLand = {
  ...land,
  features: land.features.map((f) => {
    const geo = f.geometry;
    if (geo.type !== "Polygon" && geo.type !== "MultiPolygon") return f;
    const polygons =
      geo.type === "Polygon" ? [geo.coordinates] : geo.coordinates;
    return {
      ...f,
      geometry: {
        type: "MultiPolygon" as const,
        coordinates: polygons.flatMap(splitPolygon),
      },
    };
  }),
};
