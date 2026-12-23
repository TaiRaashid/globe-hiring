import { randomUUID } from "node:crypto";
import {
  companies,
  companyIndustries,
  companySourceRecords,
  industries,
  ingestionRuns,
  type Database,
} from "@globe-hiring/database";
import { and, eq, sql } from "drizzle-orm";
import { getYcImportBlockReason, normalizeYcDomain, type YcCandidate } from "./ycombinator.js";

export interface YcImportResult {
  runId: string | null;
  imported: Array<{ ycId: number; companyId: string; name: string; slug: string }>;
  skipped: Array<{ ycId: number; name: string; reason: string }>;
}

function normalizeName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
}

/**
 * Imports selected YC candidates transactionally. The upstream company ID,
 * profile URL, normalized domain and raw record are retained as provenance.
 * Location coordinates are intentionally not fabricated from YC's free-text
 * location field. New companies always enter the unverified review queue.
 */
export async function importYcCandidates(
  database: Database,
  sourceId: string,
  candidates: YcCandidate[],
): Promise<YcImportResult> {
  const imported: YcImportResult["imported"] = [];
  const skipped: YcImportResult["skipped"] = [];

  const result = await database.transaction(async (tx) => {
    for (const candidate of candidates) {
      const blockReason = getYcImportBlockReason(candidate);
      if (blockReason) {
        skipped.push({ ycId: candidate.ycId, name: candidate.name, reason: blockReason });
        continue;
      }

      const domain = normalizeYcDomain(candidate.websiteUrl);
      if (!domain) {
        skipped.push({ ycId: candidate.ycId, name: candidate.name, reason: "missing_or_invalid_website" });
        continue;
      }

      await tx.execute(sql`SELECT pg_advisory_xact_lock(0, hashtext(${`yc:${candidate.ycId}`}))`);
      await tx.execute(sql`SELECT pg_advisory_xact_lock(1, hashtext(${`domain:${domain}`}))`);

      const [sourceMatch] = await tx.select({ companyId: companySourceRecords.companyId })
        .from(companySourceRecords)
        .where(and(
          eq(companySourceRecords.sourceId, sourceId),
          eq(companySourceRecords.externalId, String(candidate.ycId)),
        )).limit(1);
      if (sourceMatch) {
        skipped.push({ ycId: candidate.ycId, name: candidate.name, reason: "already_imported" });
        continue;
      }

      const existingCompanies = await tx.select({
        id: companies.id, name: companies.name, slug: companies.slug, websiteUrl: companies.websiteUrl,
      }).from(companies);
      const sourceDomainRows = await tx.select({
        companyId: companySourceRecords.companyId, normalizedDomain: companySourceRecords.normalizedDomain,
      }).from(companySourceRecords);

      const domainIds = new Set<string>();
      for (const row of sourceDomainRows) if (row.normalizedDomain === domain) domainIds.add(row.companyId);
      for (const row of existingCompanies) if (normalizeYcDomain(row.websiteUrl) === domain) domainIds.add(row.id);
      if (domainIds.size) {
        skipped.push({
          ycId: candidate.ycId, name: candidate.name,
          reason: domainIds.size === 1 ? "domain_match_requires_review" : "ambiguous_domain_match_requires_review",
        });
        continue;
      }

      const normalizedName = normalizeName(candidate.name);
      if (existingCompanies.some((row) => normalizeName(row.name) === normalizedName)) {
        skipped.push({ ycId: candidate.ycId, name: candidate.name, reason: "name_match_requires_review" });
        continue;
      }

      const slugBase = candidate.slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "yc-company";
      const slug = `${slugBase}-yc${candidate.ycId}`;
      if (existingCompanies.some((row) => row.slug === slug)) {
        skipped.push({ ycId: candidate.ycId, name: candidate.name, reason: "slug_match_requires_review" });
        continue;
      }

      const companyId = randomUUID();
      const now = new Date();
      await tx.insert(companies).values({
        id: companyId,
        slug,
        name: candidate.name,
        logoUrl: typeof candidate.rawData.small_logo_thumb_url === "string"
          ? candidate.rawData.small_logo_thumb_url : null,
        websiteUrl: candidate.websiteUrl,
        description: candidate.description,
        foundedYear: candidate.foundedYear,
        teamSizeLabel: candidate.teamSize === null ? null : String(candidate.teamSize),
        verificationStatus: "unverified",
        createdAt: now,
        updatedAt: now,
      });

      const industryNames = [...new Set(candidate.industries.map((name) => name.trim()).filter(Boolean))].slice(0, 10);
      for (const industryName of industryNames) {
        const industrySlug = industryName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
          .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
        if (!industrySlug) continue;
        const [existingIndustry] = await tx.select({ id: industries.id })
          .from(industries).where(eq(industries.slug, industrySlug)).limit(1);
        let industryId = existingIndustry?.id;
        if (!industryId) {
          const [created] = await tx.insert(industries)
            .values({ name: industryName, slug: industrySlug })
            .onConflictDoNothing().returning({ id: industries.id });
          industryId = created?.id;
          if (!industryId) {
            const [conflict] = await tx.select({ id: industries.id })
              .from(industries).where(eq(industries.slug, industrySlug)).limit(1);
            industryId = conflict?.id;
          }
        }
        if (industryId) {
          await tx.insert(companyIndustries).values({ companyId, industryId }).onConflictDoNothing();
        }
      }

      await tx.insert(companySourceRecords).values({
        companyId,
        sourceId,
        externalId: String(candidate.ycId),
        externalUrl: candidate.externalUrl,
        normalizedDomain: domain,
        rawData: {
          ...candidate.rawData,
          normalized: {
            name: candidate.name,
            websiteUrl: candidate.websiteUrl,
            batch: candidate.batch,
            industries: candidate.industries,
            tags: candidate.tags,
            locations: candidate.locations,
            isHiring: candidate.isHiring,
          },
          source: "yc-oss",
          fetchedAt: now.toISOString(),
        },
      });

      imported.push({ ycId: candidate.ycId, companyId, name: candidate.name, slug });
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
