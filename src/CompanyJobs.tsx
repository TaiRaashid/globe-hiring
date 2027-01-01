import CopyLink from "./CopyLink";
import { SaveButton } from "./Account";
import Pager from "./Pager";
import { useState } from "react";

import { jobsEnabled, searchJobs, type Job } from "./jobs";

export default function CompanyJobs({ employer }: { employer: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [size, resize] = useState(25);
  const [page, setPage] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">(
    "idle",
  );
  const [more, setMore] = useState(true);
  if (!jobsEnabled) return null;

  async function load(p = page, n = size) {
    setJobs([]);
    setPage(p);
    resize(n);
    setState("loading");
    try {
      const batch = await searchJobs({ employer, page: p, page_size: n });
      setJobs(batch.slice(0, n));
      setMore(batch.length > n);
      setState("ready");
    } catch {
      setState("failed");
    }
  }

  return (
    <div aria-label="Open positions" className="facts openings">
      <h3>Open positions</h3>
      <div className="position-list" key={page + "-" + size}>
        {jobs.map((j) => (
          <div className="py-3 border-t border-current/10" key={j.id}>
            <a
              href={j.apply_url}
              target="_blank"
              rel="noreferrer"
              className="font-semibold"
            >
              {j.title} ↗
            </a>
            <div className="text-sm">
              {[j.location_text, j.workplace !== "unknown" && j.workplace]
                .filter(Boolean)
                .join(" · ")}
            </div>
            <SaveButton kind="job" id={j.id} />
            <CopyLink key={j.id} kind="job" id={j.id} />
            <small>Checked {j.verified.slice(0, 10)}</small>
          </div>
        ))}
      </div>
      <div role="status">
        {state === "failed" && "Openings are temporarily unavailable."}
        {state === "ready" && !jobs.length && "No recently verified openings."}
      </div>
      {state !== "ready" && (
        <button
          className="view-openings"
          onClick={() => load()}
          disabled={state === "loading"}
        >
          {state === "loading"
            ? "Loading…"
            : state === "failed"
              ? "Retry"
              : "View open positions"}
        </button>
      )}
      {(page > 0 || (state === "ready" && more) || size > 25) && (
        <Pager
          name="openings"
          size={size}
          page={page}
          busy={state === "loading"}
          more={more && state === "ready"}
          change={load}
        />
      )}
    </div>
  );
}
