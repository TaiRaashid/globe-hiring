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
  job_id?: string;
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
      query.job_id
        ? "/rest/v1/rpc/orbit_shared_job"
        : query.page_size
          ? "/rest/v1/rpc/orbit_jobs_page"
          : "/rest/v1/rpc/orbit_search_jobs",
      host,
    ),
    {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify(query.job_id ? { job_id: query.job_id } : query),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    },
  );
  if (!response.ok) throw new Error("Search unavailable");
  const rows: Job[] = await response.json();
  if (
    !Array.isArray(rows) ||
    (query.job_id &&
      (rows.length > 1 || rows.some((row) => row.id !== query.job_id))) ||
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

const listFields = [
  "requiredSkills",
  "preferredSkills",
  "techStack",
  "responsibilities",
  "education",
  "languages",
] as const;
type Detail = Partial<Record<(typeof listFields)[number], string[]>> & {
  experienceMinYears?: number;
  experienceMaxYears?: number;
  equivalentExperienceAccepted?: boolean;
};
export async function loadDetail(
  id: string,
  signal: AbortSignal,
): Promise<Detail | null> {
  const response = await fetch(new URL("/rest/v1/rpc/orbit_job_detail", host), {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ job_id: id }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw new Error("Details unavailable");
  const result = await response.json();
  if (result == null) return null;
  if (typeof result !== "object" || Array.isArray(result))
    throw new Error("Invalid details");
  const detail: Detail = {};
  for (const field of listFields) {
    const items = result[field];
    if (items === undefined) continue;
    if (!Array.isArray(items) || !items.every((x) => typeof x === "string"))
      throw new Error("Invalid details");
    if (items.length) detail[field] = items;
  }
  for (const field of ["experienceMinYears", "experienceMaxYears"] as const) {
    if (Number.isFinite(result[field])) detail[field] = result[field];
  }
  if (result.equivalentExperienceAccepted === true)
    detail.equivalentExperienceAccepted = true;
  return Object.keys(detail).length ? detail : null;
}
