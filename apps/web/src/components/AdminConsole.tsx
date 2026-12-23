import { CompanyManagement } from "./CompanyManagement";
import { useCallback, useState } from "react";
import { ArrowLeft, Check, ExternalLink, LoaderCircle, RefreshCw, ShieldCheck, X } from "lucide-react";

const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:4000").replace(/\/$/, "");

type Headquarters = {
  entityId: string;
  name: string | null;
  countryName: string | null;
  latitude: number | null;
  longitude: number | null;
};

type Candidate = {
  qid: string;
  name: string;
  externalUrl: string;
  websiteUrl: string | null;
  foundedYear: number | null;
  headquarters: Headquarters[];
  classification: "eligible" | "review" | "excluded";
  classificationReasons: string[];
  missingFields: string[];
  optionalMissingFields: string[];
  validationIssues: string[];
  validation: {
    isValid: boolean;
    metadataComplete: boolean;
    issues: string[];
    missingFields: string[];
  };
  eligibility: { status: "eligible" | "review" | "excluded"; reasons: string[] };
  match: {
    status:
      | "already_imported"
      | "conflicting_matches"
      | "domain_match"
      | "ambiguous_domain_match"
      | "name_match_review"
      | "new_candidate";
  };
};


type YcCandidate = {
  ycId: number;
  slug: string;
  name: string;
  externalUrl: string;
  websiteUrl: string | null;
  description: string;
  oneLiner: string | null;
  batch: string | null;
  industries: string[];
  tags: string[];
  locations: string[];
  teamSize: number | null;
  foundedYear: number | null;
  isHiring: boolean;
  status: string | null;
  validationIssues: string[];
  validation: { isValid: boolean; metadataComplete: boolean; issues: string[]; missingFields: string[] };
  eligibility: { status: "eligible" | "review"; reasons: string[] };
  match: { status: Candidate["match"]["status"] };
};

type YcPreviewResponse = {
  mode: "dry_run";
  writesPerformed: false;
  source: { key: string; enabled: boolean };
  fetched: number;
  pagination: { total: number; offset: number; limit: number; nextOffset: number | null; fetchedAt: string };
  summary: Record<string, number>;
  data: YcCandidate[];
};

type YcImportResponse = {
  requested: number;
  imported: number;
  skipped: number;
  runId: string | null;
  data: {
    imported: Array<{ ycId: number; companyId: string; name: string; slug: string }>;
    skipped: Array<{ ycId: number; name: string; reason: string }>;
  };
};

type PreviewResponse = {
  mode: "dry_run";
  writesPerformed: false;
  source: { key: string; enabled: boolean };
  fetched: number;
  summary: Record<string, number>;
  data: Candidate[];
};

type AdminCompany = {
  id: string;
  name: string;
  slug: string;
  websiteUrl: string | null;
  foundedYear: number | null;
  verificationStatus: "unverified" | "verified" | "rejected";
  locations: Array<{
    city: string | null;
    country: string | null;
    latitude: number | null;
    longitude: number | null;
    isHeadquarters: boolean;
  }>;
  sources: Array<{ sourceKey: string; externalId: string | null }>;
};

type AdminCompaniesResponse = {
  data: AdminCompany[];
  pagination: { limit: number; offset: number; hasMore: boolean };
};

type ImportResponse = {
  requested: number;
  imported: number;
  skipped: number;
  runId: string | null;
  data: {
    imported: Array<{ qid: string; companyId: string; name: string; slug: string }>;
    skipped: Array<{ qid: string; name: string; reason: string }>;
  };
};

async function adminRequest<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "x-admin-token": token,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });

  const payload = await response.json().catch(() => null) as
    | { error?: string; message?: string }
    | T
    | null;

  if (!response.ok) {
    const errorPayload = payload as { error?: string; message?: string } | null;
    throw new Error(errorPayload?.message ?? errorPayload?.error ?? `Request failed (${response.status})`);
  }

  return payload as T;
}

function canImport(candidate: Candidate): boolean {
  const headquarters = candidate.headquarters;
  return (
    candidate.eligibility.status === "eligible" &&
    candidate.validation.isValid &&
    candidate.validation.metadataComplete &&
    candidate.match.status === "new_candidate" &&
    Boolean(candidate.websiteUrl) &&
    headquarters.length === 1 &&
    Boolean(headquarters[0]?.name) &&
    Boolean(headquarters[0]?.countryName) &&
    headquarters[0]?.latitude !== null &&
    headquarters[0]?.latitude !== undefined &&
    headquarters[0]?.longitude !== null &&
    headquarters[0]?.longitude !== undefined
  );
}

function canImportYc(candidate: YcCandidate): boolean {
  return Boolean(candidate.websiteUrl) &&
    candidate.validation.isValid &&
    candidate.eligibility.status === "eligible" &&
    candidate.match.status === "new_candidate";
}

function statusClass(status: string): string {
  if (status === "eligible" || status === "new_candidate") return "bg-emerald-50 text-emerald-700";
  if (status === "review" || status.includes("match") || status === "conflicting_matches") return "bg-amber-50 text-amber-700";
  return "bg-slate-100 text-slate-600";
}

export function AdminConsole() {
  const [token, setToken] = useState("");
  const [connected, setConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<"discover" | "review" | "manage">("discover");
  const [limit, setLimit] = useState(20);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [selectedQids, setSelectedQids] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastImport, setLastImport] = useState<ImportResponse | null>(null);
  const [ycPreview, setYcPreview] = useState<YcPreviewResponse | null>(null);
  const [selectedYcIds, setSelectedYcIds] = useState<number[]>([]);
  const [lastYcImport, setLastYcImport] = useState<YcImportResponse | null>(null);

  const loadPreview = useCallback(async (adminToken: string, requestedLimit = limit) => {
    const result = await adminRequest<PreviewResponse>(
      "/api/admin/sources/wikidata/preview",
      adminToken,
      { method: "POST", body: JSON.stringify({ limit: requestedLimit }) },
    );
    setPreview(result);
    setSelectedQids((previous) => previous.filter((qid) => result.data.some((item) => item.qid === qid && canImport(item))));
  }, [limit]);

  const loadYcPreview = useCallback(async (adminToken: string, requestedLimit = 250, offset = 0) => {
    const result = await adminRequest<YcPreviewResponse>(
      "/api/admin/sources/ycombinator/preview",
      adminToken,
      { method: "POST", body: JSON.stringify({ limit: requestedLimit, offset }) },
    );
    setYcPreview(result);
    setSelectedYcIds([]);
  }, []);


  const loadCompanies = useCallback(async (adminToken: string) => {
    const result = await adminRequest<AdminCompaniesResponse>(
      "/api/admin/companies?status=unverified&limit=100&offset=0",
      adminToken,
    );
    setCompanies(result.data);
  }, []);

  const navigateYc = async (offset: number) => {
    setBusy(true);
    setError(null);
    try {
      await loadYcPreview(token, 250, offset);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Y Combinator preview failed.");
    } finally {
      setBusy(false);
    }
  };

  const importSelectedYc = async () => {
    if (!selectedYcIds.length) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await adminRequest<YcImportResponse>(
        "/api/admin/sources/ycombinator/import",
        token,
        { method: "POST", body: JSON.stringify({ ycIds: selectedYcIds }) },
      );
      setLastYcImport(result);
      setSelectedYcIds([]);
      await Promise.all([loadYcPreview(token, 250, ycPreview?.pagination.offset ?? 0), loadCompanies(token)]);
      setNotice(`Y Combinator import finished: ${result.imported} imported, ${result.skipped} skipped.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Y Combinator import failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleYcCandidate = (ycId: number) => {
    setSelectedYcIds((previous) => {
      if (previous.includes(ycId)) return previous.filter((item) => item !== ycId);
      if (previous.length >= 100) return previous;
      return [...previous, ycId];
    });
  };


  const connect = async () => {
    if (!token.trim()) {
      setError("Enter the admin API token to continue.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await Promise.all([loadPreview(token.trim()), loadCompanies(token.trim())]);
      setConnected(true);
      setNotice("Connected. The admin token is held in this page's memory only.");
    } catch (cause) {
      setConnected(false);
      setError(cause instanceof Error ? cause.message : "Could not connect to the admin API.");
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      await Promise.all([loadPreview(token), loadCompanies(token)]);
      setNotice("Preview and review queue refreshed.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Refresh failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleCandidate = (qid: string) => {
    setSelectedQids((previous) => {
      if (previous.includes(qid)) return previous.filter((item) => item !== qid);
      if (previous.length >= 20) return previous;
      return [...previous, qid];
    });
  };

  const importSelected = async () => {
    if (selectedQids.length === 0) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await adminRequest<ImportResponse>(
        "/api/admin/sources/wikidata/import",
        token,
        { method: "POST", body: JSON.stringify({ qids: selectedQids }) },
      );
      setLastImport(result);
      setSelectedQids([]);
      await Promise.all([loadPreview(token), loadCompanies(token)]);
      setNotice(`Import finished: ${result.imported} imported, ${result.skipped} skipped.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  };

  const updateVerification = async (company: AdminCompany, verificationStatus: "verified" | "rejected") => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await adminRequest<{ data: AdminCompany }>(
        `/api/admin/companies/${encodeURIComponent(company.id)}/verification`,
        token,
        { method: "PATCH", body: JSON.stringify({ verificationStatus }) },
      );
      await loadCompanies(token);
      setNotice(`${company.name} marked ${verificationStatus}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update company status.");
    } finally {
      setBusy(false);
    }
  };

  const importableCount = preview?.data.filter(canImport).length ?? 0;

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Globe Hiring</p>
            <h1 className="mt-1 text-xl font-semibold tracking-tight">Data administration</h1>
          </div>
          <a href="/" className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50">
            <ArrowLeft size={16} /> Back to globe
          </a>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-6 px-5 py-7">
        {!connected ? (
          <section className="mx-auto max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="mb-5 flex items-center gap-3">
              <div className="rounded-lg bg-slate-100 p-2"><ShieldCheck size={20} /></div>
              <div>
                <h2 className="font-semibold">Admin access</h2>
                <p className="text-sm text-slate-500">Authenticate with the API token configured on your backend.</p>
              </div>
            </div>
            <label className="mb-2 block text-sm font-medium" htmlFor="admin-token">Admin API token</label>
            <input
              id="admin-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") void connect(); }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
              placeholder="Enter ADMIN_API_TOKEN"
            />
            <p className="mt-2 text-xs text-slate-500">The token is not written to local storage or sent anywhere except your configured API.</p>
            <button onClick={() => void connect()} disabled={busy} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50">
              {busy && <LoaderCircle className="animate-spin" size={16} />}
              Connect to admin API
            </button>
          </section>
        ) : (
          <>
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <div>
                <p className="text-sm font-semibold">Admin API connected</p>
                <p className="mt-0.5 text-xs text-slate-500">Wikidata source is {preview?.source.enabled ? "enabled" : "disabled"}; manual preview/import remains available.</p>
              </div>
              <button onClick={() => void refresh()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50">
                <RefreshCw size={15} className={busy ? "animate-spin" : ""} /> Refresh data
              </button>
            </section>

            <nav className="flex gap-2 border-b border-slate-200">
              <button onClick={() => setActiveTab("discover")} className={`border-b-2 px-4 py-3 text-sm font-medium ${activeTab === "discover" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}>Discover companies</button>
              <button onClick={() => setActiveTab("review")} className={`border-b-2 px-4 py-3 text-sm font-medium ${activeTab === "review" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}>Review queue <span className="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">{companies.length}</span></button>
              <button onClick={() => setActiveTab("manage")} className={`border-b-2 px-4 py-3 text-sm font-medium ${activeTab === "manage" ? "border-slate-900 text-slate-900" : "border-transparent text-slate-500 hover:text-slate-800"}`}>Manage companies &amp; jobs</button>
            </nav>

            {activeTab === "manage" ? <CompanyManagement token={token} request={adminRequest}/> : activeTab === "discover" ? (
              <>
                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ["Candidates", preview?.fetched ?? "—"],
                    ["Eligible", preview?.summary.eligibleCandidates ?? "—"],
                    ["Importable", importableCount],
                    ["Already imported", preview?.summary.alreadyImported ?? "—"],
                  ].map(([label, value]) => (
                    <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-4">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
                      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
                    </div>
                  ))}
                </section>

                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
                    <div>
                      <h2 className="font-semibold">Wikidata software-company candidates</h2>
                      <p className="mt-1 text-xs text-slate-500">Read-only discovery. Import re-fetches selected QIDs and validates them again on the server.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-slate-500" htmlFor="preview-limit">Candidates</label>
                      <select id="preview-limit" value={limit} onChange={(event) => setLimit(Number(event.target.value))} className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
                        <option value={10}>10</option><option value={20}>20</option><option value={50}>50</option>
                      </select>
                      <button onClick={() => void loadPreview(token, limit)} disabled={busy} className="rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50">Run preview</button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-230 text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                        <tr><th className="w-10 px-4 py-3"></th><th className="px-3 py-3">Company</th><th className="px-3 py-3">Headquarters</th><th className="px-3 py-3">Classification</th><th className="px-3 py-3">Match</th><th className="px-3 py-3">Validation</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {preview?.data.map((candidate) => {
                          const selectable = canImport(candidate);
                          const selected = selectedQids.includes(candidate.qid);
                          const hq = candidate.headquarters.length === 1 ? candidate.headquarters[0] : null;
                          const reason = !selectable
                            ? candidate.match.status !== "new_candidate"
                              ? candidate.match.status.replaceAll("_", " ")
                              : candidate.eligibility.status !== "eligible"
                                ? candidate.eligibility.status
                                : candidate.validation.missingFields.join(", ") || candidate.validation.issues.join(", ") || "Needs manual review"
                            : "Ready to import";
                          return (
                            <tr key={candidate.qid} className="align-top hover:bg-slate-50/70">
                              <td className="px-4 py-4"><input type="checkbox" aria-label={`Select ${candidate.name}`} checked={selected} disabled={!selectable || (!selected && selectedQids.length >= 20)} onChange={() => toggleCandidate(candidate.qid)} className="h-4 w-4 rounded border-slate-300" /></td>
                              <td className="px-3 py-4">
                                <p className="font-medium text-slate-900">{candidate.name}</p>
                                <p className="mt-1 text-xs text-slate-500">{candidate.qid} · Founded {candidate.foundedYear ?? "unknown"}</p>
                                {candidate.websiteUrl ? <a href={candidate.websiteUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">{candidate.websiteUrl}<ExternalLink size={11} /></a> : <p className="mt-1 text-xs text-slate-400">No website</p>}
                              </td>
                              <td className="px-3 py-4 text-slate-700">
                                {hq ? <><p>{hq.name || "Unnamed location"}, {hq.countryName || "Unknown country"}</p><p className="mt-1 text-xs text-slate-500">{hq.latitude ?? "—"}, {hq.longitude ?? "—"}</p></> : <span className="text-slate-400">{candidate.headquarters.length ? `${candidate.headquarters.length} locations` : "Missing"}</span>}
                              </td>
                              <td className="px-3 py-4"><span className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass(candidate.eligibility.status)}`}>{candidate.eligibility.status}</span></td>
                              <td className="px-3 py-4"><span className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass(candidate.match.status)}`}>{candidate.match.status.replaceAll("_", " ")}</span></td>
                              <td className="px-3 py-4"><p className={`text-xs font-medium ${selectable ? "text-emerald-700" : "text-amber-700"}`}>{reason}</p>{candidate.optionalMissingFields.length > 0 && <p className="mt-1 text-xs text-slate-500">Optional: {candidate.optionalMissingFields.join(", ")}</p>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4">
                    <p className="text-xs text-slate-500">{selectedQids.length} selected · Maximum 20 per import. Candidates requiring review cannot be selected.</p>
                    <button onClick={() => void importSelected()} disabled={busy || selectedQids.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40">
                      {busy && <LoaderCircle className="animate-spin" size={15} />} Import selected companies
                    </button>
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
                    <div>
                      <h2 className="font-semibold">Y Combinator company candidates</h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Community-maintained yc-oss dataset. Preview is read-only; selected imports use a server-owned cached snapshot and are duplicate-checked.
                      </p>
                      <p className="mt-1 text-xs text-slate-400">Upstream: yc-oss/api · Dataset attribution and redistribution terms require separate review.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => void navigateYc(ycPreview?.pagination.offset ?? 0)} disabled={busy} className="rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50">
                        {ycPreview ? "Refresh YC preview" : "Load YC candidates"}
                      </button>
                    </div>
                  </div>
                  {ycPreview ? (
                    <>
                      <div className="grid gap-3 border-b border-slate-100 p-4 sm:grid-cols-4">
                        {[
                          ["Candidates", ycPreview.fetched],
                          ["Eligible", ycPreview.summary.eligibleCandidates ?? 0],
                          ["New / importable", ycPreview.data.filter(canImportYc).length],
                          ["Hiring", ycPreview.summary.hiringCandidates ?? 0],
                        ].map(([label, value]) => (
                          <div key={String(label)} className="rounded-lg bg-slate-50 p-3">
                            <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
                            <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-4 text-sm">
                        <button disabled={busy || ycPreview.pagination.offset === 0} onClick={() => void navigateYc(Math.max(0, ycPreview.pagination.offset - ycPreview.pagination.limit))} className="rounded border px-3 py-2 disabled:opacity-40">Previous</button>
                        <span>{ycPreview.fetched ? ycPreview.pagination.offset + 1 : 0}–{ycPreview.pagination.offset + ycPreview.fetched} of {ycPreview.pagination.total}</span>
                        <button disabled={busy || ycPreview.pagination.nextOffset === null} onClick={() => { if (ycPreview.pagination.nextOffset !== null) void navigateYc(ycPreview.pagination.nextOffset); }} className="rounded border px-3 py-2 disabled:opacity-40">Next</button>
                        <button disabled={busy || !ycPreview.data.some(canImportYc)} onClick={() => setSelectedYcIds(ycPreview.data.filter(canImportYc).slice(0, 100).map((item) => item.ycId))} className="rounded border px-3 py-2 disabled:opacity-40">Select up to 100 eligible</button>
                        <button disabled={busy || !selectedYcIds.length} onClick={() => setSelectedYcIds([])} className="rounded border px-3 py-2 disabled:opacity-40">Clear selection</button>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-212.5 text-left text-sm">
                          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                            <tr><th className="w-10 px-4 py-3"></th><th className="px-3 py-3">Company</th><th className="px-3 py-3">Batch / location</th><th className="px-3 py-3">Industry</th><th className="px-3 py-3">Match</th><th className="px-3 py-3">Status</th></tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ycPreview.data.map((candidate) => {
                              const selectable = canImportYc(candidate);
                              const selected = selectedYcIds.includes(candidate.ycId);
                              const reason = !selectable
                                ? candidate.match.status !== "new_candidate"
                                  ? candidate.match.status.replaceAll("_", " ")
                                  : candidate.validation.issues.join(", ") || "Needs review"
                                : "Ready to import";
                              return (
                                <tr key={candidate.ycId} className="align-top hover:bg-slate-50/70">
                                  <td className="px-4 py-4">
                                    <input type="checkbox" aria-label={`Select ${candidate.name}`} checked={selected}
                                      disabled={busy || !selectable || (!selected && selectedYcIds.length >= 100)}
                                      onChange={() => toggleYcCandidate(candidate.ycId)}
                                      className="h-4 w-4 rounded border-slate-300" />
                                  </td>
                                  <td className="px-3 py-4">
                                    <p className="font-medium text-slate-900">{candidate.name}</p>
                                    <p className="mt-1 text-xs text-slate-500">YC ID {candidate.ycId} · {candidate.batch ?? "Batch unknown"} · {candidate.status ?? "Status unknown"} · {candidate.teamSize ?? "Unknown"} team members</p>
                                    {candidate.websiteUrl && <a href={candidate.websiteUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-blue-700 hover:underline">{candidate.websiteUrl}<ExternalLink size={11} /></a>}
                                    <p className="mt-1 max-w-md line-clamp-2 text-xs text-slate-500">{candidate.oneLiner ?? candidate.description}</p>
                                    <a href={candidate.externalUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-blue-700 hover:underline">YC profile <ExternalLink size={10} /></a>
                                  </td>
                                  <td className="px-3 py-4 text-slate-700">
                                    <p>{candidate.batch ?? "Batch unknown"}</p>
                                    <p className="mt-1 text-xs text-slate-500">{candidate.locations.join("; ") || "Location not supplied"}</p>
                                  </td>
                                  <td className="px-3 py-4 text-slate-700">
                                    <p>{candidate.industries.slice(0, 3).join(", ") || "Unspecified"}</p>
                                    {candidate.tags.length > 0 && <p className="mt-1 text-xs text-slate-500">{candidate.tags.slice(0, 4).join(", ")}</p>}
                                  </td>
                                  <td className="px-3 py-4"><span className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass(candidate.match.status)}`}>{candidate.match.status.replaceAll("_", " ")}</span></td>
                                  <td className="px-3 py-4">
                                    <p className={`text-xs font-medium ${selectable ? "text-emerald-700" : "text-amber-700"}`}>{reason}</p>
                                    {candidate.isHiring && <p className="mt-1 text-xs text-blue-700">Hiring</p>}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4">
                        <p className="text-xs text-slate-500">{selectedYcIds.length} selected · Maximum 100 per import. Missing websites and possible duplicates require review.</p>
                        <button onClick={() => void importSelectedYc()} disabled={busy || selectedYcIds.length === 0} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40">
                          {busy && <LoaderCircle className="animate-spin" size={15} />} Import selected YC companies
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="p-8 text-center">
                      <p className="font-medium">Y Combinator discovery has not been loaded</p>
                      <p className="mt-1 text-sm text-slate-500">Load the upstream snapshot to inspect candidates and duplicate matches.</p>
                    </div>
                  )}
                </section>

                {lastYcImport && (
                  <section className="rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="font-semibold">Latest Y Combinator import</h3>
                    <p className="mt-1 text-sm text-slate-600">{lastYcImport.imported} imported · {lastYcImport.skipped} skipped · Run {lastYcImport.runId ?? "not recorded"}</p>
                    {lastYcImport.data.skipped.length > 0 && (
                      <ul className="mt-3 space-y-1 text-xs text-amber-700">
                        {lastYcImport.data.skipped.map((item) => <li key={item.ycId}>{item.name} (YC {item.ycId}): {item.reason}</li>)}
                      </ul>
                    )}
                  </section>
                )}

                {lastImport && (
                  <section className="rounded-xl border border-slate-200 bg-white p-4">
                    <h3 className="font-semibold">Latest import result</h3>
                    <p className="mt-1 text-sm text-slate-600">{lastImport.imported} imported · {lastImport.skipped} skipped · Run {lastImport.runId ?? "not recorded"}</p>
                    {lastImport.data.skipped.length > 0 && <ul className="mt-3 space-y-1 text-xs text-amber-700">{lastImport.data.skipped.map((item) => <li key={item.qid}>{item.name} ({item.qid}): {item.reason}</li>)}</ul>}
                  </section>
                )}
              </>
            ) : (
              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-200 p-4">
                  <h2 className="font-semibold">Unverified company review</h2>
                  <p className="mt-1 text-xs text-slate-500">Imported companies remain private until approved. Approving publishes the company through the existing public API.</p>
                </div>
                {companies.length === 0 ? (
                  <div className="p-10 text-center"><p className="font-medium">Review queue is empty</p><p className="mt-1 text-sm text-slate-500">New imports will appear here until reviewed.</p></div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {companies.map((company) => {
                      const location = company.locations.find((item) => item.isHeadquarters) ?? company.locations[0];
                      const source = company.sources[0];
                      return (
                        <article key={company.id} className="flex flex-col justify-between gap-4 p-4 md:flex-row md:items-center">
                          <div className="min-w-0">
                            <h3 className="font-medium">{company.name}</h3>
                            <p className="mt-1 text-xs text-slate-500">{location ? `${location.city ?? "Unknown city"}, ${location.country ?? "Unknown country"}` : "No headquarters"} · Founded {company.foundedYear ?? "unknown"}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                              {company.websiteUrl && <a href={company.websiteUrl} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">{company.websiteUrl}</a>}
                              {source && <span>{source.sourceKey}: {source.externalId ?? "source record"}</span>}
                              {location && <span>{location.latitude ?? "—"}, {location.longitude ?? "—"}</span>}
                            </div>
                          </div>
                          <div className="flex shrink-0 gap-2">
                            <button onClick={() => void updateVerification(company, "rejected")} disabled={busy} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50"><X size={15} /> Reject</button>
                            <button onClick={() => void updateVerification(company, "verified")} disabled={busy} className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-50"><Check size={15} /> Approve</button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </>
        )}

        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {notice && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}
      </div>
    </main>
  );
}
