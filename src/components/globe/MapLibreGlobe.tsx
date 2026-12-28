import { useState, useEffect, useRef } from "react";
import { Map as MapLibreMap, setWorkerUrl, type ErrorEvent } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import "maplibre-gl/dist/maplibre-gl.css";
import { globeStyle } from "./globeStyle";
import GlobeControls from "./GlobeControls";
import GlobeMarkers from "./GlobeMarkers";
import type { GlobeProps } from "./types";

// Vite rewrites the module location. MapLibre's default sibling URL
// otherwise resolves to the SPA HTML fallback instead of a worker.
setWorkerUrl(workerUrl);

function initialZoom() {
  return Math.log2(
    (Math.min(
      innerHeight * 0.8,
      innerWidth * (innerWidth > 740 ? 0.56 : 0.92),
    ) *
      Math.PI) /
      512,
  );
}
export default function MapLibreGlobe({
  companies,
  active,
  place,
  revision,
  onPick,
  onUnavailable,
}: GlobeProps & { onUnavailable: (failed: true) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  useEffect(() => {
    const container = host.current!;
    let instance: MapLibreMap;
    let disposed = false;
    let started = false;
    const fail = () => {
      if (!disposed) onUnavailable(true);
    };
    try {
      instance = new MapLibreMap({
        container,
        style: globeStyle,
        center: [43, 29],
        zoom: initialZoom(),
        minZoom: Math.max(0, initialZoom() - 0.6),
        maxZoom: 18,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
        maxTileCacheSize: 128,
        fadeDuration: 0,
        renderWorldCopies: false,
        attributionControl: { compact: true },
      });
    } catch {
      fail();
      return;
    }
    // Only guard the initial local geography. Never swap a working map
    // because the user pans or the remote street service slows down.
    const deadline = window.setTimeout(fail, 6500);
    const ready = () => {
      if (
        disposed ||
        !container.clientWidth ||
        !container.clientHeight ||
        started ||
        !instance.getSource("world") ||
        !instance.isSourceLoaded("world") ||
        !instance.querySourceFeatures("world").length
      )
        return;
      started = true;
      clearTimeout(deadline);
      instance.off("render", ready);
      setMap(instance);
    };
    const error = (event: ErrorEvent) => {
      const source = "sourceId" in event ? event.sourceId : undefined;
      if (source === "world" || (!started && source !== "streets")) fail();
    };
    instance.on("render", ready);
    instance.on("error", error);
    instance.on("webglcontextlost", fail);
    return () => {
      disposed = true;
      clearTimeout(deadline);
      instance.off("render", ready);
      instance.off("error", error);
      instance.off("webglcontextlost", fail);
      instance.remove();
    };
  }, [onUnavailable]);
  const focus = active ?? (place ? companies[0] : null);

  const previous = useRef<{ center: [number, number]; zoom: number } | null>(
    null,
  );
  const lastReset = useRef(revision);
  useEffect(() => {
    if (!map) return;
    function fly() {
      if (!map) return;

      if (lastReset.current !== revision) {
        lastReset.current = revision;
        previous.current = null;
        map.flyTo({
          center: [43, 29],
          zoom: initialZoom(),
          pitch: 0,
          bearing: 0,
          duration: 1250,
        });
        return;
      }
      if (focus) {
        previous.current ??= {
          center: map.getCenter().toArray(),
          zoom: map.getZoom(),
        };
        const targetZoom = active ? 11.8 : 10.3;
        // Skip transient regional tiles on long flights. The bundled land
        // layer stays visible. Stopping a flight also triggers moveend.
        if (map.getZoom() < 4) {
          const current = map;
          current.stop();
          current.setLayerZoomRange("details", Math.floor(targetZoom) - 1, 24);
          current.once("moveend", () => {
            if (current.getLayer("details"))
              current.setLayerZoomRange("details", 4, 24);
          });
        }
        map.flyTo({
          center: [focus.longitude, focus.latitude],
          zoom: targetZoom,
          pitch: active ? 28 : 0,
          bearing: 0,
          duration: map.getZoom() < 5 ? 2050 : 1250,
          curve: 1.42,
          essential: false,
        });
      } else if (previous.current) {
        map.flyTo({
          ...previous.current,
          pitch: 0,
          bearing: 0,
          duration: 1450,
        });
        previous.current = null;
      }
    }
    fly();
  }, [focus, active, map, revision]);

  return (
    <>
      <div
        ref={host}
        className="relative w-full h-full"
        style={{ visibility: map ? "visible" : "hidden" }}
      />
      {!map && (
        <p role="status" className="error">
          Loading globe…
        </p>
      )}
      {map && (
        <GlobeControls
          zoom={(d) => map.zoomTo(map.getZoom() + d, { duration: 300 })}
        />
      )}
      {map && (
        <GlobeMarkers
          companies={companies}
          active={active}
          onPick={onPick}
          map={map}
          zoomTo={(items) => {
            const first = items[0];
            map.flyTo({
              center: [first.longitude, first.latitude],
              zoom: Math.min(18, map.getZoom() + 2.7),
              duration: 950,
            });
          }}
        />
      )}
    </>
  );
}
