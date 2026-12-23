import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { eq, like } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  companies,
  companyLocations,
  companySourceRecords,
  createDatabase,
  dataSources,
  type Database,
} from "@globe-hiring/database";
import { buildApp } from "./app.js";
import { getCompanyPublicationReadiness } from "./services/company-publication.js";

/**
 * Database-backed tests of the publication policy.
 *
 * They run only when TEST_DATABASE_URL points at a MIGRATED database whose name
 * contains "test" (for example globe_hiring_test). They never run against any
 * other database. All fixtures use ids starting with "pubgate-" and are removed
 * afterwards; nothing else is touched.
 */

const ADMIN_TOKEN = "integration-test-admin-token-long-enough";
const PREFIX = "pubgate-";
const SEARCH = "zzpubgate";

function skipReason(): string | false {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return "TEST_DATABASE_URL is not set";
  try {
    const name = new URL(url).pathname.replace(/^\//, "");
    if (!/test/i.test(name)) {
      return `database "${name}" is not a test database (its name must contain "test")`;
    }
  } catch {
    return "TEST_DATABASE_URL is not a valid URL";
  }
  return false;
}

type Status = "unverified" | "verified" | "rejected";

interface Fixture {
  id: string;
  status: Status;
  hq: { latitude: number; longitude: number } | null;
  /** A valid non-headquarters location: must never satisfy the HQ requirement. */
  extraLocation?: { latitude: number; longitude: number };
  sources: number;
  name?: string;
}

const VALID = { latitude: 51.5074, longitude: -0.1278 };

const FIXTURES: Fixture[] = [
  { id: "ok-verified", status: "verified", hq: VALID, sources: 1 },
  { id: "ok-boundary", status: "verified", hq: { latitude: 90, longitude: 180 }, sources: 1 },
  { id: "ok-two-sources", status: "verified", hq: VALID, sources: 2 },
  { id: "ok-unverified", status: "unverified", hq: VALID, sources: 1 },
  { id: "ok-rejected", status: "rejected", hq: VALID, sources: 1 },
  { id: "no-hq-row", status: "verified", hq: null, extraLocation: VALID, sources: 1 },
  { id: "no-location", status: "verified", hq: null, sources: 1 },
  { id: "bad-latitude", status: "verified", hq: { latitude: 91, longitude: 10 }, sources: 1 },
  { id: "bad-longitude", status: "verified", hq: { latitude: 10, longitude: -181 }, sources: 1 },
  { id: "nan-latitude", status: "verified", hq: { latitude: Number.NaN, longitude: 10 }, sources: 1 },
  { id: "infinite-longitude", status: "verified", hq: { latitude: 10, longitude: Number.POSITIVE_INFINITY }, sources: 1 },
  { id: "zero-zero", status: "verified", hq: { latitude: 0, longitude: 0 }, sources: 1 },
  { id: "no-source", status: "verified", hq: VALID, sources: 0 },
  { id: "incomplete-unverified", status: "unverified", hq: null, sources: 0 },
  { id: "fixable", status: "unverified", hq: VALID, sources: 0 },
  { id: "twin-a", status: "verified", hq: VALID, sources: 1, name: "Twin" },
  { id: "twin-b", status: "verified", hq: VALID, sources: 1, name: "Twin" },
  { id: "twin-c", status: "verified", hq: VALID, sources: 1, name: "Twin" },
];

const idOf = (key: string) => `${PREFIX}${key}`;

const EXPECTED_ISSUES: Record<string, string[]> = {
  "no-hq-row": ["missing_headquarters"],
  "no-location": ["missing_headquarters"],
  "bad-latitude": ["invalid_headquarters_coordinates"],
  "bad-longitude": ["invalid_headquarters_coordinates"],
  "nan-latitude": ["invalid_headquarters_coordinates"],
  "infinite-longitude": ["invalid_headquarters_coordinates"],
  "zero-zero": ["invalid_headquarters_coordinates"],
  "no-source": ["missing_source_record"],
  "incomplete-unverified": ["missing_headquarters", "missing_source_record"],
  fixable: ["missing_source_record"],
};

const PUBLISHABLE_KEYS = [
  "ok-verified",
  "ok-boundary",
  "ok-two-sources",
  "twin-a",
  "twin-b",
  "twin-c",
];

describe("company publication policy (database)", { skip: skipReason() }, () => {
  let db: Database;
  let end: () => Promise<void>;
  let app: FastifyInstance;
  let sourceId: string;
  const sourceKey = `${PREFIX}test-source-${Date.now()}`;

  async function addSourceRecord(companyId: string, n: number) {
    await db.insert(companySourceRecords).values({
      companyId,
      sourceId,
      externalId: `${companyId}-${n}`,
      externalUrl: `https://example.test/${companyId}/${n}`,
    });
  }

  async function publicIds(query = `q=${SEARCH}&limit=100`): Promise<string[]> {
    const response = await app.inject({ method: "GET", url: `/api/companies?${query}` });
    assert.equal(response.statusCode, 200);
    return (response.json().data as Array<{ id: string }>).map((row) => row.id);
  }

  async function patch(id: string, verificationStatus: string) {
    return app.inject({
      method: "PATCH",
      url: `/api/admin/companies/${id}/verification`,
      headers: { "x-admin-token": ADMIN_TOKEN },
      payload: { verificationStatus },
    });
  }

  async function statusOf(id: string): Promise<string | undefined> {
    const [row] = await db
      .select({ status: companies.verificationStatus })
      .from(companies)
      .where(eq(companies.id, id));
    return row?.status;
  }

  async function cleanup() {
    await db.delete(companies).where(like(companies.id, `${PREFIX}%`));
    await db.delete(dataSources).where(eq(dataSources.key, sourceKey));
  }

  before(async () => {
    const created = createDatabase(process.env.TEST_DATABASE_URL!);
    db = created.db;
    end = () => created.client.end({ timeout: 5 });
    await cleanup();

    const [source] = await db
      .insert(dataSources)
      .values({ key: sourceKey, name: "Publication test source", kind: "test", enabled: false })
      .returning({ id: dataSources.id });
    sourceId = source!.id;

    for (const fixture of FIXTURES) {
      const id = idOf(fixture.id);
      await db.insert(companies).values({
        id,
        slug: id,
        name: `ZZPubGate ${fixture.name ?? fixture.id}`,
        verificationStatus: fixture.status,
      });
      if (fixture.hq) {
        await db.insert(companyLocations).values({
          companyId: id,
          city: "Testville",
          country: "Testland",
          latitude: fixture.hq.latitude,
          longitude: fixture.hq.longitude,
          isHeadquarters: true,
        });
      }
      if (fixture.extraLocation) {
        await db.insert(companyLocations).values({
          companyId: id,
          city: "Elsewhere",
          country: "Testland",
          latitude: fixture.extraLocation.latitude,
          longitude: fixture.extraLocation.longitude,
          isHeadquarters: false,
        });
      }
      for (let n = 1; n <= fixture.sources; n += 1) await addSourceRecord(id, n);
    }

    app = await buildApp({ database: db, adminApiToken: ADMIN_TOKEN, logger: false });
  });

  after(async () => {
    try {
      await cleanup();
    } finally {
      await app?.close();
      await end?.();
    }
  });

  it("the public list contains exactly the publishable verified companies", async () => {
    const ids = await publicIds();
    assert.deepEqual(
      [...ids].sort(),
      PUBLISHABLE_KEYS.map(idOf).sort(),
      "verified companies without a valid HQ or without a source, and unverified or rejected companies, must be excluded",
    );
    assert.equal(new Set(ids).size, ids.length, "no duplicates despite multiple source records");
  });

  it("previously verified but incomplete companies are excluded from public results", async () => {
    const ids = new Set(await publicIds());
    for (const key of Object.keys(EXPECTED_ISSUES)) {
      const fixture = FIXTURES.find((item) => item.id === key)!;
      if (fixture.status === "verified") {
        assert.equal(await statusOf(idOf(key)), "verified", `${key} is still marked verified`);
        assert.equal(ids.has(idOf(key)), false, `${key} must not be public`);
      }
    }
  });

  it("the SQL list rule and the TypeScript readiness rule agree for every fixture", async () => {
    const ids = new Set(await publicIds());
    for (const fixture of FIXTURES) {
      const id = idOf(fixture.id);
      const readiness = await getCompanyPublicationReadiness(db, id);
      assert.ok(readiness, fixture.id);
      assert.equal(readiness.publiclyVisible, ids.has(id), `visibility disagreement for ${fixture.id}`);
      assert.deepEqual(
        readiness.issues.map((issue) => issue.code),
        EXPECTED_ISSUES[fixture.id] ?? [],
        `issues for ${fixture.id}`,
      );
    }
  });

  it("filters still work together with the publication rule", async () => {
    assert.deepEqual(await publicIds(`q=${SEARCH}%20ok-boundary&limit=100`), [idOf("ok-boundary")]);
    assert.deepEqual(await publicIds(`q=${SEARCH}%20no-source&limit=100`), []);
    assert.deepEqual(await publicIds(`q=${SEARCH}%20ok-unverified&limit=100`), []);
    assert.deepEqual(
      await publicIds(`q=${SEARCH}%20ok-verified&country=Testland&city=Testville&limit=100`),
      [idOf("ok-verified")],
    );
  });

  it("offset pagination is stable when several companies share a name", async () => {
    const collected: string[] = [];
    for (let offset = 0; offset < 10; offset += 1) {
      const response = await app.inject({
        method: "GET",
        url: `/api/companies?q=${SEARCH}%20twin&limit=1&offset=${offset}`,
      });
      const body = response.json();
      collected.push(...body.data.map((row: { id: string }) => row.id));
      if (!body.pagination.hasMore) break;
    }
    assert.deepEqual(collected, ["twin-a", "twin-b", "twin-c"].map(idOf));
  });

  it("approval is refused for every incomplete company and nothing changes", async () => {
    for (const [key, expectedCodes] of Object.entries(EXPECTED_ISSUES)) {
      const id = idOf(key);
      const before = await statusOf(id);
      const response = await patch(id, "verified");
      assert.equal(response.statusCode, 422, key);
      const body = response.json();
      assert.equal(body.error, "company_not_publishable", key);
      assert.deepEqual(body.issues.map((issue: { code: string }) => issue.code), expectedCodes, key);
      assert.equal(await statusOf(id), before, `${key} status must be unchanged`);
    }
  });

  it("rejecting an incomplete company is still possible", async () => {
    for (const key of ["incomplete-unverified", "no-source", "bad-latitude", "no-location"]) {
      const response = await patch(idOf(key), "rejected");
      assert.equal(response.statusCode, 200, key);
      assert.equal(await statusOf(idOf(key)), "rejected", key);
    }
  });

  it("approving an unknown company returns 404", async () => {
    const response = await patch(idOf("does-not-exist"), "verified");
    assert.equal(response.statusCode, 404);
  });

  it("a complete unverified company becomes public only after approval", async () => {
    const id = idOf("ok-unverified");
    assert.equal((await publicIds()).includes(id), false);
    const response = await patch(id, "verified");
    assert.equal(response.statusCode, 200);
    assert.equal(response.json().data.verificationStatus, "verified");
    assert.equal((await publicIds()).includes(id), true);
  });

  it("a refused company can be approved once real provenance exists, and drops out again if it is removed", async () => {
    const id = idOf("fixable");
    assert.equal((await patch(id, "verified")).statusCode, 422);

    await addSourceRecord(id, 1);
    const approved = await patch(id, "verified");
    assert.equal(approved.statusCode, 200);
    assert.equal((await publicIds()).includes(id), true);

    await db.delete(companySourceRecords).where(eq(companySourceRecords.companyId, id));
    assert.equal(await statusOf(id), "verified");
    assert.equal((await publicIds()).includes(id), false, "still verified, but no longer public");
  });
});
