import { useState } from "react";

const host = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
type Job = {
  id: string;
  title: string;
  workplace: string;
  location_text: string | null;
  apply_url: string;
  verified: string;
};

export default function CompanyJobs({ employer }: { employer: string }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [page, setPage] = useState(0);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [more, setMore] = useState(true);
  if (!host || !key?.startsWith("sb_publishable_")) return null;

  async function load() {
    setState("loading");
    try {
      const response = await fetch(new URL("/rest/v1/rpc/orbit_search_jobs", host), {
        method: "POST",
        headers: { apikey: key, "Content-Type": "application/json" },
        body: JSON.stringify({ employer, page }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error();
      const batch: Job[] = await response.json();
      if (!Array.isArray(batch) || batch.some(j => new URL(j.apply_url).protocol !== "https:"))
        throw new Error();
      setJobs(old => [...new Map([...old, ...batch].map(j => [j.id, j])).values()]);
      setPage(page + 1);
      setMore(batch.length === 20);
      setState("ready");
    } catch {
      setState("failed");
    }
  }

  return (
    <section aria-label="Open positions" className="my-4">
      {jobs.map(j => (
        <div className="py-3 border-t border-current/10" key={j.id}>
          <a href={j.apply_url} target="_blank" rel="noreferrer" className="font-semibold">
            {j.title} ↗
          </a>
          <div className="text-sm">{[j.location_text, j.workplace !== "unknown" && j.workplace].filter(Boolean).join(" · ")}</div>
          <small>Checked {j.verified.slice(0, 10)}</small>
        </div>
      ))}
      <div role="status">
        {state === "failed" && "Openings are temporarily unavailable."}
        {state === "ready" && !jobs.length && "No recently verified openings."}
      </div>
      {more && (
        <button type="button" onClick={load} disabled={state === "loading"}
          className="rounded-lg border border-current/25 px-3 py-2 text-sm font-semibold hover:underline">
          {state === "loading" ? "Loading…" : state === "failed" ? "Retry" : page ? "More positions" : "View open positions"}
        </button>
      )}
    </section>
  );
}
