import {
  companies,
  companyLocations,
  companySourceRecords,
  type Database,
} from "@globe-hiring/database";
import { eq, sql, type SQL } from "drizzle-orm";

/**
 * Company publication policy.
 *
 * A company may appear publicly only when ALL of the following hold:
 *   1. companies.verification_status = 'verified'
 *   2. it has a headquarters row in company_locations (is_headquarters = true)
 *      whose latitude/longitude are real, in-range coordinates
 *   3. it has at least one row in company_source_records (traceable provenance)
 *
 * The rule exists in two forms that MUST stay in sync:
 *   - SQL fragments (below), used by GET /api/companies and by the atomic
 *     approval UPDATE, so the database decides visibility on every request.
 *   - Pure TypeScript (describeCoordinateProblem / evaluatePublicationReadiness),
 *     used to explain to an administrator exactly what is missing.
 * The DB-backed integration tests compare both forms on the same fixtures.
 *
 * Nothing in this module writes data, creates locations or creates sources.
 */

const LATITUDE_MIN = -90;
const LATITUDE_MAX = 90;
const LONGITUDE_MIN = -180;
const LONGITUDE_MAX = 180;

export type VerificationStatus = "unverified" | "verified" | "rejected";

export type PublicationIssueCode =
  | "missing_headquarters"
  | "invalid_headquarters_coordinates"
  | "missing_source_record";

export interface PublicationIssue {
  code: PublicationIssueCode;
  message: string;
}

export interface PublicationFacts {
  verificationStatus: VerificationStatus;
  headquarters: { latitude: number; longitude: number } | null;
  sourceRecordCount: number;
}

export interface PublicationReadiness {
  /** Headquarters and provenance requirements are met (status not considered). */
  eligibleForPublication: boolean;
  /** Eligible AND verified: the company is allowed in public results. */
  publiclyVisible: boolean;
  issues: PublicationIssue[];
}

/**
 * Returns why a coordinate pair is not a real location, or null when it is.
 * Exactly (0, 0) is rejected: it is the usual placeholder for "unknown" and no
 * company headquarters is at that ocean point.
 */
export function describeCoordinateProblem(
  latitude: unknown,
  longitude: unknown,
): string | null {
  if (typeof latitude !== "number" || !Number.isFinite(latitude)) {
    return "latitude is not a finite number";
  }
  if (typeof longitude !== "number" || !Number.isFinite(longitude)) {
    return "longitude is not a finite number";
  }
  if (latitude < LATITUDE_MIN || latitude > LATITUDE_MAX) {
    return `latitude ${latitude} is outside the range ${LATITUDE_MIN} to ${LATITUDE_MAX}`;
  }
  if (longitude < LONGITUDE_MIN || longitude > LONGITUDE_MAX) {
    return `longitude ${longitude} is outside the range ${LONGITUDE_MIN} to ${LONGITUDE_MAX}`;
  }
  if (latitude === 0 && longitude === 0) {
    return "coordinates are exactly (0, 0), which is a placeholder and not a real location";
  }
  return null;
}

export function hasValidCoordinates(latitude: unknown, longitude: unknown): boolean {
  return describeCoordinateProblem(latitude, longitude) === null;
}

export function evaluatePublicationReadiness(
  facts: PublicationFacts,
): PublicationReadiness {
  const issues: PublicationIssue[] = [];

  if (!facts.headquarters) {
    issues.push({
      code: "missing_headquarters",
      message:
        "The company has no headquarters location. A headquarters with real coordinates is required.",
    });
  } else {
    const problem = describeCoordinateProblem(
      facts.headquarters.latitude,
      facts.headquarters.longitude,
    );
    if (problem) {
      issues.push({
        code: "invalid_headquarters_coordinates",
        message: `The headquarters coordinates are not valid: ${problem}.`,
      });
    }
  }

  if (!Number.isInteger(facts.sourceRecordCount) || facts.sourceRecordCount < 1) {
    issues.push({
      code: "missing_source_record",
      message:
        "The company has no source record, so its provenance cannot be traced.",
    });
  }

  const eligibleForPublication = issues.length === 0;
  return {
    eligibleForPublication,
    publiclyVisible:
      eligibleForPublication && facts.verificationStatus === "verified",
    issues,
  };
}

// ---------------------------------------------------------------------------
// SQL form of the policy. Column references are fully qualified so the
// fragments are safe inside the list query, which already joins
// company_locations (the inner subquery scope shadows the outer alias).
// NaN and +/-Infinity fail the BETWEEN checks in PostgreSQL.
// ---------------------------------------------------------------------------

function validCoordinatesCondition(): SQL {
  return sql`(
    ${companyLocations.latitude} between ${sql.raw(String(LATITUDE_MIN))} and ${sql.raw(String(LATITUDE_MAX))}
    and ${companyLocations.longitude} between ${sql.raw(String(LONGITUDE_MIN))} and ${sql.raw(String(LONGITUDE_MAX))}
    and not (${companyLocations.latitude} = 0 and ${companyLocations.longitude} = 0)
  )`;
}

/** The company has a headquarters row with real, in-range coordinates. */
export function hasValidHeadquartersCondition(): SQL {
  return sql`exists (
    select 1 from ${companyLocations}
    where ${companyLocations.companyId} = ${companies.id}
      and ${companyLocations.isHeadquarters} = true
      and ${validCoordinatesCondition()}
  )`;
}

/** The company has at least one source record. */
export function hasSourceRecordCondition(): SQL {
  return sql`exists (
    select 1 from ${companySourceRecords}
    where ${companySourceRecords.companyId} = ${companies.id}
  )`;
}

/** Headquarters and provenance requirements (verification status excluded). */
export function publicationRequirementsCondition(): SQL {
  return sql`(${hasValidHeadquartersCondition()} and ${hasSourceRecordCondition()})`;
}

/** Full public-visibility rule: verified AND requirements met. */
export function publiclyVisibleCompanyCondition(): SQL {
  return sql`(${eq(companies.verificationStatus, "verified")} and ${publicationRequirementsCondition()})`;
}

// ---------------------------------------------------------------------------
// Read-only lookup used to explain a refused approval.
// ---------------------------------------------------------------------------

export interface CompanyPublicationReadiness extends PublicationReadiness {
  companyId: string;
  verificationStatus: VerificationStatus;
}

export async function getCompanyPublicationReadiness(
  database: Database,
  companyId: string,
): Promise<CompanyPublicationReadiness | null> {
  const [row] = await database
    .select({
      id: companies.id,
      verificationStatus: companies.verificationStatus,
      headquartersId: companyLocations.id,
      headquartersLatitude: companyLocations.latitude,
      headquartersLongitude: companyLocations.longitude,
      sourceRecordCount: sql<number>`(
        select count(*)::int from ${companySourceRecords}
        where ${companySourceRecords.companyId} = ${companies.id}
      )`,
    })
    .from(companies)
    .leftJoin(
      companyLocations,
      sql`${companyLocations.companyId} = ${companies.id} and ${companyLocations.isHeadquarters} = true`,
    )
    .where(eq(companies.id, companyId))
    .limit(1);

  if (!row) return null;

  const readiness = evaluatePublicationReadiness({
    verificationStatus: row.verificationStatus,
    headquarters:
      row.headquartersId === null ||
      row.headquartersLatitude === null ||
      row.headquartersLongitude === null
        ? null
        : {
            latitude: row.headquartersLatitude,
            longitude: row.headquartersLongitude,
          },
    sourceRecordCount: Number(row.sourceRecordCount),
  });

  return {
    companyId: row.id,
    verificationStatus: row.verificationStatus,
    ...readiness,
  };
}
