import { entry } from "./discovery";
import CopyLink from "./CopyLink";
import { SaveButton } from "./Account";
import RoleInfo from "./RoleInfo";
import Pager from "./Pager";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  PanelLeftClose,
  PanelLeftOpen,
  ArrowUpRight,
  MapPin,
  Search,
  Globe2,
  Check,
  Bookmark,
} from "lucide-react";
import type { Company } from "./company";
import Badge from "./Badge";
import { type Job, searchJobs } from "./jobs";
import "./jobs.css";

type Props = { companies: Company[]; onLocate: (c: Company) => void };
const initial = entry(location.pathname);
const defaults = { q: "", remote_only: false, india_only: false, kind: "" };
type Filters = typeof defaults;
const storageKey = "orbit.saved-searches.v1";
function readSearches(): Filters[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (x) =>
          x &&
          typeof x.q === "string" &&
          typeof x.kind === "string" &&
          typeof x.remote_only === "boolean" &&
          typeof x.india_only === "boolean",
      )
      .map(({ q, remote_only, india_only, kind }) => ({
        q,
        remote_only,
        india_only,
        kind,
      }));
  } catch {
    return [];
  }
}
function describe(f: Filters) {
  return [
    f.q.trim(),
    f.kind,
    f.remote_only && "Remote",
    f.india_only && "Open to India",
  ]
    .filter(Boolean)
    .join(" · ");
}
function label(value: string) {
  return !value || value === "unknown" ? "" : value.replaceAll("_", " ");
}

export default function Jobs(props: Props) {
  const [size, resize] = useState(25);
  const [filters, change] = useState(initial.filters);
  const [shared, share] = useState(initial.jobId);
  function set(next: Filters) {
    if (initial.jobs) history.replaceState(null, "", "/jobs/");
    share("");
    change(next);
  }
  const [saved, save] = useState(readSearches);
  const [temporary, warn] = useState(false);
  const index = saved.findIndex(
    (f) => JSON.stringify(f) === JSON.stringify(filters),
  );
  function toggle() {
    const next =
      index < 0 ? [filters, ...saved] : saved.filter((_, i) => i !== index);
    save(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      warn(false);
    } catch {
      warn(true);
    }
  }
  return (
    <div className="job-board">
      <div className="job-heading">
        <h2>Job board</h2>
        <select
          aria-label="Saved searches"
          value={index < 0 ? "" : index}
          onChange={(e) => set(saved[Number(e.target.value)])}
        >
          <option disabled value="">
            Saved ({saved.length})
          </option>
          {saved.map((f, i) => (
            <option key={i} value={i}>
              {describe(f)}
            </option>
          ))}
        </select>
        <button
          className="discover"
          disabled={!describe(filters)}
          aria-pressed={index >= 0}
          title={
            index >= 0
              ? "Remove saved search"
              : "Save these filters on this browser"
          }
          onClick={toggle}
        >
          <Bookmark size={16} fill={index >= 0 ? "currentColor" : "none"} />
          {index >= 0 ? "Unsave" : "Save search"}
        </button>
        {temporary && <small role="status">Saved for this tab only</small>}
      </div>
      <div className="job-tools">
        <label>
          <Search size={19} />
          <input
            type="search"
            aria-label="Search jobs"
            maxLength={100}
            placeholder="Role, skill, company or city"
            value={filters.q}
            onChange={(e) => set({ ...filters, q: e.target.value })}
          />
        </label>
        <div className="job-filters">
          <select
            aria-label="Employment type"
            value={filters.kind}
            onChange={(e) => set({ ...filters, kind: e.target.value })}
          >
            <option value="">All types</option>
            <option value="full-time">Full-time</option>
            <option value="internship">Internship</option>
            <option value="contract">Contract</option>
            <option value="part-time">Part-time</option>
            <option value="temporary">Temporary</option>
            <option value="other">Other</option>
            <option value="unknown">Unspecified</option>
          </select>
          {(["remote_only", "india_only"] as const).map((k) => (
            <button
              key={k}
              aria-pressed={filters[k]}
              onClick={() => set({ ...filters, [k]: !filters[k] })}
            >
              {filters[k] && <Check size={14} />}
              {k === "remote_only" ? "Remote" : "Open to India"}
            </button>
          ))}
          <button onClick={() => set(defaults)}>Reset</button>
        </div>
      </div>
      <Results
        size={size}
        resize={resize}
        key={JSON.stringify([filters, shared])}
        shared={shared}
        clearShared={() => set(defaults)}
        filters={filters}
        {...props}
      />
    </div>
  );
}

function Results({
  shared,
  clearShared,
  size,
  resize,
  filters,
  companies,
  onLocate,
}: Props & {
  shared: string;
  clearShared: () => void;
  filters: Filters;
  size: number;
  resize: (n: number) => void;
}) {
  const [reading, read] = useState(false);
  const [jobs, update] = useState<Job[]>([]);
  const [selected, select] = useState<Job | null>(null);
  const [page, paginate] = useState(0);
  const [status, setStatus] = useState<"loading" | "error" | "done" | "more">(
    "loading",
  );
  const back = useRef<HTMLButtonElement>(null);
  const last = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (status !== "loading") return;
    const controller = new AbortController();
    const timeout = setTimeout(
      async () => {
        try {
          const rows = await searchJobs(
            {
              ...filters,
              job_id: shared || undefined,
              q: filters.q.trim(),
              kind: filters.kind || null,
              page,
              page_size: size,
            },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          update(rows.slice(0, size));
          if (shared) select(rows[0] ?? null);
          setStatus(rows.length > size ? "more" : "done");
        } catch {
          if (!controller.signal.aborted) setStatus("error");
        }
      },
      !page && filters.q ? 300 : 0,
    );
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [filters, page, status, size, shared]);
  const job = selected ?? jobs[0];
  const company = companies.find((c) => c.id === job?.company_id);
  function close() {
    if (shared) {
      clearShared();
      return;
    }
    select(null);
    requestAnimationFrame(() => last.current?.focus());
  }
  return (
    <div
      className={
        "job-results" +
        (reading ? " reading" : "") +
        (selected ? " chosen" : "")
      }
      onKeyDown={(e) => {
        if (selected && e.key === "Escape") close();
      }}
    >
      <div className="job-column">
        <div
          key={page + "-" + size}
          className="job-list"
          aria-label="Job results"
          role="region"
        >
          {shared && (
            <button className="orbit-save" onClick={clearShared}>
              Browse all jobs
            </button>
          )}
          {!shared && jobs.length > 0 && (
            <div className="job-count">
              Open roles · {page * size + 1}–{page * size + jobs.length}
            </div>
          )}
          {jobs.map((j) => {
            const employer = companies.find((c) => c.id === j.company_id);
            return (
              <button
                className="job-row"
                key={j.id}
                aria-current={job.id === j.id}
                onClick={(e) => {
                  last.current = e.currentTarget;
                  select(j);
                  requestAnimationFrame(() => back.current?.focus());
                }}
              >
                {employer && <Badge c={employer} />}
                <span>
                  <small>{j.company}</small>
                  <strong>{j.title}</strong>
                  <small>
                    {[j.location_text, label(j.workplace)]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
              </button>
            );
          })}
          <div className="job-state" role="status">
            {status === "loading"
              ? "Searching…"
              : status === "error"
                ? "Couldn’t load jobs. "
                : !jobs.length
                  ? shared
                    ? "This job is no longer available. Browse all jobs for current openings."
                    : "No matching openings. Try fewer words or reset filters."
                  : null}
            {status === "error" && (
              <button onClick={() => setStatus("loading")}>Retry</button>
            )}
          </div>
        </div>
        {!shared && (
          <Pager
            name="jobs"
            page={page}
            size={size}
            more={status === "more"}
            busy={status === "loading"}
            change={(p, n) => {
              update([]);
              select(null);
              resize(n);
              paginate(p);
              setStatus("loading");
            }}
          />
        )}
      </div>
      {job && (
        <div
          key={job.id}
          className="job-detail"
          role="region"
          aria-label="Job details"
        >
          <button
            className="read-mode"
            aria-expanded={!reading}
            onClick={() => read(!reading)}
          >
            {reading ? (
              <PanelLeftOpen size={16} />
            ) : (
              <PanelLeftClose size={16} />
            )}
            {reading ? "Show results" : "Hide results"}
          </button>
          <button ref={back} className="back" onClick={close}>
            <ArrowLeft size={16} />
            All results
          </button>
          <div className="job-brand">
            {company && <Badge c={company} />} {job.company}
          </div>
          <h2>{job.title}</h2>
          <div className="job-place">
            <MapPin size={17} />
            {job.location_text || "See listing for location"}
          </div>
          <div className="job-tags">
            {[
              label(job.workplace),
              label(job.employment),
              label(job.seniority),
              job.india === "eligible" ? "Open to India" : "",
            ]
              .filter(Boolean)
              .map((tag, i) => (
                <span key={i}>{tag}</span>
              ))}
          </div>
          <a
            className="visit"
            target="_blank"
            rel="noreferrer"
            href={job.apply_url}
          >
            Apply on company site <ArrowUpRight size={17} />
          </a>
          <SaveButton kind="job" id={job.id} />
          <CopyLink key={job.id} kind="job" id={job.id} />
          <small>
            Checked {job.verified.slice(0, 10)} ·{" "}
            <a href={job.source_url} target="_blank" rel="noreferrer">
              Original listing
            </a>
          </small>
          <RoleInfo key={job.id} id={job.id} />
          {company && (
            <div className="job-about">
              <h3>About {company.name}</h3>
              <p>{company.description}</p>
              <button onClick={() => onLocate(company)}>
                <Globe2 size={17} />
                View headquarters in {company.city}, {company.country}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
