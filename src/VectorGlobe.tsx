import { geoOrthographic, geoPath, geoDistance, geoInterpolate } from "d3-geo";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import atlas from "world-atlas/countries-110m.json";
import { useState, useRef, useEffect, useMemo, useLayoutEffect } from "react";
import { Plus, Minus } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import Pins, { type AtlasProps } from "./Pins";
const topology = atlas as unknown as Topology;
const land = feature(topology, topology.objects.countries);
type Point = [number, number];
const origin: Point = [43, 29];
const labels: [string, number, number][] = [
  ["AFRICA", 19, 4],
  ["EUROPE", 16, 53],
  ["ASIA", 88, 49],
  ["AUSTRALIA", 133, -25],
  ["NORTH AMERICA", -105, 48],
  ["SOUTH AMERICA", -60, -15],
  ["Indian Ocean", 77, -20],
  ["Pacific Ocean", -154, 5],
  ["Atlantic Ocean", -34, 17],
];
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export default function VectorGlobe({
  companies,
  active,
  place,
  revision,
  onPick,
}: AtlasProps) {
  const root = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [size, resize] = useState([1, 1]);
  const [center, rotate] = useState<Point>(origin);
  const [zoom, scale] = useState(1);
  const [street, show] = useState(false);
  const [, drawFrame] = useState(0);
  const flat = useRef<L.Map | null>(null);
  const [view, setView] = useState<L.Map | null>(null);
  const start = useRef<Point | null>(null);
  const animation = useRef(0);
  const camera = useRef({ center, zoom });
  const target = active ?? (place ? companies[0] : null);
  const [w, h] = size;
  const radius = Math.min(w, h) * 0.431 * zoom;
  const canvas = useRef<HTMLCanvasElement>(null);
  const dragFrame = useRef(0);
  const projection = useMemo(
    () =>
      geoOrthographic()
        .scale(radius)
        .translate([w / 2, h / 2])
        .rotate([-center[0], -center[1]])
        .precision(0.8),
    [center, radius, w, h],
  );
  // Stream projected geography into Canvas instead of rebuilding an SVG
  // path string on every mouse event or while Leaflet is moving.
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || street || w < 2 || h < 2) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    const width = Math.round(w * dpr),
      height = Math.round(h * dpr);
    if (el.width !== width || el.height !== height) {
      el.width = width;
      el.height = height;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const x = w / 2,
      y = h / 2,
      r = radius;
    function disk(fill: CanvasGradient, size: number) {
      ctx!.beginPath();
      ctx!.arc(x, y, size, 0, 2 * Math.PI);
      ctx!.fillStyle = fill;
      ctx!.fill();
    }
    const aura = ctx.createRadialGradient(x, y, r, x, y, r * 1.085);
    aura.addColorStop(0, "#ffffffee");
    aura.addColorStop(0.18, "#9cd0ff98");
    aura.addColorStop(1, "#3779e300");
    disk(aura, r * 1.085);
    const sea = ctx.createRadialGradient(x - r * 0.2, y - r * 0.3, 0, x, y, r);
    sea.addColorStop(0, "#a2e2ff");
    sea.addColorStop(0.8, "#7acbfc");
    sea.addColorStop(1, "#aadfff");
    disk(sea, r);
    const fill = ctx.createLinearGradient(x, y - r, x + r * 0.25, y + r);
    fill.addColorStop(0, "#eef7dd");
    fill.addColorStop(0.32, "#c7ecba");
    fill.addColorStop(0.55, "#f6ebca");
    fill.addColorStop(0.7, "#cbedb9");
    fill.addColorStop(1, "#f2efd5");
    ctx.beginPath();
    geoPath(projection, ctx)(land);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = "#b8bead";
    ctx.lineWidth = 0.7;
    ctx.stroke();
    const rim = ctx.createRadialGradient(x, y, r * 0.77, x, y, r);
    rim.addColorStop(0, "#ffffff00");
    rim.addColorStop(0.96, "#ccedff55");
    rim.addColorStop(1, "white");
    disk(rim, r);
    ctx.strokeStyle = "white";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }, [projection, w, h, radius, street]);
  useEffect(() => {
    const el = root.current!;
    const m = L.map(host.current!, {
      zoomControl: false,
      attributionControl: false,
      minZoom: 3,
      maxZoom: 18,
      worldCopyJump: true,
    });
    flat.current = m;
    const tiles = L.tileLayer(
      "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      {
        maxZoom: 18,
        updateWhenIdle: true,
        keepBuffer: 1,
      },
    ).addTo(m);
    // Stay on local geography if an entire street viewport failed to load.
    let moving = false;
    m.on("movestart", () => {
      moving = true;
    });
    m.on("moveend", () => {
      moving = false;
    });
    const checkTiles = () => {
      if (moving || m.getZoom() < 4) return;
      const loaded = tiles
        .getContainer()
        ?.querySelectorAll<HTMLImageElement>("img.leaflet-tile-loaded");
      if (loaded && Array.from(loaded).some((img) => img.naturalWidth > 0))
        return;
      const pos = m.getCenter();
      update([pos.lng, pos.lat], 3.6);
      show(false);
    };
    tiles.on("load", checkTiles);
    const redraw = () => drawFrame((f) => f + 1);
    m.on("zoomend", () => {
      if (m.getZoom() <= 3) {
        const pos = m.getCenter();
        update([pos.lng, pos.lat], 1.6);
        show(false);
      }
    });
    m.on("move resize", redraw);
    const observer = new ResizeObserver(() => {
      resize([el.clientWidth, el.clientHeight]);
      m.invalidateSize();
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(animation.current);
      cancelAnimationFrame(dragFrame.current);
      observer.disconnect();
      m.off("move resize", redraw);
      tiles.off("load", checkTiles);
      m.remove();
      flat.current = null;
    };
  }, []);
  function update(point: Point, z: number) {
    camera.current = { center: point, zoom: z };
    rotate(point);
    scale(z);
  }
  function travel(point: Point, z: number, cityZoom?: number) {
    cancelAnimationFrame(animation.current);
    const m = flat.current!;
    const dest: L.LatLngTuple = [point[1], point[0]];
    const fly = () => {
      m.stop();
      m.flyTo(dest, cityZoom!, { duration: 1.25, animate: !reduced() });
    };
    if (street && cityZoom) {
      fly();
      return;
    }
    if (street) {
      m.stop();
      show(false);
    }
    const initial = camera.current;
    const interpolate = geoInterpolate(initial.center, point);
    const time = performance.now();
    function tick(now: number) {
      const t = reduced() ? 1 : Math.min(1, (now - time) / 900);
      const k = t * t * (3 - 2 * t);
      update(interpolate(k), initial.zoom * (z / initial.zoom) ** k);
      if (t < 1) {
        animation.current = requestAnimationFrame(tick);
        return;
      }
      if (cityZoom) {
        m.setView(dest, 4, { animate: false });
        setView(m);
        show(true);
        fly();
      }
    }
    animation.current = requestAnimationFrame(tick);
  }
  useEffect(() => {
    animation.current = requestAnimationFrame(() => {
      if (target)
        travel([target.longitude, target.latitude], 3.6, active ? 13 : 11);
      else if (
        street ||
        camera.current.zoom !== 1 ||
        camera.current.center !== origin
      )
        travel(origin, 1);
    });
    return () => cancelAnimationFrame(animation.current);
    // Only explicit selections and reset requests should interrupt a drag.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, active, revision]);
  function change(factor: number) {
    if (street) {
      const m = flat.current!;
      if (factor < 1 && m.getZoom() <= 4) {
        travel([m.getCenter().lng, m.getCenter().lat], 1);
        return;
      }
      m.setZoom(m.getZoom() + (factor > 1 ? 1 : -1));
      return;
    }
    const next = camera.current.zoom * factor;
    if (next > 3.8) travel(center, 4, 5);
    else {
      cancelAnimationFrame(animation.current);
      update(center, Math.max(0.65, next));
    }
  }
  return (
    <div ref={root} className={"vector " + (street ? "street" : "")}>
      <canvas className="orbit-earth" ref={canvas} aria-hidden="true" />
      <svg
        width={w}
        height={h}
        aria-label="Drag to rotate globe"
        onPointerDown={(e) => {
          cancelAnimationFrame(animation.current);
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = [e.clientX, e.clientY];
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const k = 60 / radius;
          const dx = (start.current[0] - e.clientX) * k,
            dy = (e.clientY - start.current[1]) * k;
          const point = camera.current.center;
          camera.current = {
            center: [point[0] + dx, Math.max(-89, Math.min(89, point[1] + dy))],
            zoom,
          };
          if (!dragFrame.current)
            dragFrame.current = requestAnimationFrame(() => {
              dragFrame.current = 0;
              rotate(camera.current.center);
            });
          start.current = [e.clientX, e.clientY];
        }}
        onLostPointerCapture={() => (start.current = null)}
        onWheel={(e) =>
          change(
            Math.exp(
              -Math.max(
                -120,
                Math.min(120, e.deltaY * (e.deltaMode === 1 ? 16 : 1)),
              ) * 0.0019,
            ),
          )
        }
      >
        {labels.map(([text, x, y]) => {
          const p = projection([x, y])!;
          return (
            geoDistance(center, [x, y]) < 1.16 && (
              <text
                key={text}
                x={p[0]}
                y={p[1]}
                className={text.includes("Ocean") ? "ocean" : ""}
                textAnchor="middle"
              >
                {text}
              </text>
            )
          );
        })}
      </svg>
      <div ref={host} className="streets" />
      <Pins
        companies={companies}
        active={active}
        onPick={onPick}
        detail={street}
        project={(c) => {
          if (street && view) {
            const p = view.latLngToContainerPoint([c.latitude, c.longitude]);
            return p.x < 0 || p.y < 0 || p.x > w || p.y > h ? null : p;
          }
          const point: Point = [c.longitude, c.latitude];
          if (geoDistance(center, point) > 1.53) return null;
          const [x, y] = projection(point)!;
          return { x, y };
        }}
        zoomTo={(items) => {
          const c = items[0];
          const pt: Point = [c.longitude, c.latitude];
          if (street) travel(pt, 4, Math.min(18, (view?.getZoom() ?? 4) + 3));
          else travel(pt, Math.min(3.8, zoom * 2.5), zoom >= 2 ? 6 : undefined);
        }}
      />
      <div className="zoom">
        <button aria-label="Zoom in" onClick={() => change(1.6)}>
          <Plus size={18} />
        </button>
        <button aria-label="Zoom out" onClick={() => change(0.625)}>
          <Minus size={18} />
        </button>
      </div>
      <span className="credit">
        {street ? (
          <>
            <a href="https://www.openstreetmap.org/copyright">
              © OpenStreetMap
            </a>{" "}
          </>
        ) : (
          "Natural Earth"
        )}
      </span>
    </div>
  );
}
