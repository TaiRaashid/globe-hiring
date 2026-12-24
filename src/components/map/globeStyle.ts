import type { StyleSpecification } from "maplibre-gl";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import countries from "world-atlas/countries-110m.json";

// Keep the overview underneath street tiles at every zoom. There is no remote
// stylesheet, sprite sheet or tile request on the path to the first globe.
const topology = countries as unknown as Topology;
const land = feature(topology, topology.objects.countries);
export const globeStyle: StyleSpecification = {
  version: 8,
  projection: { type: "globe" },
  sky: {
    "atmosphere-blend": 0.85,
    "sky-color": "#06172c",
    "horizon-color": "#bde8ff",
    "fog-color": "#deefff",
    "fog-ground-blend": 0,
  },
  sources: {
    world: {
      type: "geojson",
      data: land,
      maxzoom: 3,
      tolerance: 0.25,
      attribution: "Natural Earth",
    },
    streets: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      minzoom: 5,
      maxzoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    },
  },
  layers: [
    {
      id: "ocean",
      type: "background",
      paint: { "background-color": "#89d3ff" },
    },
    {
      id: "land",
      type: "fill",
      source: "world",
      paint: { "fill-color": "#d9efc6", "fill-outline-color": "#acbfaa" },
    },
    {
      id: "details",
      type: "raster",
      source: "streets",
      minzoom: 4,
      paint: {
        "raster-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0, 5, 1],
        "raster-fade-duration": 180,
      },
    },
  ],
};
