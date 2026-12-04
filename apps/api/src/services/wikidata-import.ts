import { randomUUID } from "node:crypto";
import {
  companies,
  companyIndustries,
  companyLocations,
  companySourceRecords,
  industries,
  ingestionRuns,
  type Database,
} from "@globe-hiring/database";
import { and, eq, sql } from "drizzle-orm";
import {
  normalizeWebsiteDomain,
  type WikidataCandidate,
} from "./wikidata.js";

export interface WikidataImportResult {
  runId: string | null;
  imported: Array<{ qid: string; companyId: string; name: string; slug: string }>;
  skipped: Array<{ qid: string; name: string; reason: string }>;
}

function normalizeCompanyName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function getImportBlockReason(candidate: WikidataCandidate): string | null {
  if (candidate.classification !== "eligible") {
    return `classification_${candidate.classification}`;
  }
  if (!candidate.name || /^Q\d+$/.test(candidate.name)) {
    return "missing_company_label";
  }
  if (!candidate.websiteUrl) return "missing_website";
  if (candidate.missingFields.length > 0) {
    return `missing_required_metadata:${candidate.missingFields.join(",")}`;
  }
  if (candidate.headquarters.length !== 1) {
    return "multiple_or_missing_headquarters_require_review";
  }

  const headquarters = candidate.headquarters[0]!;
  if (
    !headquarters.name ||
    /^Q\d+$/.test(headquarters.name) ||
    !headquarters.countryName ||
    /^Q\d+$/.test(headquarters.countryName) ||
    headquarters.latitude === null ||
    headquarters.longitude === null
  ) {
    return "incomplete_headquarters_require_review";
  }
  if (
    candidate.validationIssues.includes("missing_company_label") ||
    candidate.validationIssues.includes("invalid_website_url") ||
    candidate.validationIssues.includes("website_not_http_or_https") ||
    candidate.validationIssues.includes("multiple_website_urls_preserved")
  ) {
    return "validation_issue_requires_review";
  }
  return null;
}

/**
 * Imports explicitly selected Wikidata candidates. All company, location,
 * industry, source-provenance and ingestion-run writes share one transaction.
 * Companies are always created as unverified and are not publicly visible.
 */
export async function importWikidataCandidates(
  database: Database,
  sourceId: string,
  candidates: WikidataCandidate[],
): Promise<WikidataImportResult> {
  const imported: WikidataImportResult["imported"] = [];
  const skipped: WikidataImportResult["skipped"] = [];

  const result = await database.transaction(async (tx) => {
    let softwareIndustryId: string | null = null;

    for (const candidate of candidates) {
      const blockReason = getImportBlockReason(candidate);
      if (blockReason) {
        skipped.push({ qid: candidate.qid, name: candidate.name, reason: blockReason });
        continue;
      }

      // getImportBlockReason guarantees these fields are present.
      const headquarters = candidate.headquarters[0]!;
      const websiteUrl = candidate.websiteUrl!;
      const domain = candidate.normalizedDomain;

      // These transaction-scoped advisory locks prevent simultaneous admin
      // imports from racing on the same Wikidata ID or website domain.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(0, hashtext(${`wikidata:${candidate.qid}`}))`,
      );
      if (domain) {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(1, hashtext(${`domain:${domain}`}))`,
        );
      }

      const [qidMatch] = await tx
        .select({ companyId: companySourceRecords.companyId })
        .from(companySourceRecords)
        .where(and(
          eq(companySourceRecords.sourceId, sourceId),
          eq(companySourceRecords.externalId, candidate.qid),
        ))
        .limit(1);
      if (qidMatch) {
        skipped.push({ qid: candidate.qid, name: candidate.name, reason: "already_imported" });
        continue;
      }

      // Re-read existing records inside the transaction immediately before
      // insertion. Domain/name matches are review-only; never auto-merge.
      const existingCompanies = await tx
        .select({ id: companies.id, name: companies.name, slug: companies.slug, websiteUrl: companies.websiteUrl })
        .from(companies);
      const existingSourceDomains = await tx
        .select({ companyId: companySourceRecords.companyId, normalizedDomain: companySourceRecords.normalizedDomain })
        .from(companySourceRecords);

      if (domain) {
        const domainCompanyIds = new Set<string>();
        for (const row of existingSourceDomains) {
          if (row.normalizedDomain === domain) domainCompanyIds.add(row.companyId);
        }
        for (const row of existingCompanies) {
          if (normalizeWebsiteDomain(row.websiteUrl) === domain) domainCompanyIds.add(row.id);
        }
        if (domainCompanyIds.size > 0) {
          skipped.push({
            qid: candidate.qid,
            name: candidate.name,
            reason: domainCompanyIds.size === 1
              ? "domain_match_requires_review"
              : "ambiguous_domain_match_requires_review",
          });
          continue;
        }
      }

      const normalizedName = normalizeCompanyName(candidate.name);
      if (existingCompanies.some((row) => normalizeCompanyName(row.name) === normalizedName)) {
        skipped.push({ qid: candidate.qid, name: candidate.name, reason: "name_match_requires_review" });
        continue;
      }

      if (!softwareIndustryId) {
        const [existingIndustry] = await tx
          .select({ id: industries.id, name: industries.name })
          .from(industries)
          .where(eq(industries.slug, "software"))
          .limit(1);
        if (existingIndustry) {
          if (existingIndustry.name !== "Software") {
            throw new Error("The software industry slug is already assigned to a different industry name.");
          }
          softwareIndustryId = existingIndustry.id;
        } else {
          const [createdIndustry] = await tx
            .insert(industries)
            .values({ name: "Software", slug: "software" })
            .onConflictDoNothing()
            .returning({ id: industries.id });
          if (createdIndustry) {
            softwareIndustryId = createdIndustry.id;
          } else {
            const [conflictIndustry] = await tx
              .select({ id: industries.id, name: industries.name })
              .from(industries)
              .where(eq(industries.slug, "software"))
              .limit(1);
            if (!conflictIndustry || conflictIndustry.name !== "Software") {
              throw new Error("Could not resolve the Software industry record.");
            }
            softwareIndustryId = conflictIndustry.id;
          }
        }
      }

      const baseSlug = candidate.name
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "company";
      const slug = `${baseSlug}-${candidate.qid.toLowerCase()}`;
      if (existingCompanies.some((row) => row.slug === slug)) {
        skipped.push({ qid: candidate.qid, name: candidate.name, reason: "slug_match_requires_review" });
        continue;
      }

      const companyId = randomUUID();
      const now = new Date();

      await tx.insert(companies).values({
        id: companyId,
        slug,
        name: candidate.name,
        websiteUrl,
        description: "",
        foundedYear: candidate.foundedYear,
        verificationStatus: "unverified",
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(companyLocations).values({
        companyId,
        city: headquarters.name!,
        region: null,
        country: headquarters.countryName!,
        countryCode: null,
        latitude: headquarters.latitude!,
        longitude: headquarters.longitude!,
        isHeadquarters: true,
      });
      const industryId = softwareIndustryId;
      if (!industryId) throw new Error("Software industry could not be resolved.");
      await tx.insert(companyIndustries).values({ companyId, industryId });
      await tx.insert(companySourceRecords).values({
        companyId,
        sourceId,
        externalId: candidate.qid,
        externalUrl: candidate.externalUrl,
        normalizedDomain: domain,
        rawData: {
          ...candidate.rawData,
          classification: candidate.classification,
          classificationReasons: candidate.classificationReasons,
          industryIds: candidate.industryIds,
          entityTypes: candidate.entityTypes,
          websiteUrls: candidate.websiteUrls,
          fetchedAt: now.toISOString(),
        },
      });

      imported.push({ qid: candidate.qid, companyId, name: candidate.name, slug });
    }

    const [run] = await tx.insert(ingestionRuns).values({
      sourceId,
      runType: "manual_import",
      status: "succeeded",
      recordsFetched: candidates.length,
      recordsInserted: imported.length,
      recordsSkipped: skipped.length,
      finishedAt: new Date(),
    }).returning({ id: ingestionRuns.id });

    return { runId: run?.id ?? null };
  });

  return { runId: result.runId, imported, skipped };
}
