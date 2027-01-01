import { entry } from "./discovery";
import CopyLink from "./CopyLink";
import Account, { AccountButton, SaveButton } from "./Account";
import Pager from "./Pager";
import {
  PanelLeftClose,
  PanelLeftOpen,
  ArrowLeft,
  Building2,
  BookOpen,
} from "lucide-react";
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
const initial = entry(location.pathname);
const sharedCompany = all.find((c) => c.id === initial.companyId) ?? null;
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
    <article className="profile">
      <button className="back" onClick={close}>
        <ArrowLeft size={16} />
        Back to companies
      </button>
      <div className="identity">
        <div className="profile-name">
          <Badge c={c} />
          <div>
            <h2>{c.name}</h2>
            <small>{c.industry}</small>
          </div>
        </div>
        <p>{c.description}</p>
        <div className="links">
          <a
            className="visit"
            target="_blank"
            rel="noreferrer"
            href={c.website}
          >
            Visit website <ArrowUpRight size={16} />
          </a>
          <SaveButton kind="company" id={c.id} />
          <CopyLink key={c.id} kind="company" id={c.id} />
          {c.linkedin && (
            <a href={c.linkedin} target="_blank" rel="noreferrer">
              LinkedIn ↗
            </a>
          )}
        </div>
      </div>
      {jobsEnabled && <CompanyJobs key={c.id} employer={c.id} />}
      <div className="facts">
        <h3>
          <MapPin size={17} />
          Headquarters
        </h3>
        <strong>
          {c.city}, {c.country}
        </strong>
        {c.precision !== "city" && <p>{c.address}</p>}
        <small>
          {c.precision === "city"
            ? "Approximate city center"
            : "Approximate address"}
        </small>
      </div>
      <div className="facts">
        <h3>
          <Building2 size={17} />
          Company overview
        </h3>
        <dl>
          {Object.entries(fields).map(
            ([k, v]) =>
              v != null &&
              v !== "" && (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ),
          )}
        </dl>
      </div>
      <details className="facts">
        <summary>
          <BookOpen size={16} />
          Sources · {c.sources.length}
        </summary>
        <small>Reviewed {c.verified}</small>
        {c.sources.map((url) => (
          <a
            key={url}
            className="source"
            href={url}
            rel="noreferrer"
            target="_blank"
          >
            {new URL(url).hostname} ↗
          </a>
        ))}
      </details>
    </article>
  );
}
export default function App() {
  const [view, setView] = useState<"initial" | "jobs" | "globe">(
    jobsEnabled && initial.jobs ? "jobs" : "initial",
  );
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
  const [active, select] = useState<Company | null>(sharedCompany),
    [place, group] = useState("");
  const [collapsed, collapse] = useState(false);
  const [page, paginate] = useState(0);
  const [size, resize] = useState(25);
  const [expanded, expand] = useState(Boolean(sharedCompany));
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
    paginate(0);
    search("");
    chooseCountry("");
    chooseIndustry("");
    group("");
    select(null);
  }
  function open(c: Company) {
    collapse(false);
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
      collapse(false);
      paginate(0);
      group(c.city + ", " + c.country);
      expand(true);
    } else open(c);
  }
  const props = { companies: results, active, place, revision, onPick: marker };
  return (
    <main
      className={(dark ? "dark" : "") + (collapsed ? " collapsed" : "")}
      onKeyDown={(e) => {
        if (!browsing && e.key === "Escape") {
          select(null);
          expand(false);
        }
      }}
    >
      <Account
        companies={all}
        locate={(c) => {
          reset();
          open(c);
          setView("globe");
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
          {jobsEnabled && <AccountButton />}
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
          {(!initial.jobs || view === "globe" || !jobsEnabled) && (
            <Globe {...props} />
          )}
          <button
            className="fold"
            aria-controls="directory"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Show directory" : "Hide directory"}
            onClick={() => collapse(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={19} />
            ) : (
              <PanelLeftClose size={19} />
            )}
          </button>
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
            <a href="/about/">About</a> · <a href="/privacy/">Privacy</a> · City
            estimates ·{" "}
            <a
              href="https://www.geonames.org/"
              target="_blank"
              rel="noreferrer"
            >
              GeoNames
            </a>{" "}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noreferrer"
            >
              CC BY 4.0
            </a>
            {all.some((c) =>
              c.sources.includes("https://www.geoapify.com/"),
            ) && <a href="https://www.geoapify.com/"> · Geoapify</a>}
          </div>
        </section>
        <aside
          id="directory"
          inert={browsing}
          className={expanded ? "open" : ""}
        >
          <button
            aria-expanded={expanded}
            className="handle"
            onClick={() => expand(!expanded)}
          >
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
                  <button
                    aria-label="Close location"
                    onClick={() => {
                      paginate(0);
                      group("");
                    }}
                  >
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
                        open(
                          results[Math.floor(Math.random() * results.length)],
                        )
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
                        paginate(0);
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
                            paginate(0);
                            group("");
                            (i ? chooseIndustry : chooseCountry)(
                              e.target.value,
                            );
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
                          paginate(0);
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
              <div
                className="rows"
                key={JSON.stringify([
                  place,
                  country,
                  industry,
                  query,
                  page,
                  size,
                ])}
              >
                {!results.length && (
                  <p>No matches. Try a different city or clear the filters.</p>
                )}
                {results.slice(page * size, (page + 1) * size).map((c) => (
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
              <Pager
                name="companies"
                total={results.length}
                size={size}
                page={page}
                change={(p, n) => {
                  paginate(p);
                  resize(n);
                }}
              />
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
      </Account>
    </main>
  );
}
