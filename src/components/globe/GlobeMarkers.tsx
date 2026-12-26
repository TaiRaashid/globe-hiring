import type { GlobeProps } from "./types";
import type { Map as MapRef } from "maplibre-gl";
import { useState, useLayoutEffect, useMemo, useRef } from "react";
import type { Company } from "../../company";
import { sameLocation } from "./visibility";
type Point = { x: number; y: number };
function Tile({ c }: { c: Company }) {
  const [broken, fail] = useState(false);
  return (
    <span
      className="logo-tile"
      style={{
        background:
          c.logo && !broken
            ? "white"
            : `hsl(${(c.name.charCodeAt(0) * 43 + c.name.length * 17) % 360} 62% 39%)`,
      }}
    >
      {c.logo && !broken ? (
        <img
          referrerPolicy="no-referrer"
          alt=""
          src={c.logo}
          onError={() => fail(true)}
        />
      ) : (
        c.name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}
type Group = Point & { items: Company[] };
function cluster(
  cities: Company[][],
  project: (c: Company) => Point | null,
  detail: boolean,
) {
  const groups: Group[] = [];
  for (const city of cities) {
    const point = project(city[0]);
    if (!point) continue;
    const distance = detail ? 83 : 57;
    const hit = groups.find(
      (g) => (g.x - point.x) ** 2 + (g.y - point.y) ** 2 < distance ** 2,
    );
    if (hit) hit.items.push(...city);
    else groups.push({ ...point, items: [...city] });
  }
  return groups;
}
function position({ x, y }: Point) {
  return "translate3d(" + x + "px," + y + "px,0) translate(-50%,-50%)";
}
export default function GlobeMarkers({
  companies,
  project,
  onPick,
  zoomTo,
  active,
  detail = false,
  map,
}: {
  companies: Company[];
  project?: (c: Company) => Point | null;
  onPick: GlobeProps["onPick"];
  zoomTo: (items: Company[]) => void;
  active: Company | null;
  detail?: boolean;
  map?: MapRef;
}) {
  const cities = useMemo(() => {
    const buckets = new Map<string, Company[]>();
    for (const c of active
      ? [active, ...companies.filter((i) => i.id !== active.id)]
      : companies) {
      const key = c.city + ", " + c.country;
      const bucket = buckets.get(key);
      if (bucket) bucket.push(c);
      else buckets.set(key, [c]);
    }
    return Array.from(buckets.values());
  }, [active, companies]);
  const root = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<{ groups: Group[]; detail: boolean }>({
    groups: [],
    detail: false,
  });
  useLayoutEffect(() => {
    if (!map) return;
    const el = map.getContainer();
    let previous: Group[] = [];
    let previousDetail = false;
    let dirty = true;
    const invalidate = () => { dirty = true; };
    function sync() {
      if (!map || !dirty) return;
      dirty = false;
      const w = el.clientWidth,
        h = el.clientHeight;
      const near = map.getZoom() > 6;
      // Reject distant cities before projecting at street scale.
      const bounds = near ? map.getBounds() : null;
      const groups = cluster(
        cities,
        (c) => {
          const location: [number, number] = [c.longitude, c.latitude];
          if (bounds && !bounds.contains(location)) return null;
          const p = map.project(location);
          if (
            !Number.isFinite(p.x + p.y) ||
            p.x < 0 ||
            p.x > w ||
            p.y < 0 ||
            p.y > h
          )
            return null;
          // A point behind the globe or pitched camera may project inside
          // the viewport. Check the visible surface at every zoom.
          const check = map.unproject(p);
          if (!check || !sameLocation(check, c)) return null;
          return { x: p.x, y: p.y };
        },
        near,
      );
      // Avoid allocating ID strings on every animation frame.
      if (near !== previousDetail || groups.length !== previous.length ||
          groups.some(({ items }, i) => {
            const old = previous[i].items;
            return old.length !== items.length || items.some((item, j) => item !== old[j]);
          })) {
        previous = groups;
        previousDetail = near;
        setLayout({ groups, detail: near });
      }
      const buttons = root.current?.children;
      if (buttons)
        for (let i = 0; i < groups.length; i++) {
          const button = buttons[i] as HTMLElement | undefined;
          if (button?.dataset.id === groups[i].items[0].id)
            button.style.transform = position(groups[i]);
        }
    }
    map.on("move", invalidate);
    map.on("resize", invalidate);
    map.on("render", sync);
    sync();
    return () => {
      map.off("move", invalidate);
      map.off("resize", invalidate);
      map.off("render", sync);
    };
  }, [map, cities]);
  const groups = project ? cluster(cities, project, detail) : layout.groups;
  if (map) detail = layout.detail;
  return (
    <div className="pins" ref={root}>
      {groups.map(({ x, y, items }) => {
        const c = items[0],
          n = items.length;
        const local = items.every(
          (i) => i.city === c.city && i.country === c.country,
        );
        const label =
          n === 1
            ? c.name
            : local
              ? c.city + " · " + n + " companies"
              : n +
                " companies across " +
                new Set(items.map((i) => i.city)).size +
                " cities";
        const faces = [...items].sort(
          (a, b) => Number(!!b.logo) - Number(!!a.logo),
        );
        const selected = c.id === active?.id;
        return (
          <button
            type="button"
            className={
              "pin " +
              (detail ? "near " : "") +
              (selected ? "chosen " : "") +
              (n === 1 ? "single" : "")
            }
            key={c.id}
            data-id={c.id}
            style={{ transform: position({ x, y }) }}
            aria-label={label}
            onClick={() => (local ? onPick(c.id) : zoomTo(items))}
          >
            <span className="mosaic">
              {(selected
                ? [c]
                : faces.slice(0, detail && n >= 9 ? 9 : n >= 4 ? 4 : 2)
              ).map((i) => (
                <Tile c={i} key={i.id} />
              ))}
            </span>
            {n > 1 && <span className="total">{n}</span>}
            <span className="caption">{selected ? c.name : label}</span>
          </button>
        );
      })}
    </div>
  );
}
