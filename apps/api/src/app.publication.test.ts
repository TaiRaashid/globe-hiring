import test from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import type { Database } from "@globe-hiring/database";
import { buildApp } from "./app.js";

/**
 * Route-level tests that use a recording stub instead of a database.
 *
 * They verify the control flow of PATCH /api/admin/companies/:id/verification
 * and the SQL that GET /api/companies builds. They cannot prove how PostgreSQL
 * evaluates that SQL; app.publication.integration.test.ts does that when
 * TEST_DATABASE_URL points at a test database.
 */

const ADMIN_TOKEN = "test-admin-token-with-enough-length";
const dialect = new PgDialect();

interface RecordedCall {
  method: string;
  args: unknown[];
}
interface RecordedQuery {
  kind: "select" | "update";
  calls: RecordedCall[];
}

function createStubDatabase(results: {
  select?: unknown[][];
  update?: unknown[][];
}) {
  const queries: RecordedQuery[] = [];
  let selectIndex = 0;
  let updateIndex = 0;

  const start = (kind: RecordedQuery["kind"], result: unknown) => {
    const query: RecordedQuery = { kind, calls: [] };
    queries.push(query);
    const proxy: object = new Proxy(function stub() {}, {
      get(_target, property) {
        if (property === "then") {
          return (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
            Promise.resolve(result).then(resolve, reject);
        }
        return (...args: unknown[]) => {
          query.calls.push({ method: String(property), args });
          return proxy;
        };
      },
    });
    return proxy;
  };

  const database = {
    select: () => start("select", results.select?.[selectIndex++] ?? []),
    update: () => start("update", results.update?.[updateIndex++] ?? []),
  } as unknown as Database;

  return { database, queries };
}

function renderedArgs(query: RecordedQuery, method: string): string[] {
  return query.calls
    .filter((call) => call.method === method)
    .flatMap((call) => call.args)
    .map((arg) => dialect.sqlToQuery(arg as SQL).sql);
}

function whereSql(query: RecordedQuery): string {
  const [rendered] = renderedArgs(query, "where");
  assert.ok(rendered, "query has a where clause");
  return rendered;
}

async function patchVerification(
  database: Database,
  id: string,
  verificationStatus: string,
  token: string | undefined = ADMIN_TOKEN,
) {
  const app = await buildApp({
    database,
    adminApiToken: ADMIN_TOKEN,
    logger: false,
  });
  try {
    return await app.inject({
      method: "PATCH",
      url: `/api/admin/companies/${id}/verification`,
      headers: token ? { "x-admin-token": token } : {},
      payload: { verificationStatus },
    });
  } finally {
    await app.close();
  }
}

const updatedRow = (status: string) => ({ id: "c1", name: "Acme", verificationStatus: status });

test("approval of a complete company succeeds and the publication rule is part of the UPDATE", async () => {
  const { database, queries } = createStubDatabase({ update: [[updatedRow("verified")]] });
  const response = await patchVerification(database, "c1", "verified");

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().data.verificationStatus, "verified");
  assert.equal(queries.length, 1, "no extra readiness query when the update succeeds");
  const where = whereSql(queries[0]!);
  assert.match(where, /"companies"\."id" = \$1/);
  assert.match(where, /"company_locations"\."is_headquarters" = true/);
  assert.match(where, /between -90 and 90/);
  assert.match(where, /from "company_source_records"/);
});

test("approval is refused with a 422 naming a missing headquarters and a missing source", async () => {
  const { database, queries } = createStubDatabase({
    update: [[]],
    select: [[
      {
        id: "c1",
        verificationStatus: "unverified",
        headquartersId: null,
        headquartersLatitude: null,
        headquartersLongitude: null,
        sourceRecordCount: 0,
      },
    ]],
  });
  const response = await patchVerification(database, "c1", "verified");

  assert.equal(response.statusCode, 422);
  const body = response.json();
  assert.equal(body.error, "company_not_publishable");
  assert.equal(body.companyId, "c1");
  assert.deepEqual(
    body.issues.map((issue: { code: string }) => issue.code),
    ["missing_headquarters", "missing_source_record"],
  );
  assert.match(body.message, /no headquarters location/);
  assert.match(body.message, /no source record/);
  assert.equal(queries.filter((query) => query.kind === "update").length, 1, "no second write");
});

test("approval is refused when the headquarters coordinates are invalid", async () => {
  const { database } = createStubDatabase({
    update: [[]],
    select: [[
      {
        id: "c1",
        verificationStatus: "unverified",
        headquartersId: "loc-1",
        headquartersLatitude: 123,
        headquartersLongitude: 10,
        sourceRecordCount: 2,
      },
    ]],
  });
  const response = await patchVerification(database, "c1", "verified");

  assert.equal(response.statusCode, 422);
  const body = response.json();
  assert.deepEqual(
    body.issues.map((issue: { code: string }) => issue.code),
    ["invalid_headquarters_coordinates"],
  );
  assert.match(body.message, /latitude 123 is outside the range -90 to 90/);
});

test("approval is refused when only the source record is missing", async () => {
  const { database } = createStubDatabase({
    update: [[]],
    select: [[
      {
        id: "c1",
        verificationStatus: "unverified",
        headquartersId: "loc-1",
        headquartersLatitude: 51.5,
        headquartersLongitude: -0.12,
        sourceRecordCount: 0,
      },
    ]],
  });
  const response = await patchVerification(database, "c1", "verified");

  assert.equal(response.statusCode, 422);
  assert.deepEqual(
    response.json().issues.map((issue: { code: string }) => issue.code),
    ["missing_source_record"],
  );
});

test("approving an unknown company returns 404", async () => {
  const { database } = createStubDatabase({ update: [[]], select: [[]] });
  const response = await patchVerification(database, "missing", "verified");
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error, "company_not_found");
});

test("approval that fails only because the company changed concurrently returns 409", async () => {
  const { database } = createStubDatabase({
    update: [[]],
    select: [[
      {
        id: "c1",
        verificationStatus: "unverified",
        headquartersId: "loc-1",
        headquartersLatitude: 51.5,
        headquartersLongitude: -0.12,
        sourceRecordCount: 1,
      },
    ]],
  });
  const response = await patchVerification(database, "c1", "verified");
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error, "company_publication_state_changed");
});

test("rejecting an incomplete company is still allowed and is not gated by the policy", async () => {
  const { database, queries } = createStubDatabase({ update: [[updatedRow("rejected")]] });
  const response = await patchVerification(database, "c1", "rejected");

  assert.equal(response.statusCode, 200);
  assert.equal(response.json().data.verificationStatus, "rejected");
  assert.equal(queries.length, 1);
  const where = whereSql(queries[0]!);
  assert.doesNotMatch(where, /company_source_records/);
  assert.doesNotMatch(where, /company_locations/);
});

test("resetting a company to unverified is not gated by the policy", async () => {
  const { database, queries } = createStubDatabase({ update: [[updatedRow("unverified")]] });
  const response = await patchVerification(database, "c1", "unverified");

  assert.equal(response.statusCode, 200);
  assert.doesNotMatch(whereSql(queries[0]!), /company_source_records/);
});

test("rejecting an unknown company returns 404 without a readiness lookup", async () => {
  const { database, queries } = createStubDatabase({ update: [[]] });
  const response = await patchVerification(database, "missing", "rejected");
  assert.equal(response.statusCode, 404);
  assert.equal(queries.length, 1);
});

test("the verification endpoint still requires the admin token and a valid status", async () => {
  const { database, queries } = createStubDatabase({});
  const noToken = await patchVerification(database, "c1", "verified", "");
  assert.equal(noToken.statusCode, 401);
  const wrongToken = await patchVerification(database, "c1", "verified", "wrong-token");
  assert.equal(wrongToken.statusCode, 401);
  const badStatus = await patchVerification(database, "c1", "published");
  assert.equal(badStatus.statusCode, 400);
  assert.equal(queries.length, 0, "no database access before authorization and validation");
});

test("GET /api/companies applies the publication rule and a unique ordering tie-breaker", async () => {
  const row = {
    id: "c1",
    slug: "acme",
    name: "Acme",
    logoUrl: null,
    websiteUrl: "https://acme.example",
    description: "",
    foundedYear: null,
    workMode: null,
    teamSizeLabel: null,
    fundingStage: null,
    fundingTotal: 0,
    verificationStatus: "verified",
    location: { city: "London", region: null, country: "UK", latitude: 51.5, longitude: -0.12 },
    industries: [],
  };
  const { database, queries } = createStubDatabase({ select: [[row]] });
  const app = await buildApp({ database, logger: false });
  try {
    const response = await app.inject({ method: "GET", url: "/api/companies?limit=5&offset=10" });
    assert.equal(response.statusCode, 200);
    const body = response.json();
    // Response contract is unchanged.
    assert.deepEqual(Object.keys(body), ["data", "pagination", "filters"]);
    assert.deepEqual(body.pagination, { limit: 5, offset: 10, hasMore: false });
    assert.equal(body.data[0].id, "c1");
  } finally {
    await app.close();
  }

  const listQuery = queries[0]!;
  const where = whereSql(listQuery);
  assert.match(where, /"companies"\."verification_status" = \$1/);
  assert.match(where, /"company_locations"\."is_headquarters" = true/);
  assert.match(where, /between -90 and 90/);
  assert.match(where, /between -180 and 180/);
  assert.match(where, /from "company_source_records"/);

  // Name first, then the primary key as a unique tie-breaker.
  assert.deepEqual(renderedArgs(listQuery, "orderBy"), [
    '"companies"."name" asc',
    '"companies"."id" asc',
  ]);
});
