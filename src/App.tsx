import CompanyJobs from "./CompanyJobs";
import { lazy, Suspense, useMemo, useState } from "react";
import Globe from "./components/globe/Globe";
import {
  Github,
  BriefcaseBusiness,
  Shuffle,
  ArrowUpRight,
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

import { jobsEnabled } from "./jobs";
import Badge from "./Badge";
import CityTrips from "./CityTrips";
const Jobs = lazy(() => import("./Jobs"));
const all = records as Company[];
const unique = (items: string[]) => [...new Set(items)].sort();
const countries = unique(all.map((c) => c.country));
const industries = unique(all.map((c) => c.industry));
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
      <CompanyJobs key={c.id} employer={c.id} />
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
  const [view, setView] = useState<"initial" | "jobs" | "globe">("initial");
  const browsing = view === "jobs";
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem("atlas-theme") !== "light";
    } catch {
      return true;
    }
  });
  const [query, search] = useState(""),
    [country, chooseCountry] = useState(""),
    [industry, chooseIndustry] = useState("");
  const [active, select] = useState<Company | null>(null),
    [place, group] = useState("");
  const [expanded, expand] = useState(false);
  const [revision, restart] = useState(0);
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
  return (
    <main
      className={dark ? "dark" : ""}
      onKeyDown={(e) => {
        if (!browsing && e.key === "Escape") {
          select(null);
          expand(false);
        }
      }}
    >
      <header>
        <img
          className="planet"
          alt=""
          src="/orbit.svg"
          width="44"
          height="44"
        />
        <h1>Startup Orbit</h1>
        {jobsEnabled && (
          <nav aria-label="Explore">
            <button aria-pressed={!browsing} onClick={() => setView("globe")}>
              <Globe2 size={18} />
              Globe
            </button>
            <button aria-pressed={browsing} onClick={() => setView("jobs")}>
              <BriefcaseBusiness size={18} />
              Jobs
            </button>
          </nav>
        )}
        <span>
          {all.length} companies &nbsp; / &nbsp; {countries.length} countries
        </span>
        <a
          className="source-link"
          href="https://github.com/TaiRaashid/globe-hiring"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="View source on GitHub"
          title="View source on GitHub"
        >
          <Github size={20} />
        </a>
        <button
          aria-label="Toggle theme"
          onClick={() => {
            try {
              localStorage.setItem("atlas-theme", dark ? "light" : "dark");
            } catch {
              /* Storage may be blocked in embedded views. */
            }
            setDark(!dark);
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
      </header>
      <section aria-label="Startup globe" inert={browsing}>
        <Globe {...props} />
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
      <aside inert={browsing} className={expanded ? "open" : ""}>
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
                <div className="guide-title">
                  <h2>Explore startups</h2>
                  <button
                    className="discover"
                    disabled={!results.length}
                    onClick={() =>
                      open(results[Math.floor(Math.random() * results.length)])
                    }
                  >
                    <Shuffle size={15} />
                    Surprise me
                  </button>
                </div>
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
                {!query && !industry && !country && (
                  <div className="trip-wrap">
                    <h3>Startup hubs</h3>
                    <CityTrips
                      companies={all}
                      visit={(city) => {
                        group(city);
                        expand(true);
                      }}
                    />
                  </div>
                )}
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
                  <ArrowUpRight size={15} className="row-arrow" />
                </button>
              ))}
            </div>
          </>
        )}
      </aside>
      {view !== "initial" && (
        <div className="jobs-shell" hidden={!browsing}>
          <Suspense fallback={<p role="status">Loading jobs…</p>}>
            <Jobs
              companies={all}
              onLocate={(c) => {
                reset();
                open(c);
                setView("globe");
              }}
            />
          </Suspense>
        </div>
      )}
    </main>
  );
}
