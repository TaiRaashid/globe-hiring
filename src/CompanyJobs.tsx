import { useState } from "react";

import { jobsEnabled, searchJobs, pageSize, type Job } from "./jobs";

export default function CompanyJobs({ employer }: { employer: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [page, setPage] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">(
    "idle",
  );
  const [more, setMore] = useState(true);
  if (!jobsEnabled) return null;

  async function load() {
    setState("loading");
    try {
      const batch = await searchJobs({ employer, page });
      setJobs((old) => [
        ...new Map([...old, ...batch].map((j) => [j.id, j])).values(),
      ]);
      setPage(page + 1);
      setMore(batch.length === pageSize);
      setState("ready");
    } catch {
      setState("failed");
    }
  }

  return (
    <div aria-label="Open positions" className="my-4">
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
          <small>Checked {j.verified.slice(0, 10)}</small>
        </div>
      ))}
      <div role="status">
        {state === "failed" && "Openings are temporarily unavailable."}
        {state === "ready" && !jobs.length && "No recently verified openings."}
      </div>
      {more && (
        <button
          type="button"
          onClick={load}
          disabled={state === "loading"}
          className="rounded-lg border border-current/25 px-3 py-2 text-sm font-semibold hover:underline"
        >
          {state === "loading"
            ? "Loading…"
            : state === "failed"
              ? "Retry"
              : page
                ? "More positions"
                : "View open positions"}
        </button>
      )}
    </div>
  );
}
