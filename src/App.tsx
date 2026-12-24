import {
  Component,
  type ReactNode,
  lazy,
  Suspense,
  useMemo,
  useState,
} from "react";
import {
  Globe2,
  Search,
  Moon,
  Sun,
  X,
  LocateFixed,
  ChevronDown,
  MapPin,
  ListFilter,
  RotateCcw,
} from "lucide-react";

import type { Company } from "./company";
import records from "./companies.json";

const VectorGlobe = lazy(() => import("./VectorGlobe"));
const webgl = !!document.createElement("canvas").getContext("webgl2");
const Globe = lazy(() => import("./Globe"));
const all = records as Company[];
const unique = (items: string[]) => [...new Set(items)].sort();
const countries = unique(all.map((c) => c.country));
const industries = unique(all.map((c) => c.industry));
class Guard extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
function Badge({ c }: { c: Company }) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      className="badge"
      style={
        { "--h": (c.name.charCodeAt(0) * 47) % 360 } as React.CSSProperties
      }
    >
      {c.logo && !broken ? (
        <img
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          src={c.logo}
        />
      ) : (
        c.name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}
function Details({ c, close }: { c: Company; close: () => void }) {
  const fields = {
    Status: "Private · Active",
    Industry: c.industry,
    Focus: c.subindustry,
    Founded: c.founded,
    Founders: c.founders?.join(", "),
    Model: c.businessModel,
    Team: c.teamSize,
    Stage: c.fundingStage,
    Funding: c.totalFunding,
    Valuation: c.valuation,
  };
  return (
    <article>
      <button className="back" onClick={close}>
        <X size={16} /> Close details
      </button>
      <Badge c={c} />
      <h2>{c.name}</h2>
      <p>{c.description}</p>
      <a className="visit" target="_blank" rel="noreferrer" href={c.website}>
        Visit website
      </a>{" "}
      {c.linkedin && (
        <a href={c.linkedin} target="_blank" rel="noreferrer">
          LinkedIn
        </a>
      )}
      <h3>
        <MapPin size={16} /> Headquarters
      </h3>
      <p>{c.address}</p>
      <small>
        {c.country} · Approximate{" "}
        {c.precision === "city" ? "city center" : "address"}
      </small>
      <dl>
        {Object.entries(fields).map(
          ([k, v]) =>
            v && (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ),
        )}
      </dl>
      <h3>Sources</h3>
      <small>Reviewed {c.verified}</small>
      {c.sources.map((url) => (
        <a
          key={url}
          className="source"
          href={url}
          rel="noreferrer"
          target="_blank"
        >
          {new URL(url).hostname}
        </a>
      ))}
    </article>
  );
}
export default function App() {
  const [dark, setDark] = useState(
    localStorage.getItem("atlas-theme") !== "light",
  );
  const [query, search] = useState(""),
    [country, chooseCountry] = useState(""),
    [industry, chooseIndustry] = useState("");
  const [active, select] = useState<Company | null>(null),
    [place, group] = useState("");
  const [expanded, expand] = useState(false);
  const [revision, restart] = useState(0);
  const [useVector, fallback] = useState(!webgl);

  const results = useMemo(
    () =>
      all.filter(
        (c) =>
          (!country || c.country === country) &&
          (!industry || c.industry === industry) &&
          (!place || place === c.city + ", " + c.country) &&
          [
            c.name,
            c.city,
            c.region,
            c.country,
            c.industry,
            c.description,
            c.subindustry,
          ]
            .join(" ")
            .toLowerCase()
            .includes(query.trim().toLowerCase()),
      ),
    [country, industry, place, query],
  );
  function reset() {
    search("");
    chooseCountry("");
    chooseIndustry("");
    group("");
    select(null);
  }
  function open(c: Company) {
    select(c);
    expand(true);
  }
  function marker(id: string) {
    const c = results.find((x) => x.id === id);
    if (!c) return;
    if (
      results.filter((x) => x.city === c.city && x.country === c.country)
        .length > 1
    ) {
      select(null);
      group(c.city + ", " + c.country);
      expand(true);
    } else open(c);
  }
  const props = { companies: results, active, place, revision, onPick: marker };
  const vector = <VectorGlobe {...props} />;
  return (
    <main
      className={dark ? "dark" : ""}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          select(null);
          expand(false);
        }
      }}
    >
      <header>
        <Globe2 size={30} />
        <h1>Startup Orbit</h1>
        <span>
          {all.length} companies &nbsp; / &nbsp; {countries.length} countries
        </span>
        <button
          aria-label="Toggle theme"
          onClick={() => {
            localStorage.setItem("atlas-theme", dark ? "light" : "dark");
            setDark(!dark);
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
      </header>
      <section aria-label="Startup globe">
        <Suspense fallback={<p className="error">Loading globe…</p>}>
          {!useVector ? (
            <Guard fallback={vector}>
              <Globe onUnavailable={() => fallback(true)} {...props} />
            </Guard>
          ) : (
            vector
          )}
        </Suspense>
        <button
          className="home"
          title="Reset globe and filters"
          aria-label="Reset globe"
          onClick={() => {
            restart(revision + 1);
            reset();
          }}
        >
          <LocateFixed size={18} />
        </button>
        <div className="credits">
          City estimates ·{" "}
          <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
            GeoNames
          </a>{" "}
          <a
            href="https://creativecommons.org/licenses/by/4.0/"
            target="_blank"
            rel="noreferrer"
          >
            CC BY 4.0
          </a>
          {all.some((c) => c.sources.includes("https://www.geoapify.com/")) && (
            <a href="https://www.geoapify.com/"> · Geoapify</a>
          )}
        </div>
      </section>
      <aside className={expanded ? "open" : ""}>
        <button className="handle" onClick={() => expand(!expanded)}>
          <ListFilter size={16} />
          {active?.name || place || "Directory"} · {results.length}
          <ChevronDown size={18} />
        </button>
        {active ? (
          <Details key={active.id} c={active} close={() => select(null)} />
        ) : (
          <>
            {place ? (
              <div className="location-list">
                <button aria-label="Close location" onClick={() => group("")}>
                  <X size={18} />
                </button>
                <h2>
                  {results.length} companies in {results[0]?.city}
                </h2>
                <small>
                  Grouped by headquarters city · {results[0]?.country}
                </small>
              </div>
            ) : (
              <div className="filters">
                <label>
                  <Search size={19} />
                  <input
                    type="search"
                    value={query}
                    placeholder="Search startups or cities"
                    aria-label="Search startups or cities"
                    onFocus={() => expand(true)}
                    onChange={(e) => {
                      group("");
                      search(e.target.value);
                    }}
                  />
                </label>
                <div className="pair">
                  {[countries, industries].map((options, i) => (
                    <div key={i}>
                      <select
                        aria-label={i ? "Industry" : "Country"}
                        value={i ? industry : country}
                        onChange={(e) => {
                          group("");
                          (i ? chooseIndustry : chooseCountry)(e.target.value);
                          expand(true);
                        }}
                      >
                        <option value="">
                          {i ? "All industries" : "All countries"}
                        </option>
                        {options.map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                      <ChevronDown size={15} />
                    </div>
                  ))}
                </div>
                <div className="count">
                  <strong>
                    {place || "Companies"} · {results.length}
                  </strong>
                  {(query || country || industry || place) && (
                    <button onClick={reset}>
                      <RotateCcw size={14} /> Reset
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="rows" key={place + country + industry + query}>
              {!results.length && (
                <p>No matches. Try a different city or clear the filters.</p>
              )}
              {results.map((c) => (
                <button key={c.id} onClick={() => open(c)}>
                  <Badge c={c} />
                  <span>
                    <b>{c.name}</b>
                    <small>
                      {c.city}, {c.country}
                    </small>
                  </span>
                  <em>
                    {c.industry}
                    {place && c.founded && <small>Founded {c.founded}</small>}
                  </em>
                </button>
              ))}
            </div>
          </>
        )}
      </aside>
    </main>
  );
}
