const YC_ALL_URL = "https://yc-oss.github.io/api/companies/all.json";
const YC_HIRING_URL = "https://yc-oss.github.io/api/companies/hiring.json";
const YC_PROFILE_BASE = "https://www.ycombinator.com/companies/";
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_PREVIEW_CANDIDATES = 500;
const SNAPSHOT_TTL_MS = 5 * 60_000;

type UnknownRecord = Record<string, unknown>;

export interface YcCandidate {
  ycId: number;
  slug: string;
  name: string;
  externalUrl: string;
  websiteUrl: string | null;
  normalizedDomain: string | null;
  description: string;
  oneLiner: string | null;
  batch: string | null;
  industry: string | null;
  subindustry: string | null;
  industries: string[];
  tags: string[];
  locations: string[];
  teamSize: number | null;
  launchedAt: number | null;
  foundedYear: number | null;
  isHiring: boolean;
  status: string | null;
  validationIssues: string[];
  rawData: UnknownRecord;
}

export class YcFetchError extends Error {
  constructor(message: string, readonly upstreamStatus?: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "YcFetchError";
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string")
    .map((item) => item.trim()).filter(Boolean))];
}

export function normalizeYcWebsite(value: unknown): string | null {
  const raw = stringValue(value);
  if (!raw) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!parsed.hostname.includes(".") || parsed.hostname.includes(" ")) return null;
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function normalizeYcDomain(websiteUrl: string | null): string | null {
  if (!websiteUrl) return null;
  try {
    return new URL(websiteUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function parseLaunchedAt(value: unknown): { timestamp: number | null; year: number | null } {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return { timestamp: null, year: null };
  }
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) return { timestamp: null, year: null };
  const year = date.getUTCFullYear();
  return { timestamp: value, year: year >= 1900 && year <= new Date().getUTCFullYear() ? year : null };
}

export function normalizeYcCompany(raw: unknown): YcCandidate | null {
  if (!isRecord(raw)) return null;
  const id = raw.id;
  const slug = stringValue(raw.slug);
  const name = stringValue(raw.name);
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || !slug || !name) return null;

  const websiteUrl = normalizeYcWebsite(raw.website);
  const launched = parseLaunchedAt(raw.launched_at);
  const oneLiner = stringValue(raw.one_liner);
  const description = stringValue(raw.long_description) ?? oneLiner ?? "";
  const industries = stringArray(raw.industries);
  const industry = stringValue(raw.industry);
  const subindustry = stringValue(raw.subindustry);
  const tags = stringArray(raw.tags);
  const locations = stringValue(raw.all_locations)?.split(";").map((part) => part.trim()).filter(Boolean) ?? [];
  const status = stringValue(raw.status);
  const validationIssues: string[] = [];
  if (!websiteUrl) validationIssues.push("missing_or_invalid_website");
  if (!description) validationIssues.push("missing_description");
  if (status && ["inactive", "dead", "shut down", "shut-down"].includes(status.toLowerCase())) {
    validationIssues.push("company_status_requires_review");
  }

  const suppliedProfileUrl = stringValue(raw.url);
  let externalUrl = `${YC_PROFILE_BASE}${encodeURIComponent(slug)}`;
  if (suppliedProfileUrl) {
    try {
      const parsedProfileUrl = new URL(suppliedProfileUrl);
      if ((parsedProfileUrl.protocol === "https:" || parsedProfileUrl.protocol === "http:") &&
          parsedProfileUrl.hostname === "www.ycombinator.com") {
        externalUrl = parsedProfileUrl.toString();
      }
    } catch {
      // Keep the canonical YC profile URL fallback.
    }
  }

  return {
    ycId: id,
    slug,
    name,
    externalUrl,
    websiteUrl,
    normalizedDomain: normalizeYcDomain(websiteUrl),
    description,
    oneLiner,
    batch: stringValue(raw.batch),
    industry,
    subindustry,
    industries: [...new Set([...(industry ? [industry] : []), ...industries])],
    tags,
    locations,
    teamSize: typeof raw.team_size === "number" && Number.isFinite(raw.team_size) && raw.team_size >= 0
      ? Math.floor(raw.team_size) : null,
    launchedAt: launched.timestamp,
    foundedYear: launched.year,
    isHiring: raw.isHiring === true,
    status,
    validationIssues,
    rawData: { ...raw },
  };
}

async function fetchJson(url: string, operation: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "GlobeHiring/0.1 (YC company discovery)" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new YcFetchError(`Y Combinator ${operation} request failed or timed out.`, undefined, { cause: error });
  }
  if (!response.ok) {
    throw new YcFetchError(`Y Combinator ${operation} returned HTTP ${response.status}.`, response.status);
  }
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 25_000_000) {
    throw new YcFetchError(`Y Combinator ${operation} exceeded the 25 MB response limit.`);
  }
  try {
    const body = await response.text();
    if (body.length > 25_000_000) {
      throw new YcFetchError(`Y Combinator ${operation} exceeded the 25 MB response limit.`);
    }
    return JSON.parse(body) as unknown;
  } catch (error) {
    if (error instanceof YcFetchError) throw error;
    throw new YcFetchError(`Y Combinator ${operation} returned invalid JSON.`, undefined, { cause: error });
  }
}

function parseCompanyArray(payload: unknown, operation: string): UnknownRecord[] {
  if (!Array.isArray(payload)) {
    throw new YcFetchError(`Y Combinator ${operation} response must be a JSON array.`);
  }
  return payload.filter(isRecord);
}

type YcSnapshot = { candidates: YcCandidate[]; fetchedAt: number };
let cachedSnapshot: YcSnapshot | undefined;
let pendingSnapshot: Promise<YcSnapshot> | undefined;

async function downloadYcSnapshot(): Promise<YcSnapshot> {
  const [allPayload, hiringPayload] = await Promise.all([
    fetchJson(YC_ALL_URL, "company dataset"),
    fetchJson(YC_HIRING_URL, "hiring dataset"),
  ]);
  const allRows = parseCompanyArray(allPayload, "company dataset");
  const hiringRows = parseCompanyArray(hiringPayload, "hiring dataset");
  const hiringIds = new Set(hiringRows.filter((row) => typeof row.id === "number").map((row) => row.id));
  const seen = new Set<number>();
  const candidates: YcCandidate[] = [];
  for (const row of allRows) {
    const candidate = normalizeYcCompany(row);
    if (!candidate || seen.has(candidate.ycId)) continue;
    seen.add(candidate.ycId);
    candidate.isHiring = candidate.isHiring || hiringIds.has(candidate.ycId);
    candidates.push(candidate);
  }
  candidates.sort((a, b) => a.ycId - b.ycId);
  return { candidates, fetchedAt: Date.now() };
}

async function getYcSnapshot(): Promise<YcSnapshot> {
  if (cachedSnapshot && Date.now() - cachedSnapshot.fetchedAt < SNAPSHOT_TTL_MS) return cachedSnapshot;
  if (!pendingSnapshot) {
    pendingSnapshot = downloadYcSnapshot().then((snapshot) => {
      cachedSnapshot = snapshot;
      return snapshot;
    }).finally(() => { pendingSnapshot = undefined; });
  }
  return pendingSnapshot;
}

// Isolate tests using mocked upstream responses. Call only when no fetch is pending.
export function clearYcSnapshotCache(): void {
  cachedSnapshot = undefined;
}

export async function fetchYcCandidatePage(limit = 100, offset = 0) {
  const boundedLimit = Math.max(1, Math.min(MAX_PREVIEW_CANDIDATES, Math.floor(limit)));
  const snapshot = await getYcSnapshot();
  const candidates = snapshot.candidates.slice(offset, offset + boundedLimit);
  return {
    candidates,
    total: snapshot.candidates.length,
    offset,
    limit: boundedLimit,
    nextOffset: offset + candidates.length < snapshot.candidates.length ? offset + candidates.length : null,
    fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
  };
}

export async function fetchYcCandidates(limit = 50): Promise<YcCandidate[]> {
  return (await fetchYcCandidatePage(limit)).candidates;
}

export async function fetchYcCandidatesByIds(ids: number[]): Promise<YcCandidate[]> {
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) return [];
  // Resolve IDs against a bounded-age, server-owned snapshot, never browser metadata.
  const snapshot = await getYcSnapshot();
  const byId = new Map(snapshot.candidates.map((candidate) => [candidate.ycId, candidate]));
  return uniqueIds.flatMap((id) => {
    const candidate = byId.get(id);
    return candidate ? [candidate] : [];
  });
}


export type YcMatchStatus =
  | "already_imported"
  | "conflicting_matches"
  | "domain_match"
  | "ambiguous_domain_match"
  | "name_match_review"
  | "new_candidate";

export function normalizeYcCompanyName(name: string): string {
  return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
}

export function classifyYcMatch(input: {
  existingSourceCompanyId: string | null;
  domainCompanyIds: string[];
  nameCompanyIds: string[];
}): YcMatchStatus {
  if (input.existingSourceCompanyId &&
      input.domainCompanyIds.some((id) => id !== input.existingSourceCompanyId)) {
    return "conflicting_matches";
  }
  if (input.existingSourceCompanyId) return "already_imported";
  if (input.domainCompanyIds.length === 1) return "domain_match";
  if (input.domainCompanyIds.length > 1) return "ambiguous_domain_match";
  if (input.nameCompanyIds.length > 0) return "name_match_review";
  return "new_candidate";
}

export function getYcImportBlockReason(candidate: YcCandidate): string | null {
  if (!candidate.name.trim()) return "missing_company_name";
  if (!candidate.websiteUrl || !candidate.normalizedDomain) return "missing_or_invalid_website";
  if (candidate.validationIssues.includes("missing_or_invalid_website")) return "missing_or_invalid_website";
  if (candidate.validationIssues.includes("company_status_requires_review")) return "company_status_requires_review";
  return null;
}
