import cors from "@fastify/cors";
import { timingSafeEqual } from "node:crypto";
import {
  companies,
  dataSources,
  jobSourceRecords,
  jobs,
  companyIndustries,
  companyLocations,
  industries,
  type Database,
  companySourceRecords,
} from "@globe-hiring/database";
import { and, asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import {
  fetchWikidataCandidates,
  fetchWikidataCandidatesByQids,
  normalizeWebsiteDomain,
  WikidataFetchError,
} from "./services/wikidata.js";
import { importWikidataCandidates } from "./services/wikidata-import.js";
import {
  fetchYcCandidatePage,
  fetchYcCandidatesByIds,
  normalizeYcDomain,
  classifyYcMatch,
  YcFetchError,
} from "./services/ycombinator.js";
import { importYcCandidates } from "./services/ycombinator-import.js";
import {
  getCompanyPublicationReadiness,
  publicationRequirementsCondition,
  publiclyVisibleCompanyCondition,
} from "./services/company-publication.js";

import { parseCompanyEdit } from "./services/company-management.js";

export interface BuildAppOptions {
  logger?: boolean;
  webOrigin?: string;
  database?: Database;
  adminApiToken?: string;
}

function normalizeCompanyName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const database = options.database;
  const adminApiToken = options.adminApiToken;

  const app = Fastify({
    logger: options.logger ?? true,
    trustProxy: false,
  });

  await app.register(cors, {
    origin: options.webOrigin ?? "http://localhost:5173",
    credentials: false,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "x-admin-token", "Authorization"],
  });

  // Liveness: confirms that the HTTP process is running.
  app.get("/health", async () => ({
    status: "ok",
    service: "globe-hiring-api",
    timestamp: new Date().toISOString(),
  }));

  // Readiness: confirms that the API can reach its database.
  app.get("/health/ready", async (_request, reply) => {
    if (!database) {
      return reply.code(503).send({
        status: "not_ready",
        database: "not_configured",
      });
    }

    try {
      await database.execute(sql`select 1`);
      return {
        status: "ok",
        database: "connected",
      };
    } catch (error) {
      app.log.error({ err: error }, "Database readiness check failed");
      return reply.code(503).send({
        status: "not_ready",
        database: "unavailable",
      });
    }
  });

  // Public company discovery only. Job records/details are intentionally not
  // returned by this endpoint.


  // Y Combinator company discovery uses the independent yc-oss static dataset.
  // Preview is read-only; imports resolve selected YC IDs against a server-owned snapshot.
  app.post<{ Body: { limit?: number; offset?: number } }>(
    "/api/admin/sources/ycombinator/preview",
    async (request, reply) => {
      if (!adminApiToken) return reply.code(503).send({ error: "admin_api_not_configured" });
      if (!isAdminTokenValid(request.headers["x-admin-token"])) return reply.code(401).send({ error: "unauthorized" });
      if (!database) return reply.code(503).send({ error: "database_unavailable" });

      const body: unknown = request.body;
      if (body !== undefined && !isRecord(body)) return reply.code(400).send({ error: "invalid_request_body" });
      const requestedLimit = body && isRecord(body) && body.limit !== undefined ? body.limit : 100;
      if (typeof requestedLimit !== "number" || !Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 500) {
        return reply.code(400).send({ error: "invalid_limit", message: "limit must be an integer between 1 and 500." });
      }

      const requestedOffset = body && isRecord(body) && body.offset !== undefined ? body.offset : 0;
      if (typeof requestedOffset !== "number" || !Number.isSafeInteger(requestedOffset) || requestedOffset < 0) {
        return reply.code(400).send({ error: "invalid_offset", message: "offset must be a non-negative safe integer." });
      }

      try {
        const [source] = await database.select({ id: dataSources.id, enabled: dataSources.enabled })
          .from(dataSources).where(eq(dataSources.key, "ycombinator")).limit(1);
        if (!source) return reply.code(503).send({ error: "ycombinator_source_not_registered" });

        const page = await fetchYcCandidatePage(requestedLimit, requestedOffset);
        const candidates = page.candidates;
        const externalIds = candidates.map((candidate) => String(candidate.ycId));
        const domains = [...new Set(candidates.map((candidate) => candidate.normalizedDomain)
          .filter((domain): domain is string => domain !== null))];

        const [sourceMatches, domainMatches, companyRows] = await Promise.all([
          externalIds.length ? database.select({
            externalId: companySourceRecords.externalId, companyId: companySourceRecords.companyId,
          }).from(companySourceRecords).where(and(
            eq(companySourceRecords.sourceId, source.id),
            inArray(companySourceRecords.externalId, externalIds),
          )) : Promise.resolve([]),
          domains.length ? database.select({
            normalizedDomain: companySourceRecords.normalizedDomain, companyId: companySourceRecords.companyId,
          }).from(companySourceRecords).where(inArray(companySourceRecords.normalizedDomain, domains)) : Promise.resolve([]),
          database.select({ id: companies.id, name: companies.name, websiteUrl: companies.websiteUrl }).from(companies),
        ]);

        const sourceCompanyById = new Map<string, string>();
        for (const row of sourceMatches) if (row.externalId) sourceCompanyById.set(row.externalId, row.companyId);

        const companyIdsByDomain = new Map<string, Set<string>>();
        const addDomain = (domain: string | null, companyId: string) => {
          if (!domain) return;
          const ids = companyIdsByDomain.get(domain) ?? new Set<string>();
          ids.add(companyId);
          companyIdsByDomain.set(domain, ids);
        };
        for (const row of domainMatches) addDomain(row.normalizedDomain, row.companyId);
        for (const row of companyRows) addDomain(normalizeWebsiteDomain(row.websiteUrl), row.id);

        const companyIdsByName = new Map<string, Set<string>>();
        for (const row of companyRows) {
          const normalized = normalizeCompanyName(row.name);
          if (!normalized) continue;
          const ids = companyIdsByName.get(normalized) ?? new Set<string>();
          ids.add(row.id);
          companyIdsByName.set(normalized, ids);
        }

        const data = candidates.map((candidate) => {
          const externalId = String(candidate.ycId);
          const existingSourceCompanyId = sourceCompanyById.get(externalId) ?? null;
          const domainIds = candidate.normalizedDomain
            ? companyIdsByDomain.get(candidate.normalizedDomain) ?? new Set<string>() : new Set<string>();
          const nameIds = companyIdsByName.get(normalizeCompanyName(candidate.name)) ?? new Set<string>();
          const matchStatus = classifyYcMatch({
            existingSourceCompanyId,
            domainCompanyIds: [...domainIds],
            nameCompanyIds: [...nameIds],
          });

          const isValid = Boolean(candidate.name && candidate.websiteUrl) &&
            !candidate.validationIssues.includes("company_status_requires_review");
          const eligibilityStatus = isValid ? "eligible" : "review";
          return {
            ...candidate,
            validation: {
              isValid,
              metadataComplete: Boolean(candidate.websiteUrl),
              issues: candidate.validationIssues,
              missingFields: candidate.websiteUrl ? [] : ["websiteUrl"],
            },
            eligibility: { status: eligibilityStatus, reasons: candidate.validationIssues },
            match: {
              status: matchStatus,
              existingSourceCompanyId,
              domainCompanyIds: [...domainIds],
              nameCompanyIds: [...nameIds],
            },
          };
        });

        const count = (status: string) => data.filter((item) => item.match.status === status).length;
        return {
          mode: "dry_run",
          writesPerformed: false,
          source: { key: "ycombinator", enabled: source.enabled },
          dataset: {
            companiesUrl: "https://yc-oss.github.io/api/companies/all.json",
            hiringUrl: "https://yc-oss.github.io/api/companies/hiring.json",
            attribution: "Unofficial community-maintained YC dataset (yc-oss/api). Review upstream terms before redistribution.",
          },
          fetched: data.length,
          pagination: { total: page.total, offset: page.offset, limit: page.limit, nextOffset: page.nextOffset, fetchedAt: page.fetchedAt },
          summary: {
            eligibleCandidates: data.filter((item) => item.eligibility.status === "eligible").length,
            reviewCandidates: data.filter((item) => item.eligibility.status === "review").length,
            hiringCandidates: data.filter((item) => item.isHiring).length,
            newCandidates: count("new_candidate"),
            alreadyImported: count("already_imported"),
            domainMatches: count("domain_match"),
            ambiguousDomainMatches: count("ambiguous_domain_match"),
            nameMatchesRequiringReview: count("name_match_review"),
            conflictingMatches: count("conflicting_matches"),
          },
          data,
        };
      } catch (error) {
        if (error instanceof YcFetchError) {
          app.log.warn({ upstreamStatus: error.upstreamStatus, cause: error.cause }, "YC preview request failed");
          return reply.code(502).send({ error: "ycombinator_unavailable", message: error.message });
        }
        app.log.error({ err: error }, "YC preview failed");
        return reply.code(500).send({ error: "ycombinator_preview_failed" });
      }
    },
  );

  app.post<{ Body: { ycIds?: number[] } }>(
    "/api/admin/sources/ycombinator/import",
    async (request, reply) => {
      if (!adminApiToken) return reply.code(503).send({ error: "admin_api_not_configured" });
      if (!isAdminTokenValid(request.headers["x-admin-token"])) return reply.code(401).send({ error: "unauthorized" });
      if (!database) return reply.code(503).send({ error: "database_unavailable" });

      const body: unknown = request.body;
      if (!isRecord(body) || !Array.isArray(body.ycIds)) {
        return reply.code(400).send({ error: "invalid_yc_ids", message: "ycIds must be an array of numeric YC company IDs." });
      }
      const suppliedIds = body.ycIds;
      if (suppliedIds.length < 1 || suppliedIds.length > 100 ||
          suppliedIds.some((id) => typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0)) {
        return reply.code(400).send({
          error: "invalid_yc_ids",
          message: "Select between 1 and 100 positive integer YC company IDs.",
        });
      }
      const ycIds = [...new Set(suppliedIds as number[])];

      try {
        const [source] = await database.select({ id: dataSources.id, enabled: dataSources.enabled })
          .from(dataSources).where(eq(dataSources.key, "ycombinator")).limit(1);
        if (!source) return reply.code(503).send({ error: "ycombinator_source_not_registered" });

        const candidates = await fetchYcCandidatesByIds(ycIds);
        const foundIds = new Set(candidates.map((candidate) => candidate.ycId));
        const missingIds = ycIds.filter((id) => !foundIds.has(id));
        if (missingIds.length) {
          return reply.code(422).send({
            error: "candidate_not_available",
            message: "One or more selected YC IDs are no longer present in the upstream company dataset.",
            ycIds: missingIds,
          });
        }

        const result = await importYcCandidates(database, source.id, candidates);
        return reply.code(200).send({
          mode: "manual_import",
          writesPerformed: true,
          source: { key: "ycombinator", enabled: source.enabled },
          requested: ycIds.length,
          imported: result.imported.length,
          skipped: result.skipped.length,
          runId: result.runId,
          data: { imported: result.imported, skipped: result.skipped },
        });
      } catch (error) {
        if (error instanceof YcFetchError) {
          app.log.warn({ upstreamStatus: error.upstreamStatus, cause: error.cause }, "YC import refresh failed");
          return reply.code(502).send({ error: "ycombinator_unavailable", message: error.message });
        }
        app.log.error({ err: error }, "YC import failed");
        return reply.code(500).send({ error: "ycombinator_import_failed" });
      }
    },
  );


  app.get<{
    Querystring: {
      limit?: string;
      offset?: string;
      q?: string;
      industry?: string;
      workMode?: string;
      country?: string;
      city?: string;
    };
  }>("/api/companies", async (request, reply) => {
    if (!database) {
      return reply.code(503).send({ error: "database_unavailable" });
    }

    const requestedLimit = Number(request.query.limit ?? 50);
    const requestedOffset = Number(request.query.offset ?? 0);

    if (
      !Number.isInteger(requestedLimit) ||
      requestedLimit < 1 ||
      requestedLimit > 100 ||
      !Number.isInteger(requestedOffset) ||
      requestedOffset < 0
    ) {
      return reply.code(400).send({
        error: "invalid_pagination",
        message:
          "limit must be 1–100 and offset must be a non-negative integer.",
      });
    }

    const parseCsv = (value: string | undefined): string[] =>
      value
        ? [
            ...new Set(
              value
                .split(",")
                .map((item) => item.trim())
                .filter(Boolean),
            ),
          ]
        : [];
    const escapeLike = (value: string): string =>
      value.replace(/[\\%_]/g, "\\$&");

    const search = request.query.q?.trim();
    const selectedIndustries = parseCsv(request.query.industry);
    const selectedWorkModes = parseCsv(request.query.workMode);
    const country = request.query.country?.trim();
    const city = request.query.city?.trim();
    const validWorkModes = ["remote", "hybrid", "on_site"] as const;

    if (search && search.length > 120) {
      return reply.code(400).send({ error: "search_query_too_long" });
    }
    if (selectedIndustries.length > 10 || selectedWorkModes.length > 3) {
      return reply.code(400).send({ error: "too_many_filters" });
    }
    if (
      selectedWorkModes.some(
        (mode) =>
          !validWorkModes.includes(mode as (typeof validWorkModes)[number]),
      )
    ) {
      return reply.code(400).send({ error: "invalid_work_mode" });
    }
    if ((country && country.length > 100) || (city && city.length > 100)) {
      return reply.code(400).send({ error: "invalid_location_filter" });
    }

    const conditions = [
      // Publication policy (services/company-publication.ts): a company is
      // public only if it is verified AND has a headquarters with real
      // coordinates AND at least one source record. Enforced here
      // independently of the approval endpoint, so companies approved before
      // the policy existed are excluded until they meet it.
      publiclyVisibleCompanyCondition(),
      ...(process.env.STARTUP_MAP_ONLY === "true" ? [sql`exists (
        select 1 from company_source_records sr join data_sources ds on ds.id=sr.source_id
        where sr.company_id=${companies.id} and ds.key='startup-map-v1'
          and sr.raw_data->'profile'->>'startup'='true'
          and sr.raw_data->'profile'->>'reviewed'='true'
      )`] : []),
    ];

    if (search) {
      const pattern = `%${escapeLike(search)}%`;

      const industryMatches = database
        .select({ companyId: companyIndustries.companyId })
        .from(companyIndustries)
        .innerJoin(industries, eq(industries.id, companyIndustries.industryId))
        .where(ilike(industries.name, pattern));

      const locationMatches = database
        .select({ companyId: companyLocations.companyId })
        .from(companyLocations)
        .where(
          or(
            ilike(companyLocations.city, pattern),
            ilike(companyLocations.region, pattern),
            ilike(companyLocations.country, pattern),
          ),
        );

      conditions.push(
        or(
          ilike(companies.name, pattern),
          ilike(companies.description, pattern),
          inArray(companies.id, industryMatches),
          inArray(companies.id, locationMatches),
        )!,
      );
    }

    if (selectedIndustries.length > 0) {
      const industryMatches = database
        .select({ companyId: companyIndustries.companyId })
        .from(companyIndustries)
        .innerJoin(industries, eq(industries.id, companyIndustries.industryId))
        .where(inArray(industries.name, selectedIndustries));
      conditions.push(inArray(companies.id, industryMatches));
    }

    if (selectedWorkModes.length > 0) {
      conditions.push(
        inArray(
          companies.workMode,
          selectedWorkModes as (typeof validWorkModes)[number][],
        ),
      );
    }

    if (country || city) {
      const locationConditions = [eq(companyLocations.isHeadquarters, true)];
      if (country)
        locationConditions.push(
          ilike(companyLocations.country, `%${escapeLike(country)}%`),
        );
      if (city)
        locationConditions.push(
          ilike(companyLocations.city, `%${escapeLike(city)}%`),
        );
      const locationMatches = database
        .select({ companyId: companyLocations.companyId })
        .from(companyLocations)
        .where(and(...locationConditions));
      conditions.push(inArray(companies.id, locationMatches));
    }

    try {
      const whereClause =
        conditions.length > 0 ? and(...conditions) : undefined;
      const rows = await database
        .select({
          id: companies.id,
          slug: companies.slug,
          name: companies.name,
          logoUrl: companies.logoUrl,
          websiteUrl: companies.websiteUrl,
          description: companies.description,
          foundedYear: companies.foundedYear,
          workMode: companies.workMode,
          teamSizeLabel: companies.teamSizeLabel,
          fundingStage: companies.fundingStage,
          fundingTotal: companies.fundingTotal,
          fundingValuation: companies.fundingValuation,
          startup: sql`(select jsonb_build_object(
            'businessModel',sr.raw_data->'profile'->>'businessModel',
            'founders',sr.raw_data->'profile'->>'founders',
            'linkedin',sr.raw_data->'profile'->>'linkedin',
            'tagline',sr.raw_data->'profile'->>'tagline'
          ) from company_source_records sr join data_sources ds on ds.id=sr.source_id
          where sr.company_id=${companies.id} and ds.key='startup-map-v1'
          order by sr.created_at desc limit 1)`,
          verificationStatus: companies.verificationStatus,
          location: sql<{
            city: string;
            region: string | null;
            country: string;
            latitude: number;
            longitude: number;
          } | null>`
            CASE
              WHEN ${companyLocations.id} IS NULL THEN NULL
              ELSE jsonb_build_object(
                'city', ${companyLocations.city},
                'region', ${companyLocations.region},
                'country', ${companyLocations.country},
                'latitude', ${companyLocations.latitude},
                'longitude', ${companyLocations.longitude}
              )
            END
          `,
          industries: sql<string[]>`
            COALESCE(
              array_agg(DISTINCT ${industries.name})
                FILTER (WHERE ${industries.id} IS NOT NULL),
              ARRAY[]::text[]
            )
          `,
        })
        .from(companies)
        .leftJoin(
          companyLocations,
          and(
            eq(companyLocations.companyId, companies.id),
            eq(companyLocations.isHeadquarters, true),
          ),
        )
        .leftJoin(
          companyIndustries,
          eq(companyIndustries.companyId, companies.id),
        )
        .leftJoin(industries, eq(industries.id, companyIndustries.industryId))
        .where(whereClause)
        .groupBy(companies.id, companyLocations.id)
        // companies.id is the primary key, so it makes the order total and
        // keeps offset pagination stable when several companies share a name.
        .orderBy(asc(companies.name), asc(companies.id))
        .limit(requestedLimit + 1)
        .offset(requestedOffset);

      const hasMore = rows.length > requestedLimit;

      return {
        data: rows.slice(0, requestedLimit),
        pagination: {
          limit: requestedLimit,
          offset: requestedOffset,
          hasMore,
        },
        filters: {
          q: search ?? null,
          industries: selectedIndustries,
          workModes: selectedWorkModes,
          country: country ?? null,
          city: city ?? null,
        },
      };
    } catch (error) {
      app.log.error({ err: error }, "Company list query failed");
      return reply.code(500).send({ error: "internal_server_error" });
    }
  });

  // Manual job-management endpoints are deliberately separate from public
  // discovery. They remain disabled until a strong ADMIN_API_TOKEN is set.
  const isAdminTokenValid = (supplied: unknown): boolean => {
    if (!adminApiToken || typeof supplied !== "string") return false;
    const expectedBuffer = Buffer.from(adminApiToken);
    const suppliedBuffer = Buffer.from(supplied);
    return (
      expectedBuffer.length === suppliedBuffer.length &&
      timingSafeEqual(expectedBuffer, suppliedBuffer)
    );
  };

  const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null && !Array.isArray(value);
  const validOptionalUrl = (
    value: unknown,
  ): value is string | null | undefined => {
    if (value === undefined || value === null || value === "") return true;
    if (typeof value !== "string") return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" || parsed.protocol === "http:";
    } catch {
      return false;
    }
  };

  // Read-only Wikidata preview. This endpoint deliberately does not write to
  // companies, company_locations, company_source_records, or ingestion_runs.
  app.post<{ Body: { limit?: number } }>(
    "/api/admin/sources/wikidata/preview",
    async (request, reply) => {
      if (!adminApiToken) {
        return reply.code(503).send({ error: "admin_api_not_configured" });
      }

      if (!isAdminTokenValid(request.headers["x-admin-token"])) {
        return reply.code(401).send({ error: "unauthorized" });
      }

      if (!database) {
        return reply.code(503).send({ error: "database_unavailable" });
      }

      const body: unknown = request.body;
      if (body !== undefined && !isRecord(body)) {
        return reply.code(400).send({ error: "invalid_request_body" });
      }

      const requestedLimit =
        body && isRecord(body) && body.limit !== undefined ? body.limit : 50;
      if (
        typeof requestedLimit !== "number" ||
        !Number.isInteger(requestedLimit) ||
        requestedLimit < 1 ||
        requestedLimit > 50
      ) {
        return reply.code(400).send({
          error: "invalid_limit",
          message: "limit must be an integer between 1 and 50.",
        });
      }

      try {
        const [source] = await database
          .select({ id: dataSources.id, enabled: dataSources.enabled })
          .from(dataSources)
          .where(eq(dataSources.key, "wikidata"))
          .limit(1);

        if (!source) {
          return reply.code(503).send({ error: "wikidata_source_not_registered" });
        }

        const candidates = await fetchWikidataCandidates(requestedLimit);
        const qids = candidates.map((candidate) => candidate.qid);
        const domains = [
          ...new Set(
            candidates
              .map((candidate) => candidate.normalizedDomain)
              .filter((domain): domain is string => domain !== null),
          ),
        ];

        const [qidMatches, domainMatches, companyRows] = await Promise.all([
          qids.length
            ? database
                .select({
                  externalId: companySourceRecords.externalId,
                  companyId: companySourceRecords.companyId,
                })
                .from(companySourceRecords)
                .where(
                  and(
                    eq(companySourceRecords.sourceId, source.id),
                    inArray(companySourceRecords.externalId, qids),
                  ),
                )
            : Promise.resolve([]),
          domains.length
            ? database
                .select({
                  normalizedDomain: companySourceRecords.normalizedDomain,
                  companyId: companySourceRecords.companyId,
                })
                .from(companySourceRecords)
                .where(inArray(companySourceRecords.normalizedDomain, domains))
            : Promise.resolve([]),
          database
            .select({
              id: companies.id,
              name: companies.name,
              websiteUrl: companies.websiteUrl,
            })
            .from(companies),
        ]);

        const qidCompanyById = new Map<string, string>();
        for (const row of qidMatches) {
          if (row.externalId) {
            qidCompanyById.set(row.externalId, row.companyId);
          }
        }
        const companyIdsByDomain = new Map<string, Set<string>>();
        const addDomainMatch = (domain: string | null, companyId: string) => {
          if (!domain) return;
          const ids = companyIdsByDomain.get(domain) ?? new Set<string>();
          ids.add(companyId);
          companyIdsByDomain.set(domain, ids);
        };

        for (const row of domainMatches) {
          addDomainMatch(row.normalizedDomain, row.companyId);
        }
        for (const row of companyRows) {
          addDomainMatch(normalizeWebsiteDomain(row.websiteUrl), row.id);
        }

        const companyIdsByName = new Map<string, Set<string>>();

        for (const row of companyRows) {
          const normalizedName = normalizeCompanyName(row.name);

          if (!normalizedName) continue;

          const ids = companyIdsByName.get(normalizedName) ?? new Set<string>();
          ids.add(row.id);
          companyIdsByName.set(normalizedName, ids);
        }

        const preview = candidates.map((candidate) => {
          const existingQidCompanyId = qidCompanyById.get(candidate.qid) ?? null;
          const domainCompanyIds = candidate.normalizedDomain
            ? companyIdsByDomain.get(candidate.normalizedDomain) ?? new Set<string>()
            : new Set<string>();
          const normalizedName = normalizeCompanyName(candidate.name);
          const nameCompanyIds =
            companyIdsByName.get(normalizedName) ?? new Set<string>();

          let matchStatus:
            | "already_imported"
            | "conflicting_matches"
            | "domain_match"
            | "ambiguous_domain_match"
            | "name_match_review"
            | "new_candidate";

          if (
            existingQidCompanyId &&
            [...domainCompanyIds].some((id) => id !== existingQidCompanyId)
          ) {
            matchStatus = "conflicting_matches";
          } else if (existingQidCompanyId) {
            matchStatus = "already_imported";
          } else if (domainCompanyIds.size === 1) {
            matchStatus = "domain_match";
          } else if (domainCompanyIds.size > 1) {
            matchStatus = "ambiguous_domain_match";
          } else if (nameCompanyIds.size > 0) {
            matchStatus = "name_match_review";
          } else {
            matchStatus = "new_candidate";
          }

          const hasWebsite = candidate.websiteUrl !== null;
          const metadataComplete = candidate.missingFields.length === 0;
          const blockingValidationIssues = new Set([
            "missing_company_label",
            "website_not_http_or_https",
            "invalid_website_url",
            "missing_website_url",
          ]);

          const hasBlockingValidationIssue = candidate.validationIssues.some(
            (issue) => blockingValidationIssues.has(issue),
          );
          return {
            ...candidate,
            validation: {
              isValid: !hasBlockingValidationIssue,
              metadataComplete,
              issues: candidate.validationIssues,
              missingFields: candidate.missingFields,
            },
            eligibility: {
              status: candidate.classification,
              reasons: candidate.classificationReasons,
            },
            match: {
              status: matchStatus,
              existingQidCompanyId,
              domainCompanyIds: [...domainCompanyIds],
              nameCompanyIds: [...nameCompanyIds],
            },
          };
        });

        const count = (status: string) =>
          preview.filter((candidate) => candidate.match.status === status).length;

        return {
          mode: "dry_run",
          writesPerformed: false,
          source: { key: "wikidata", enabled: source.enabled },
          fetched: preview.length,
          summary: {
            validCandidates: preview.filter((candidate) => candidate.validation.isValid).length,
            invalidCandidates: preview.filter((candidate) => !candidate.validation.isValid).length,
            eligibleCandidates: preview.filter((candidate) => candidate.eligibility.status === "eligible").length,
            reviewCandidates: preview.filter((candidate) => candidate.eligibility.status === "review").length,
            excludedCandidates: preview.filter((candidate) => candidate.eligibility.status === "excluded").length,
            metadataCompleteCandidates: preview.filter((candidate) => candidate.validation.metadataComplete).length,
            newCandidates: count("new_candidate"),
            alreadyImported: count("already_imported"),
            domainMatches: count("domain_match"),
            ambiguousDomainMatches: count("ambiguous_domain_match"),
            nameMatchesRequiringReview: count("name_match_review"),
            conflictingMatches: count("conflicting_matches"),
          },
          data: preview,
        };
      } catch (error) {
        if (error instanceof WikidataFetchError) {
          app.log.warn(
            { upstreamStatus: error.upstreamStatus, cause: error.cause },
            "Wikidata preview request failed",
          );
          return reply.code(502).send({
            error: "wikidata_unavailable",
            message: error.message,
          });
        }

        app.log.error({ err: error }, "Wikidata preview failed");
        return reply.code(500).send({ error: "wikidata_preview_failed" });
      }
    },
  );

  // Explicit, admin-triggered imports are allowed while the Wikidata source is
  // disabled. The enabled flag is reserved for future scheduled ingestion.
  // Every imported company remains unverified until an administrator approves it.
  app.post<{ Body: { qids?: string[] } }>(
    "/api/admin/sources/wikidata/import",
    async (request, reply) => {
      if (!adminApiToken) {
        return reply.code(503).send({ error: "admin_api_not_configured" });
      }
      if (!isAdminTokenValid(request.headers["x-admin-token"])) {
        return reply.code(401).send({ error: "unauthorized" });
      }
      if (!database) {
        return reply.code(503).send({ error: "database_unavailable" });
      }

      const body: unknown = request.body;
      if (!isRecord(body) || !Array.isArray(body.qids)) {
        return reply.code(400).send({ error: "invalid_qids", message: "qids must be an array of Wikidata QIDs." });
      }
      const suppliedQids = body.qids;
      if (
        suppliedQids.length < 1 ||
        suppliedQids.length > 20 ||
        suppliedQids.some((qid) => typeof qid !== "string" || !/^Q\d+$/.test(qid))
      ) {
        return reply.code(400).send({
          error: "invalid_qids",
          message: "Select between 1 and 20 valid Wikidata QIDs (for example, Q215639).",
        });
      }
      const qids = [...new Set(suppliedQids as string[])];

      try {
        const [source] = await database
          .select({ id: dataSources.id, enabled: dataSources.enabled })
          .from(dataSources)
          .where(eq(dataSources.key, "wikidata"))
          .limit(1);
        if (!source) {
          return reply.code(503).send({ error: "wikidata_source_not_registered" });
        }

        // Re-fetch the exact selected QIDs; do not trust stale candidate data
        // sent by the client or reuse a previous preview response for writes.
        const candidates = await fetchWikidataCandidatesByQids(qids);
        const candidatesByQid = new Map(candidates.map((candidate) => [candidate.qid, candidate]));
        const missingQids = qids.filter((qid) => !candidatesByQid.has(qid));
        if (missingQids.length) {
          return reply.code(422).send({
            error: "candidate_not_available",
            message: "One or more selected QIDs no longer match the configured software-industry discovery scope.",
            qids: missingQids,
          });
        }

        const result = await importWikidataCandidates(database, source.id, candidates);
        return reply.code(200).send({
          mode: "manual_import",
          writesPerformed: true,
          source: { key: "wikidata", enabled: source.enabled },
          requested: qids.length,
          imported: result.imported.length,
          skipped: result.skipped.length,
          runId: result.runId,
          data: { imported: result.imported, skipped: result.skipped },
        });
      } catch (error) {
        if (error instanceof WikidataFetchError) {
          app.log.warn(
            { upstreamStatus: error.upstreamStatus, cause: error.cause },
            "Wikidata import candidate refresh failed",
          );
          return reply.code(502).send({ error: "wikidata_unavailable", message: error.message });
        }
        app.log.error({ err: error }, "Wikidata import failed");
        return reply.code(500).send({ error: "wikidata_import_failed" });
      }
    },
  );

  app.get<{
    Querystring: {
      limit?: string;
      offset?: string;
      status?: string;
      q?: string;
      missing?: string;
    };
  }>("/api/admin/companies", async (request, reply) => {
    if (!adminApiToken) {
      return reply.code(503).send({ error: "admin_api_not_configured" });
    }

    if (!isAdminTokenValid(request.headers["x-admin-token"])) {
      return reply.code(401).send({ error: "unauthorized" });
    }

    if (!database) {
      return reply.code(503).send({ error: "database_unavailable" });
    }

    const limit = Number(request.query.limit ?? 50);
    const offset = Number(request.query.offset ?? 0);
    const status = request.query.status ?? "unverified";

    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0
    ) {
      return reply.code(400).send({ error: "invalid_pagination" });
    }

    if (!["all", "unverified", "verified", "rejected"].includes(status)) {
      return reply.code(400).send({ error: "invalid_verification_status" });
    }

    const q = request.query.q?.trim() ?? "";
    const missing = request.query.missing ?? "all";
    if (q.length > 200 || !["all", "headquarters", "careers"].includes(missing)) return reply.code(400).send({ error: "invalid_filter" });
    const whereClause = and(
      status === "all" ? undefined : eq(companies.verificationStatus, status as "unverified" | "verified" | "rejected"),
      q ? or(ilike(companies.name, `%${q}%`), ilike(companies.websiteUrl, `%${q}%`)) : undefined,
      missing === "headquarters" ? sql`not exists (select 1 from ${companyLocations} where ${companyLocations.companyId} = ${companies.id} and ${companyLocations.isHeadquarters} = true)` : undefined,
      missing === "careers" ? sql`nullif(btrim(${companies.careersUrl}), '') is null` : undefined,
    );
    const [countRow] = await database.select({ total: sql<number>`count(*)::int` }).from(companies).where(whereClause);
    const rows = await database
      .select()
      .from(companies)
      .where(whereClause)
      .orderBy(asc(companies.name), asc(companies.id))
      .limit(limit + 1)
      .offset(offset);

    const hasMore = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const companyIds = pageRows.map((company) => company.id);

    const [locations, sourceRows] = companyIds.length
      ? await Promise.all([
          database
            .select()
            .from(companyLocations)
            .where(inArray(companyLocations.companyId, companyIds)),

          database
            .select({
              companyId: companySourceRecords.companyId,
              sourceKey: dataSources.key,
              sourceName: dataSources.name,
              externalId: companySourceRecords.externalId,
              externalUrl: companySourceRecords.externalUrl,
              normalizedDomain: companySourceRecords.normalizedDomain,
              rawData: companySourceRecords.rawData,
              firstSeenAt: companySourceRecords.firstSeenAt,
              lastSeenAt: companySourceRecords.lastSeenAt,
            })
            .from(companySourceRecords)
            .innerJoin(
              dataSources,
              eq(dataSources.id, companySourceRecords.sourceId),
            )
            .where(inArray(companySourceRecords.companyId, companyIds)),
        ])
      : [[], []];

    return {
      data: pageRows.map((company) => ({
        ...company,
        locations: locations.filter(
          (location) => location.companyId === company.id,
        ),
        sources: sourceRows.filter((source) => source.companyId === company.id),
      })),
      pagination: { limit, offset, hasMore, total: countRow?.total ?? 0 },
      filters: { status },
    };
  });

  app.patch<{
    Params: { id: string };
  }>("/api/admin/companies/:id/verification", async (request, reply) => {
    if (!adminApiToken) {
      return reply.code(503).send({ error: "admin_api_not_configured" });
    }

    if (!isAdminTokenValid(request.headers["x-admin-token"])) {
      return reply.code(401).send({ error: "unauthorized" });
    }

    if (!database) {
      return reply.code(503).send({ error: "database_unavailable" });
    }

    const body = request.body;

    if (
      !isRecord(body) ||
      !["verified", "rejected", "unverified"].includes(
        String(body.verificationStatus),
      )
    ) {
      return reply.code(400).send({
        error: "invalid_verification_status",
      });
    }

    const verificationStatus = body.verificationStatus as
      | "verified"
      | "rejected"
      | "unverified";

    // Approval is conditional inside the UPDATE itself, so a company that does
    // not meet the publication policy can never be set to "verified", even if
    // its data changes between a check and the write. Rejecting or resetting
    // a company is never blocked by the policy.
    const [updated] = await database
      .update(companies)
      .set({ verificationStatus, updatedAt: new Date() })
      .where(
        verificationStatus === "verified"
          ? sql`${eq(companies.id, request.params.id)} and ${publicationRequirementsCondition()}`
          : eq(companies.id, request.params.id),
      )
      .returning();

    if (updated) {
      return { data: updated };
    }

    if (verificationStatus !== "verified") {
      return reply.code(404).send({ error: "company_not_found" });
    }

    // The approval matched no row: explain why. Read-only; nothing is created.
    const readiness = await getCompanyPublicationReadiness(
      database,
      request.params.id,
    );

    if (!readiness) {
      return reply.code(404).send({ error: "company_not_found" });
    }

    if (!readiness.eligibleForPublication) {
      return reply.code(422).send({
        error: "company_not_publishable",
        message: `Company cannot be approved: ${readiness.issues
          .map((issue) => issue.message)
          .join(" ")}`,
        companyId: readiness.companyId,
        issues: readiness.issues,
      });
    }

    // Requirements held when re-read but not at the moment of the write.
    return reply.code(409).send({
      error: "company_publication_state_changed",
      message: "The company changed while the approval was processed. Retry the approval.",
      companyId: readiness.companyId,
    });
  });

  app.get<{
    Params: { id: string };
  }>("/api/admin/companies/:id/sources", async (request, reply) => {
    if (!adminApiToken) {
      return reply.code(503).send({ error: "admin_api_not_configured" });
    }

    if (!isAdminTokenValid(request.headers["x-admin-token"])) {
      return reply.code(401).send({ error: "unauthorized" });
    }

    if (!database) {
      return reply.code(503).send({ error: "database_unavailable" });
    }

    const [company] = await database
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, request.params.id))
      .limit(1);

    if (!company) {
      return reply.code(404).send({ error: "company_not_found" });
    }

    const sources = await database
      .select({
        sourceKey: dataSources.key,
        sourceName: dataSources.name,
        externalId: companySourceRecords.externalId,
        externalUrl: companySourceRecords.externalUrl,
        normalizedDomain: companySourceRecords.normalizedDomain,
        rawData: companySourceRecords.rawData,
        firstSeenAt: companySourceRecords.firstSeenAt,
        lastSeenAt: companySourceRecords.lastSeenAt,
      })
      .from(companySourceRecords)
      .innerJoin(dataSources, eq(dataSources.id, companySourceRecords.sourceId))
      .where(eq(companySourceRecords.companyId, request.params.id));

    return { data: sources };
  });

  app.get<{ Querystring: { limit?: string; offset?: string; companyId?: string } }>(
    "/api/admin/jobs",
    async (request, reply) => {
      if (!adminApiToken)
        return reply.code(503).send({ error: "admin_api_not_configured" });
      if (!isAdminTokenValid(request.headers["x-admin-token"]))
        return reply.code(401).send({ error: "unauthorized" });
      if (!database)
        return reply.code(503).send({ error: "database_unavailable" });
      const limit = Number(request.query.limit ?? 50);
      const offset = Number(request.query.offset ?? 0);
      if (
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 100 ||
        !Number.isInteger(offset) ||
        offset < 0
      ) {
        return reply.code(400).send({ error: "invalid_pagination" });
      }
      const rows = await database
        .select()
        .from(jobs)
        .where(request.query.companyId ? eq(jobs.companyId, request.query.companyId) : undefined)
        .orderBy(asc(jobs.createdAt), asc(jobs.id))
        .limit(limit + 1)
        .offset(offset);
      return { data: rows.slice(0, limit), pagination: { limit, offset, hasMore: rows.length > limit } };
    },
  );

  app.post("/api/admin/jobs", async (request, reply) => {
    if (!adminApiToken)
      return reply.code(503).send({ error: "admin_api_not_configured" });
    if (!isAdminTokenValid(request.headers["x-admin-token"]))
      return reply.code(401).send({ error: "unauthorized" });
    if (!database)
      return reply.code(503).send({ error: "database_unavailable" });
    const body = request.body;
    if (
      !isRecord(body) ||
      typeof body.companyId !== "string" ||
      !body.companyId.trim() ||
      typeof body.title !== "string" ||
      !body.title.trim() ||
      body.title.length > 250 ||
      (body.description !== undefined &&
        typeof body.description !== "string") ||
      !validOptionalUrl(body.applyUrl) ||
      !validOptionalUrl(body.sourceUrl)
    ) {
      return reply.code(400).send({ error: "invalid_job_payload" });
    }
    if (
      body.status !== undefined &&
      !["draft", "published", "closed"].includes(String(body.status))
    ) {
      return reply.code(400).send({ error: "invalid_job_status" });
    }
    for (const key of ["salaryMin", "salaryMax"] as const) {
      const value = body[key];
      if (
        value !== undefined &&
        value !== null &&
        (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
      ) {
        return reply.code(400).send({ error: "invalid_salary" });
      }
    }
    const [company] = await database
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.id, body.companyId))
      .limit(1);
    if (!company) return reply.code(404).send({ error: "company_not_found" });
    const now = new Date();
    const postedAt = body.postedAt ? new Date(String(body.postedAt)) : null;
    if (postedAt && Number.isNaN(postedAt.getTime()))
      return reply.code(400).send({ error: "invalid_posted_at" });
    if (
      typeof body.salaryMin === "number" &&
      typeof body.salaryMax === "number" &&
      body.salaryMin > body.salaryMax
    ) {
      return reply.code(400).send({ error: "salary_min_exceeds_max" });
    }
    const expiresAt = body.expiresAt ? new Date(String(body.expiresAt)) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) return reply.code(400).send({ error: "invalid_expires_at" });
    const created = await database.transaction(async (tx) => {
      const [job] = await tx
        .insert(jobs)
        .values({
          companyId: body.companyId as string,
          title: (body.title as string).trim(),
          description:
            typeof body.description === "string" ? body.description : "",
          locationText:
            typeof body.locationText === "string" ? body.locationText : null,
          workplaceType:
            typeof body.workplaceType === "string" ? body.workplaceType : null,
          employmentType:
            typeof body.employmentType === "string"
              ? body.employmentType
              : null,
          salaryMin: typeof body.salaryMin === "number" ? body.salaryMin : null,
          salaryMax: typeof body.salaryMax === "number" ? body.salaryMax : null,
          salaryCurrency:
            typeof body.salaryCurrency === "string"
              ? body.salaryCurrency.toUpperCase()
              : null,
          applyUrl:
            typeof body.applyUrl === "string" && body.applyUrl
              ? body.applyUrl
              : null,
          sourceUrl:
            typeof body.sourceUrl === "string" && body.sourceUrl
              ? body.sourceUrl
              : null,
          status:
            body.status === "published" || body.status === "closed"
              ? body.status
              : "draft",
          postedAt,
          expiresAt,
          lastVerifiedAt: body.status === "published" ? now : null,
          updatedAt: now,
        })
        .returning();
      const [manualSource] = await tx
        .select({ id: dataSources.id })
        .from(dataSources)
        .where(eq(dataSources.key, "manual"))
        .limit(1);
      if (!manualSource) {
        throw new Error("Manual data source is not configured");
      }

      if (!job) {
        throw new Error("Job creation failed");
      }

      await tx.insert(jobSourceRecords).values({
        jobId: job.id,
        sourceId: manualSource.id,
        externalUrl:
          typeof body.sourceUrl === "string" && body.sourceUrl
            ? body.sourceUrl
            : null,
      });
      return job;
    });
    return reply.code(201).send({ data: created });
  });

  app.patch<{ Params: { id: string } }>(
    "/api/admin/jobs/:id",
    async (request, reply) => {
      if (!adminApiToken)
        return reply.code(503).send({ error: "admin_api_not_configured" });
      if (!isAdminTokenValid(request.headers["x-admin-token"]))
        return reply.code(401).send({ error: "unauthorized" });
      if (!database)
        return reply.code(503).send({ error: "database_unavailable" });
      const body = request.body;
      if (!isRecord(body) || Object.keys(body).length === 0)
        return reply.code(400).send({ error: "invalid_job_payload" });
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (body.title !== undefined) {
        if (
          typeof body.title !== "string" ||
          !body.title.trim() ||
          body.title.length > 250
        )
          return reply.code(400).send({ error: "invalid_title" });
        updates.title = body.title.trim();
      }
      for (const key of [
        "description",
        "locationText",
        "workplaceType",
        "employmentType",
        "salaryCurrency",
      ] as const) {
        if (body[key] !== undefined) {
          if ((body[key] === null && key === "description") || (body[key] !== null && typeof body[key] !== "string"))
            return reply.code(400).send({ error: `invalid_${key}` });
          updates[key] = typeof body[key] === "string" ? body[key] : null;
        }
      }
      for (const key of ["salaryMin", "salaryMax"] as const) {
        if (body[key] !== undefined) {
          if (
            body[key] !== null &&
            (typeof body[key] !== "number" ||
              !Number.isSafeInteger(body[key]) ||
              body[key] < 0)
          )
            return reply.code(400).send({ error: "invalid_salary" });
          updates[key] = typeof body[key] === "number" ? body[key] : null;
        }
      }
      const [existingJob] = await database
        .select({
          salaryMin: jobs.salaryMin,
          salaryMax: jobs.salaryMax,
        })
        .from(jobs)
        .where(eq(jobs.id, request.params.id))
        .limit(1);

      if (!existingJob) {
        return reply.code(404).send({ error: "job_not_found" });
      }

      const finalSalaryMin =
        updates.salaryMin !== undefined
          ? (updates.salaryMin as number | null)
          : existingJob.salaryMin;

      const finalSalaryMax =
        updates.salaryMax !== undefined
          ? (updates.salaryMax as number | null)
          : existingJob.salaryMax;

      if (
        finalSalaryMin !== null &&
        finalSalaryMax !== null &&
        finalSalaryMin > finalSalaryMax
      ) {
        return reply.code(400).send({ error: "salary_min_exceeds_max" });
      }
      for (const key of ["applyUrl", "sourceUrl"] as const) {
        if (body[key] !== undefined) {
          if (!validOptionalUrl(body[key]))
            return reply.code(400).send({ error: `invalid_${key}` });
          updates[key] =
            typeof body[key] === "string" && body[key] ? body[key] : null;
        }
      }
      if (body.status !== undefined) {
        if (!["draft", "published", "closed"].includes(String(body.status)))
          return reply.code(400).send({ error: "invalid_job_status" });
        updates.status = body.status as "draft" | "published" | "closed";
        if (body.status === "published") updates.lastVerifiedAt = new Date();
      }
      if (body.postedAt !== undefined) {
        const parsed =
          body.postedAt === null ? null : new Date(String(body.postedAt));
        if (parsed && Number.isNaN(parsed.getTime()))
          return reply.code(400).send({ error: "invalid_posted_at" });
        updates.postedAt = parsed;
      }
      if (body.expiresAt !== undefined) {
        const parsed = body.expiresAt === null ? null : new Date(String(body.expiresAt));
        if (parsed && Number.isNaN(parsed.getTime())) return reply.code(400).send({ error: "invalid_expires_at" });
        updates.expiresAt = parsed;
      }
      const [updated] = await database
        .update(jobs)
        .set(updates as Partial<typeof jobs.$inferInsert>)
        .where(eq(jobs.id, request.params.id))
        .returning();
      if (!updated) return reply.code(404).send({ error: "job_not_found" });
      return { data: updated };
    },
  );

  app.patch<{ Params: { id: string } }>("/api/admin/companies/:id", async (request, reply) => {
    if (!adminApiToken) return reply.code(503).send({ error: "admin_api_not_configured" });
    if (!isAdminTokenValid(request.headers["x-admin-token"])) return reply.code(401).send({ error: "unauthorized" });
    if (!database) return reply.code(503).send({ error: "database_unavailable" });
    let edit;
    try { edit = parseCompanyEdit(request.body); }
    catch (error) { return reply.code(400).send({ error: "invalid_company_edit", message: error instanceof Error ? error.message : "Invalid company edit" }); }
    const company = await database.transaction(async (tx) => {
      const [updated] = await tx.update(companies).set({ ...edit.changes, updatedAt: new Date() }).where(eq(companies.id, request.params.id)).returning();
      if (!updated) return null;
      if (edit.headquarters !== undefined) {
        const condition = and(eq(companyLocations.companyId, updated.id), eq(companyLocations.isHeadquarters, true));
        if (edit.headquarters === null) {
          await tx.delete(companyLocations).where(condition);
          if (updated.verificationStatus === "verified") await tx.update(companies).set({ verificationStatus: "unverified" }).where(eq(companies.id, updated.id));
        } else {
          const existing = await tx.update(companyLocations).set(edit.headquarters).where(condition).returning({ id: companyLocations.id });
          if (!existing.length) await tx.insert(companyLocations).values({ ...edit.headquarters, companyId: updated.id, isHeadquarters: true });
        }
      }
      return updated.id;
    });
    if (!company) return reply.code(404).send({ error: "company_not_found" });
    return { data: { id: company }, readiness: await getCompanyPublicationReadiness(database, company) };
  });

  app.delete<{ Params: { id: string } }>("/api/admin/companies/:id", async (request, reply) => {
    if (!adminApiToken) return reply.code(503).send({ error: "admin_api_not_configured" });
    if (!isAdminTokenValid(request.headers["x-admin-token"])) return reply.code(401).send({ error: "unauthorized" });
    if (!database) return reply.code(503).send({ error: "database_unavailable" });
    if (!isRecord(request.body) || request.body.confirmId !== request.params.id) return reply.code(400).send({ error: "confirmation_required" });
    const [deleted] = await database.delete(companies).where(eq(companies.id, request.params.id)).returning({ id: companies.id });
    if (!deleted) return reply.code(404).send({ error: "company_not_found" });
    return { data: deleted };
  });

  app.delete<{ Params: { id: string } }>("/api/admin/jobs/:id", async (request, reply) => {
    if (!adminApiToken) return reply.code(503).send({ error: "admin_api_not_configured" });
    if (!isAdminTokenValid(request.headers["x-admin-token"])) return reply.code(401).send({ error: "unauthorized" });
    if (!database) return reply.code(503).send({ error: "database_unavailable" });
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.params.id)) return reply.code(400).send({ error: "invalid_job_id" });
    if (!isRecord(request.body) || request.body.confirmId !== request.params.id) return reply.code(400).send({ error: "confirmation_required" });
    const [deleted] = await database.delete(jobs).where(eq(jobs.id, request.params.id)).returning({ id: jobs.id });
    if (!deleted) return reply.code(404).send({ error: "job_not_found" });
    return { data: deleted };
  });

  return app;
}
