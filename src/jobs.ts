const host = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const jobsEnabled = Boolean(host && key?.startsWith("sb_publishable_"));

export type Job = {
  id: string;
  company_id: string;
  company: string;
  title: string;
  workplace: string;
  employment: string;
  seniority: string;
  india: string;
  location_text: string | null;
  apply_url: string;
  source_url: string;
  verified: string;
};
type Query = {
  employer?: string;
  page: number;
  page_size?: number;
  q?: string;
  remote_only?: boolean;
  india_only?: boolean;
  kind?: string | null;
};

export async function searchJobs(
  query: Query,
  signal?: AbortSignal,
): Promise<Job[]> {
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(
    new URL(
      query.page_size
        ? "/rest/v1/rpc/orbit_jobs_page"
        : "/rest/v1/rpc/orbit_search_jobs",
      host,
    ),
    {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify(query),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    },
  );
  if (!response.ok) throw new Error("Search unavailable");
  const rows: Job[] = await response.json();
  if (
    !Array.isArray(rows) ||
    rows.some(
      (row) =>
        !row.id ||
        !row.title ||
        !row.company ||
        !row.verified ||
        [row.apply_url, row.source_url].some(
          (url) => new URL(url).protocol !== "https:",
        ),
    )
  )
    throw new Error("Invalid listing");
  return rows;
}
