import { useState } from "react";
import type { FormEvent } from "react";

type Request = <T>(path: string, token: string, init?: RequestInit) => Promise<T>;
type Location = { city: string; region: string | null; country: string; countryCode: string | null; latitude: number; longitude: number; isHeadquarters: boolean };
type Company = { id: string; name: string; description: string; websiteUrl: string | null; logoUrl: string | null; careersUrl: string | null; foundedYear: number | null; workMode: string | null; teamSizeLabel: string | null; fundingStage: string | null; fundingTotal: number; fundingValuation: number | null; verificationStatus: string; locations: Location[]; sources: { sourceKey: string; externalId: string | null; externalUrl: string | null; rawData: unknown }[] };
type Job = { id: string; title: string; description: string; locationText: string | null; workplaceType: string | null; employmentType: string | null; salaryMin: number | null; salaryMax: number | null; salaryCurrency: string | null; applyUrl: string | null; sourceUrl: string | null; status: string; postedAt: string | null; expiresAt: string | null };
type Page<T> = { data: T[]; pagination: { hasMore: boolean; total?: number } };
const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const buttonClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-40";
const primary = "rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-40";
const companyFields = [["name", "Company name"], ["websiteUrl", "Official website"], ["careersUrl", "Careers page URL"], ["logoUrl", "Logo URL"], ["foundedYear", "Founded year"], ["teamSizeLabel", "Team size"], ["fundingStage", "Funding stage"], ["fundingTotal", "Total funding (USD)"], ["fundingValuation", "Valuation (USD)"]] as const;
const jobFields = [["title", "Job title"], ["locationText", "Location"], ["workplaceType", "Workplace type"], ["employmentType", "Employment type"], ["salaryMin", "Minimum salary"], ["salaryMax", "Maximum salary"], ["salaryCurrency", "Salary currency"], ["applyUrl", "Apply URL"], ["sourceUrl", "Source URL"]] as const;
const headquartersFields = [["city", "City"], ["region", "Region / state"], ["country", "Country"], ["countryCode", "Country code (2 letters)"], ["latitude", "Latitude"], ["longitude", "Longitude"]] as const;
const numberFields = new Set(["foundedYear", "fundingTotal", "fundingValuation", "salaryMin", "salaryMax", "latitude", "longitude"]);
function Field({ name, label, value }: { name: string; label: string; value?: string | number | null | undefined }) {
  return <label className="block text-sm font-medium text-slate-700">{label}<input className={inputClass} name={name} defaultValue={value ?? ""} type={numberFields.has(name) ? "number" : name.endsWith("Url") ? "url" : "text"} step={name === "latitude" || name === "longitude" ? "any" : numberFields.has(name) ? "1" : undefined} required={name === "name" || name === "title"}/></label>;
}
function val(form: FormData, key: string) { return String(form.get(key) ?? "").trim(); }
function numeric(form: FormData, key: string) { const value = val(form, key); return value === "" ? null : Number(value); }
function toDateInput(value: string | null | undefined) { return value?.slice(0, 10) ?? ""; }
export function CompanyManagement({ token, request }: { token: string; request: Request }) {
  const [page, setPage] = useState<Page<Company> | null>(null);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(25);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [missing, setMissing] = useState("all");
  const [applied, setApplied] = useState({ query: "", status: "all", missing: "all", limit: 25 });
  const [company, setCompany] = useState<Company | null>(null);
  const [jobPage, setJobPage] = useState<Page<Job> | null>(null);
  const [jobOffset, setJobOffset] = useState(0);
  const [jobEdit, setJobEdit] = useState<Job | "new" | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(""); setNotice(""); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const load = async (next: number, filters = applied) => {
    const p = new URLSearchParams({ q: filters.query, status: filters.status, missing: filters.missing, limit: String(filters.limit), offset: String(next) });
    const result = await request<Page<Company>>(`/api/admin/companies?${p}`, token);
    setPage(result); setOffset(next); setApplied(filters);
    return result;
  };
  const loadJobs = async (id: string, next = 0) => {
    const p = new URLSearchParams({ companyId: id, limit: "50", offset: String(next) });
    setJobPage(await request<Page<Job>>(`/api/admin/jobs?${p}`, token)); setJobOffset(next);
  };
  const open = (c: Company) => { setCompany(c); setRevision(v => v + 1); setJobPage(null); setJobEdit(null); void run(() => loadJobs(c.id)); };
  const refreshCompany = async (id: string) => { const result = await load(offset); const updated = result.data.find(c => c.id === id); setCompany(updated ?? null); setRevision(v => v + 1); if (!updated) { setJobPage(null); setJobEdit(null); } };
  const saveCompany = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!company) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { description: val(form, "description"), workMode: val(form, "workMode") || null };
    for (const [key] of companyFields) body[key] = numberFields.has(key) ? (numeric(form, key) ?? (key === "fundingTotal" ? 0 : null)) : val(form, key) || null;
    const hqMode = val(form, "headquartersMode");
    if (hqMode === "remove") body.headquarters = null;
    if (hqMode === "save") {
      const latitude = numeric(form, "latitude"), longitude = numeric(form, "longitude");
      if (latitude === null || longitude === null) { setError("Enter both headquarters coordinates."); return; }
      body.headquarters = { city: val(form, "city"), region: val(form, "region"), country: val(form, "country"), countryCode: val(form, "countryCode"), latitude, longitude };
    }
    void run(async () => { await request(`/api/admin/companies/${encodeURIComponent(company.id)}`, token, { method: "PATCH", body: JSON.stringify(body) }); await refreshCompany(company.id); setNotice("Company saved."); });
  };
  const saveJob = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!company || !jobEdit) return;
    const form = new FormData(event.currentTarget);
    const body: Record<string, unknown> = { companyId: company.id, description: val(form, "description"), status: val(form, "status"), postedAt: val(form, "postedAt") === toDateInput(jobEdit === "new" ? null : jobEdit.postedAt) ? (jobEdit === "new" ? null : jobEdit.postedAt) : val(form, "postedAt") || null, expiresAt: val(form, "expiresAt") === toDateInput(jobEdit === "new" ? null : jobEdit.expiresAt) ? (jobEdit === "new" ? null : jobEdit.expiresAt) : val(form, "expiresAt") || null };
    for (const [key] of jobFields) body[key] = numberFields.has(key) ? numeric(form, key) : val(form, key) || null;
    void run(async () => { await request(jobEdit === "new" ? "/api/admin/jobs" : `/api/admin/jobs/${encodeURIComponent(jobEdit.id)}`, token, { method: jobEdit === "new" ? "POST" : "PATCH", body: JSON.stringify(body) }); setJobEdit(null); await loadJobs(company.id, jobOffset); setNotice("Job saved."); });
  };
  const changeVerification = (next: string) => { if (!company) return; void run(async () => { await request(`/api/admin/companies/${encodeURIComponent(company.id)}/verification`, token, { method: "PATCH", body: JSON.stringify({ verificationStatus: next }) }); await refreshCompany(company.id); setNotice(`Verification changed to ${next}.`); }); };
  const deleteCompany = () => {
    if (!company || window.prompt(`This permanently deletes ${company.name}, all its jobs, locations and source records. Type DELETE to confirm.`) !== "DELETE") return;
    void run(async () => { await request(`/api/admin/companies/${encodeURIComponent(company.id)}`, token, { method: "DELETE", body: JSON.stringify({ confirmId: company.id }) }); setCompany(null); setJobEdit(null); setJobPage(null); await load(0); setNotice("Company permanently deleted. A future source import may rediscover it."); });
  };
  const deleteJob = (job: Job) => { if (!company || !window.confirm(`Permanently delete ${job.title}?`)) return; void run(async () => { await request(`/api/admin/jobs/${encodeURIComponent(job.id)}`, token, { method: "DELETE", body: JSON.stringify({ confirmId: job.id }) }); setJobEdit(null); await loadJobs(company.id, jobOffset); setNotice("Job deleted."); }); };
  const hq = company?.locations.find(l => l.isHeadquarters);
  const editingJob = jobEdit === "new" ? undefined : jobEdit;
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
    <div><h2 className="font-semibold">Company &amp; job management</h2><p className="text-xs text-slate-500">Search all records, enrich company profiles, and manage their jobs.</p></div>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="rounded bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); setCompany(null); setJobEdit(null); setJobPage(null); void run(() => load(0, { query, status, missing, limit }).then(() => {})); }}>
      <label className="flex-1 text-sm">Company name or website<input className={inputClass} value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label className="text-sm">Verification<select className={inputClass} value={status} onChange={e => setStatus(e.target.value)}>{["all", "unverified", "verified", "rejected"].map(s => <option key={s}>{s}</option>)}</select></label>
      <label className="text-sm">Missing fields<select className={inputClass} value={missing} onChange={e => setMissing(e.target.value)}>{["all", "headquarters", "careers"].map(s => <option key={s}>{s}</option>)}</select></label>
      <label className="text-sm">Page size<select className={inputClass} value={limit} onChange={e => setLimit(Number(e.target.value))}>{[25, 50, 100].map(n => <option key={n}>{n}</option>)}</select></label>
      <button className={primary} disabled={busy}>Search / load</button>
    </form>
    {page && <><div className="flex items-center justify-between text-sm"><span>{page.data.length ? offset + 1 : 0}–{offset + page.data.length} of {page.pagination.total ?? "unknown"}</span><div className="flex gap-2"><button className={buttonClass} disabled={busy || offset === 0} onClick={() => void run(() => load(Math.max(0, offset - applied.limit)).then(() => {}))}>Previous</button><button className={buttonClass} disabled={busy || !page.pagination.hasMore} onClick={() => void run(() => load(offset + applied.limit).then(() => {}))}>Next</button></div></div><div className="max-h-96 divide-y overflow-auto rounded border border-slate-200">{page.data.map(c => <div key={c.id} className="flex items-center justify-between gap-3 p-3"><div><p className="font-medium">{c.name}</p><p className="text-xs text-slate-500">{c.verificationStatus} · {c.locations.some(l => l.isHeadquarters) ? "HQ set" : "Missing HQ"} · {c.careersUrl ? "Careers set" : "Missing careers"}</p></div><button disabled={busy} className={buttonClass} onClick={() => open(c)}>Manage</button></div>)}</div></>}
    {company && <div className="space-y-5 border-t pt-4" key={`${company.id}-${revision}`}><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold">{company.name} · {company.verificationStatus}</h3><button className={buttonClass} onClick={() => setCompany(null)} disabled={busy}>Close editor</button></div>
      <form onSubmit={saveCompany} className="space-y-4"><fieldset disabled={busy} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{companyFields.map(([key, label]) => <Field key={key} name={key} label={label} value={company[key]}/>)}<label className="text-sm">Work mode<select name="workMode" className={inputClass} defaultValue={company.workMode ?? ""}><option value="">Unknown</option><option value="remote">Remote</option><option value="hybrid">Hybrid</option><option value="on_site">On site</option></select></label></div><label className="block text-sm">Description<textarea className={inputClass} name="description" rows={4} defaultValue={company.description}/></label>
      <div className="space-y-2 rounded-lg border p-3"><h4 className="font-semibold">Headquarters</h4><label className="block text-sm">Location action<select className={inputClass} name="headquartersMode" defaultValue="keep"><option value="keep">Leave unchanged</option><option value="save">Add / update headquarters</option><option value="remove">Remove headquarters (unpublishes company)</option></select></label><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{headquartersFields.map(([key,label]) => <Field key={key} name={key} label={label} value={hq?.[key]}/>)}</div><p className="text-xs text-slate-500">Choose Add / update to save coordinates; otherwise existing headquarters are unchanged. Use a reliable location reference. Funding is stored in USD whole units; zero means not recorded.</p></div><button className={primary}>Save company</button></fieldset></form>
      <div className="flex flex-wrap items-center gap-2"><button className={buttonClass} disabled={busy} onClick={() => changeVerification("verified")}>Approve</button><button className={buttonClass} disabled={busy} onClick={() => changeVerification("unverified")}>Unverify</button><button className={buttonClass} disabled={busy} onClick={() => changeVerification("rejected")}>Reject</button><span className="text-xs text-slate-500">{!hq ? "Blocked: missing headquarters. " : (!Number.isFinite(hq.latitude) || !Number.isFinite(hq.longitude) || Math.abs(hq.latitude) > 90 || Math.abs(hq.longitude) > 180 || (hq.latitude === 0 && hq.longitude === 0)) ? "Blocked: invalid headquarters coordinates. " : ""}{company.sources.length === 0 ? "Blocked: missing source record. " : ""}Approval uses the existing publication gate.</span></div>
      <details className="rounded border p-3"><summary className="cursor-pointer font-medium">Source records ({company.sources.length})</summary>{company.sources.map((s,i) => <div key={i} className="mt-2 text-xs"><p>{s.sourceKey}: {s.externalId ?? "No ID"} · {s.externalUrl}</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap bg-slate-50 p-2">{JSON.stringify(s.rawData, null, 2)}</pre></div>)}</details>
      <div className="space-y-3 border-t pt-4"><div className="flex justify-between"><h4 className="font-semibold">Jobs</h4><button className={primary} disabled={busy} onClick={() => setJobEdit("new")}>Add job</button></div>{jobPage?.data.map(j => <div key={j.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-3"><div><p className="font-medium">{j.title}</p><p className="text-xs text-slate-500">{j.status} · {j.locationText ?? "Location unknown"}</p></div><div className="flex gap-2"><button className={buttonClass} disabled={busy} onClick={() => setJobEdit(j)}>Edit / close</button><button className={buttonClass + " text-red-700"} disabled={busy} onClick={() => deleteJob(j)}>Delete</button></div></div>)}{jobPage?.data.length === 0 && <p className="text-sm text-slate-500">No jobs on this page.</p>}<div className="flex gap-2"><button className={buttonClass} disabled={busy || jobOffset === 0} onClick={() => void run(() => loadJobs(company.id, Math.max(0,jobOffset-50)))}>Previous jobs</button><button className={buttonClass} disabled={busy || !jobPage?.pagination.hasMore} onClick={() => void run(() => loadJobs(company.id,jobOffset+50))}>Next jobs</button></div>
      {jobEdit && <form key={jobEdit === "new" ? "new" : jobEdit.id} onSubmit={saveJob} className="space-y-3 rounded border p-3"><fieldset disabled={busy} className="space-y-3"><h5 className="font-semibold">{jobEdit === "new" ? "New job" : "Edit job"}</h5><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{jobFields.map(([key,label]) => <Field key={key} name={key} label={label} value={editingJob?.[key]}/>)}<label className="text-sm">Status<select className={inputClass} name="status" defaultValue={editingJob?.status ?? "draft"}>{["draft","published","closed"].map(s => <option key={s}>{s}</option>)}</select></label>{(["postedAt","expiresAt"] as const).map(key => <label key={key} className="text-sm">{key === "postedAt" ? "Posted date (UTC)" : "Expiry date (UTC)"}<input type="date" name={key} className={inputClass} defaultValue={toDateInput(editingJob?.[key])}/></label>)}</div><label className="block text-sm">Job description<textarea className={inputClass} name="description" rows={4} defaultValue={editingJob?.description ?? ""}/></label><div className="flex gap-2"><button className={primary}>Save job</button><button type="button" className={buttonClass} onClick={() => setJobEdit(null)}>Cancel</button></div></fieldset></form>}</div>
      <div className="rounded border border-red-200 p-3"><h4 className="font-semibold text-red-800">Permanent deletion</h4><p className="my-2 text-xs text-slate-600">Removes company, jobs, locations and associated source records. It may be rediscovered by future imports.</p><button className="rounded bg-red-700 px-3 py-2 text-sm text-white disabled:opacity-40" disabled={busy} onClick={deleteCompany}>Delete company</button></div>
    </div>}
  </section>;
}
