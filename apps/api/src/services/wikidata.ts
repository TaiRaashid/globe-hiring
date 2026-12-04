const WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql";
const MAX_CANDIDATES = 50;
const REQUEST_TIMEOUT_MS = 20_000;

export const SOFTWARE_INDUSTRY_QIDS = ["Q880371", "Q638608"] as const;

const ELIGIBLE_COMPANY_TYPE_QIDS = new Set([
  "Q1058914", // software company
  "Q4830453", // business
  "Q6881511", // enterprise
  "Q891723", // public company
  "Q18388277", // technology company
  "Q167037", // corporation
  "Q783794", // company
  "Q21980538", // commercial organization
  "Q110080207", // academic spin-off
  "Q124628699", // mapping company
]);

const EXCLUDED_NON_COMPANY_TYPE_QIDS = new Set([
  "Q109860256", // open-source project
  "Q93249", // antivirus software
  "Q7397", // software
]);

export type WikidataClassification = "eligible" | "review" | "excluded";

export interface WikidataLocation {
  entityId: string;
  name: string | null;
  countryId: string | null;
  countryName: string | null;
  countryIds: string[];
  countryNames: string[];
  latitude: number | null;
  longitude: number | null;
  coordinates: Array<{ latitude: number; longitude: number }>;
}

export interface WikidataCandidate {
  qid: string;
  name: string;
  externalUrl: string;
  industryIds: string[];
  industryNames: string[];
  entityTypes: string[];
  entityTypeNames: string[];
  classification: WikidataClassification;
  classificationReasons: string[];
  websiteUrls: string[];
  websiteUrl: string | null;
  normalizedDomain: string | null;
  inceptionDates: string[];
  inceptionDate: string | null;
  foundedYear: number | null;
  headquarters: WikidataLocation[];
  missingFields: string[];
  optionalMissingFields: string[];
  validationIssues: string[];
  rawData: Record<string, unknown>;
}

interface WikidataBindingValue {
  value?: unknown;
}

type Binding = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bindingText(binding: Binding, key: string): string | null {
  const value = binding[key] as WikidataBindingValue | undefined;
  return typeof value?.value === "string" ? value.value : null;
}

function qidFromEntityUrl(entityUrl: string | null): string | null {
  return entityUrl?.match(/^https?:\/\/www\.wikidata\.org\/entity\/(Q\d+)$/)?.[1] ?? null;
}

export function normalizeWebsiteDomain(websiteUrl: string | null): string | null {
  if (!websiteUrl) return null;
  try {
    const parsed = new URL(websiteUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

function parseCoordinates(value: string | null): { latitude: number; longitude: number } | null {
  if (!value) return null;
  const match = value.match(/^Point\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/);
  if (!match) return null;
  const longitude = Number(match[1]);
  const latitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function parseFoundedYear(dates: string[]): number | null {
  for (const date of dates) {
    const match = date.match(/^\+?(\d{4})-/);
    if (match) {
      const year = Number(match[1]);
      if (year >= 1 && year <= new Date().getUTCFullYear()) return year;
    }
  }
  return null;
}

function buildIndustryDiscoveryQuery(limit: number, requestedQids?: string[]): string {
  const companyValues = requestedQids?.length
    ? `VALUES ?company { ${requestedQids.map((qid) => `wd:${qid}`).join(" ")} }`
    : "";

  return `
SELECT DISTINCT ?company ?industry WHERE {
  VALUES ?industry { wd:Q880371 wd:Q638608 }
  ${companyValues}
  ?company wdt:P452 ?industry.
}
LIMIT ${limit}
`;
}

function buildTypesQuery(entityUrls: string[]): string {
  return `
SELECT DISTINCT ?company ?entityType WHERE {
  VALUES ?company { ${entityUrls.map((url) => `<${url}>`).join(" ")} }
  ?company wdt:P31 ?entityType.
}
`;
}

function buildMetadataQuery(entityUrls: string[]): string {
  return `
SELECT DISTINCT ?company ?field ?value ?headquarters WHERE {
  VALUES ?company { ${entityUrls.map((url) => `<${url}>`).join(" ")} }
  {
    ?company wdt:P856 ?value.
    BIND("website" AS ?field)
  } UNION {
    ?company wdt:P571 ?value.
    BIND("inception" AS ?field)
  } UNION {
    ?company wdt:P159 ?value.
    BIND("headquarters" AS ?field)
  } UNION {
    ?company wdt:P159 ?headquarters.
    ?headquarters wdt:P17 ?value.
    BIND("country" AS ?field)
  } UNION {
    ?company wdt:P159 ?headquarters.
    ?headquarters wdt:P625 ?value.
    BIND("coordinates" AS ?field)
  }
}
`;
}

function buildLabelsQuery(entityUrls: string[]): string {
  if (entityUrls.length === 0) return "";

  return `
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>

SELECT ?entity ?entityLabel WHERE {
  VALUES ?entity { ${entityUrls.map((url) => `<${url}>`).join(" ")} }

  ?entity rdfs:label ?entityLabel.
  FILTER(LANG(?entityLabel) = "en")
}
`;
}

export class WikidataFetchError extends Error {
  constructor(message: string, readonly upstreamStatus?: number, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WikidataFetchError";
  }
}

async function fetchSparqlBindings(query: string, userAgent: string, operation: string): Promise<Binding[]> {
  if (!query) return [];
  const params = new URLSearchParams({ query, format: "json" });
  let response: Response;
  try {
    response = await fetch(`${WIKIDATA_SPARQL_ENDPOINT}?${params.toString()}`, {
      headers: { Accept: "application/sparql-results+json", "User-Agent": userAgent },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new WikidataFetchError(`Wikidata ${operation} request failed or timed out.`, undefined, { cause: error });
  }
  if (!response.ok) {
    throw new WikidataFetchError(`Wikidata ${operation} returned HTTP ${response.status}.`, response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new WikidataFetchError(`Wikidata ${operation} returned invalid JSON.`, undefined, { cause: error });
  }
  if (!isRecord(payload) || !isRecord(payload.results) ||
      !Array.isArray((payload.results as Record<string, unknown>).bindings)) {
    throw new WikidataFetchError(`Wikidata ${operation} response has an unexpected structure.`);
  }
  return ((payload.results as Record<string, unknown>).bindings as unknown[]).filter(isRecord);
}

function choosePrimaryWebsite(urls: string[]): string | null {
  const valid = [...new Set(urls.map((value) => {
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      return parsed.toString();
    } catch { return null; }
  }).filter((value): value is string => value !== null))];
  valid.sort((a, b) => {
    const score = (value: string) => {
      const parsed = new URL(value);
      return (parsed.protocol === "https:" ? 0 : 10) +
        (parsed.pathname === "/" ? 0 : 2) +
        (parsed.search ? 1 : 0) +
        (parsed.hostname.startsWith("www.") ? 0 : 0);
    };
    return score(a) - score(b) || a.localeCompare(b);
  });
  return valid[0] ?? null;
}

function classifyTypes(typeIds: string[]): { classification: WikidataClassification; reasons: string[] } {
  const positive = typeIds.filter((id) => ELIGIBLE_COMPANY_TYPE_QIDS.has(id));
  if (positive.length) return { classification: "eligible", reasons: [`recognized_company_type:${positive.join(",")}`] };
  const excluded = typeIds.filter((id) => EXCLUDED_NON_COMPANY_TYPE_QIDS.has(id));
  if (excluded.length) return { classification: "excluded", reasons: [`non_company_entity_type:${excluded.join(",")}`] };
  return { classification: "review", reasons: typeIds.length ? ["unrecognized_direct_instance_types"] : ["missing_direct_instance_type"] };
}

async function fetchCandidates(
  requestedLimit = MAX_CANDIDATES,
  requestedQids?: string[],
): Promise<WikidataCandidate[]> {
  const limit = Math.max(1, Math.min(MAX_CANDIDATES, Math.floor(requestedLimit)));
  const userAgent = process.env.WIKIDATA_USER_AGENT ?? "GlobeHiring/0.1 (Wikidata discovery preview)";

  // Stage 1: discover entities by the two explicitly selected software-industry identifiers.
  const discoveryRows = await fetchSparqlBindings(buildIndustryDiscoveryQuery(requestedQids ? requestedQids.length * SOFTWARE_INDUSTRY_QIDS.length : limit * 10, requestedQids), userAgent, "industry discovery");
  const discovered = new Map<string, Set<string>>();
  for (const row of discoveryRows) {
    const qid = qidFromEntityUrl(bindingText(row, "company"));
    const industryId = qidFromEntityUrl(bindingText(row, "industry"));
    if (!qid || !industryId) continue;
    const ids = discovered.get(qid) ?? new Set<string>();
    ids.add(industryId);
    discovered.set(qid, ids);
  }
  const qids = [...discovered.keys()].slice(0, limit);
  if (!qids.length) return [];
  const companyUrls = qids.map((qid) => `http://www.wikidata.org/entity/${qid}`);

  // Stage 2: retrieve direct P31 types for this bounded candidate set.
  const typeRows = await fetchSparqlBindings(buildTypesQuery(companyUrls), userAgent, "company classification");
  const typesByQid = new Map<string, Set<string>>();
  for (const row of typeRows) {
    const qid = qidFromEntityUrl(bindingText(row, "company"));
    const typeId = qidFromEntityUrl(bindingText(row, "entityType"));
    if (!qid || !typeId) continue;
    const types = typesByQid.get(qid) ?? new Set<string>();
    types.add(typeId);
    typesByQid.set(qid, types);
  }

  // Stage 3: retrieve all available metadata values for the same bounded QID set.
  const metadataRows = await fetchSparqlBindings(buildMetadataQuery(companyUrls), userAgent, "metadata enrichment");
  const websitesByQid = new Map<string, Set<string>>();
  const datesByQid = new Map<string, Set<string>>();
  const headquartersByQid = new Map<string, Map<string, { countries: Set<string>; coordinates: Set<string> }>>();
  for (const row of metadataRows) {
    const qid = qidFromEntityUrl(bindingText(row, "company"));
    const field = bindingText(row, "field");
    const value = bindingText(row, "value");
    const hqId = qidFromEntityUrl(bindingText(row, "headquarters"));
    if (!qid || !field || !value) continue;
    if (field === "website") {
      const values = websitesByQid.get(qid) ?? new Set<string>();
      values.add(value); websitesByQid.set(qid, values);
    } else if (field === "inception") {
      const values = datesByQid.get(qid) ?? new Set<string>();
      values.add(value); datesByQid.set(qid, values);
    } else if ((field === "country" || field === "coordinates") && hqId) {
      const locations = headquartersByQid.get(qid) ?? new Map();
      const location = locations.get(hqId) ?? { countries: new Set<string>(), coordinates: new Set<string>() };
      if (field === "country") {
        const countryId = qidFromEntityUrl(value);
        if (countryId) location.countries.add(countryId);
      } else location.coordinates.add(value);
      locations.set(hqId, location); headquartersByQid.set(qid, locations);
    } else if (field === "headquarters") {
      const headquartersId = qidFromEntityUrl(value);
      if (!headquartersId) continue;
      const locations = headquartersByQid.get(qid) ?? new Map();
      if (!locations.has(headquartersId)) locations.set(headquartersId, { countries: new Set(), coordinates: new Set() });
      headquartersByQid.set(qid, locations);
    }
  }

  // Stage 4: resolve labels only for the bounded entities referenced above.
  const labelQids = new Set<string>(qids);
  for (const ids of discovered.values()) for (const id of ids) labelQids.add(id);
  for (const ids of typesByQid.values()) for (const id of ids) labelQids.add(id);
  for (const locations of headquartersByQid.values()) {
    for (const [hqId, details] of locations) {
      labelQids.add(hqId);
      for (const countryId of details.countries) labelQids.add(countryId);
    }
  }
  const labelUrls = [...labelQids].map((qid) => `http://www.wikidata.org/entity/${qid}`);
  const labelRows = await fetchSparqlBindings(buildLabelsQuery(labelUrls), userAgent, "label resolution");
  const labels = new Map<string, string>();
  for (const row of labelRows) {
    const qid = qidFromEntityUrl(bindingText(row, "entity"));
    const label = bindingText(row, "entityLabel")?.trim();
    if (qid && label) labels.set(qid, label);
  }

  const candidates: WikidataCandidate[] = [];
  for (const qid of qids) {
    const name = labels.get(qid) ?? qid;
    const typeIds = [...(typesByQid.get(qid) ?? new Set<string>())].sort();
    const classification = classifyTypes(typeIds);
    const websiteUrls = [...(websitesByQid.get(qid) ?? new Set<string>())].sort();
    const validWebsiteUrls: string[] = [];
    const validationIssues: string[] = [];
    if (!labels.has(qid)) validationIssues.push("missing_company_label");
    for (const website of websiteUrls) {
      try {
        const parsed = new URL(website);
        if (parsed.protocol === "https:" || parsed.protocol === "http:") validWebsiteUrls.push(parsed.toString());
        else validationIssues.push("website_not_http_or_https");
      } catch { validationIssues.push("invalid_website_url"); }
    }
    const websiteUrl = choosePrimaryWebsite(validWebsiteUrls);
    if (!websiteUrl) validationIssues.push("missing_website_url");
    const inceptionDates = [...(datesByQid.get(qid) ?? new Set<string>())].sort();
    const hqMap = headquartersByQid.get(qid) ?? new Map();
    const headquarters: WikidataLocation[] = [...hqMap.entries()].map(([hqId, details]) => {
      const countryIds = [...details.countries].sort();
      const countryNames = countryIds.map((id) => labels.get(id) ?? id);
      const coordinates = [...details.coordinates]
        .map(parseCoordinates)
        .filter(
          (item): item is { latitude: number; longitude: number } =>
            item !== null,
        )
        .sort(
          (a, b) =>
            a.latitude - b.latitude ||
            a.longitude - b.longitude,
        );

      const coordinate = coordinates[0] ?? null;
      return {
        entityId: hqId,
        name: labels.get(hqId) ?? null,
        countryId: countryIds[0] ?? null,
        countryName: countryNames[0] ?? null,
        countryIds,
        countryNames,
        latitude: coordinate?.latitude ?? null,
        longitude: coordinate?.longitude ?? null,
        coordinates,
      };
    });
    const missingFields: string[] = [];
    const optionalMissingFields: string[] = [];

    if (!websiteUrl) {
      missingFields.push("websiteUrl");
    }

    if (!inceptionDates.length) {
      optionalMissingFields.push("inceptionDate");
    }

    if (!headquarters.length) {
      missingFields.push("headquarters");
    }

    if (headquarters.some((location) => !location.countryName)) {
      missingFields.push("headquartersCountry");
    }

    if (
      headquarters.some(
        (location) =>
          location.latitude === null || location.longitude === null,
      )
    ) {
      missingFields.push("headquartersCoordinates");
    }

    if (headquarters.length > 1) {
      validationIssues.push("multiple_headquarters_require_review");
    }

    if (websiteUrls.length > 1) {
      validationIssues.push("multiple_website_urls_preserved");
    }    
    const industryIds = [...(discovered.get(qid) ?? new Set<string>())].sort();
    candidates.push({
      qid, name, externalUrl: `https://www.wikidata.org/wiki/${qid}`,
      industryIds, industryNames: industryIds.map((id) => labels.get(id) ?? id),
      entityTypes: typeIds, entityTypeNames: typeIds.map((id) => labels.get(id) ?? id),
      classification: classification.classification,
      classificationReasons: classification.reasons,
      websiteUrls: validWebsiteUrls, websiteUrl, normalizedDomain: normalizeWebsiteDomain(websiteUrl),
      inceptionDates, inceptionDate: inceptionDates[0] ?? null, foundedYear: parseFoundedYear(inceptionDates),
      headquarters, missingFields, optionalMissingFields, validationIssues,
      rawData: {
        industryDiscoveryIds: industryIds,
        directInstanceOfIds: typeIds,
        websiteUrls,
        inceptionDates,
        headquarters: [...hqMap.entries()].map(([entityId, details]) => ({
          entityId, countryIds: [...details.countries], coordinateValues: [...details.coordinates],
        })),
      },
    });
  }
  return candidates;
}


export function fetchWikidataCandidates(
  requestedLimit = MAX_CANDIDATES,
): Promise<WikidataCandidate[]> {
  return fetchCandidates(requestedLimit);
}

export function fetchWikidataCandidatesByQids(
  qids: string[],
): Promise<WikidataCandidate[]> {
  const uniqueQids = [...new Set(qids)];
  if (uniqueQids.length === 0) return Promise.resolve([]);
  return fetchCandidates(uniqueQids.length, uniqueQids);
}
