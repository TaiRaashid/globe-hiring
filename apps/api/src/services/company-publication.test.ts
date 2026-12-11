import test from "node:test";
import assert from "node:assert/strict";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  describeCoordinateProblem,
  evaluatePublicationReadiness,
  hasValidCoordinates,
  publicationRequirementsCondition,
  publiclyVisibleCompanyCondition,
  type PublicationFacts,
} from "./company-publication.js";

const validFacts: PublicationFacts = {
  verificationStatus: "verified",
  headquarters: { latitude: 12.9716, longitude: 77.5946 },
  sourceRecordCount: 1,
};

function codes(facts: PublicationFacts): string[] {
  return evaluatePublicationReadiness(facts).issues.map((issue) => issue.code);
}

test("verified company with a valid headquarters and a source is publishable", () => {
  const result = evaluatePublicationReadiness(validFacts);
  assert.equal(result.eligibleForPublication, true);
  assert.equal(result.publiclyVisible, true);
  assert.deepEqual(result.issues, []);
});

test("company without a headquarters is not publishable", () => {
  const facts = { ...validFacts, headquarters: null };
  const result = evaluatePublicationReadiness(facts);
  assert.equal(result.eligibleForPublication, false);
  assert.equal(result.publiclyVisible, false);
  assert.deepEqual(codes(facts), ["missing_headquarters"]);
});

test("company without source records is not publishable", () => {
  const facts = { ...validFacts, sourceRecordCount: 0 };
  const result = evaluatePublicationReadiness(facts);
  assert.equal(result.eligibleForPublication, false);
  assert.equal(result.publiclyVisible, false);
  assert.deepEqual(codes(facts), ["missing_source_record"]);
});

test("invalid coordinates make a company not publishable", () => {
  const invalid: Array<[string, number, number]> = [
    ["latitude above 90", 90.0001, 10],
    ["latitude below -90", -91, 10],
    ["longitude above 180", 10, 180.5],
    ["longitude below -180", 10, -181],
    ["NaN latitude", Number.NaN, 10],
    ["NaN longitude", 10, Number.NaN],
    ["infinite latitude", Number.POSITIVE_INFINITY, 10],
    ["infinite longitude", 10, Number.NEGATIVE_INFINITY],
    ["(0, 0) placeholder", 0, 0],
  ];
  for (const [label, latitude, longitude] of invalid) {
    const facts: PublicationFacts = {
      ...validFacts,
      headquarters: { latitude, longitude },
    };
    const result = evaluatePublicationReadiness(facts);
    assert.equal(result.publiclyVisible, false, label);
    assert.deepEqual(codes(facts), ["invalid_headquarters_coordinates"], label);
  }
});

test("boundary coordinates and a single zero axis are valid", () => {
  for (const [latitude, longitude] of [
    [90, 180],
    [-90, -180],
    [0, 77.5],
    [12.9, 0],
  ] as const) {
    assert.equal(hasValidCoordinates(latitude, longitude), true, `${latitude},${longitude}`);
  }
});

test("non-numeric coordinate values are reported, not coerced", () => {
  assert.match(describeCoordinateProblem("12", 10) ?? "", /latitude is not a finite number/);
  assert.match(describeCoordinateProblem(10, null) ?? "", /longitude is not a finite number/);
  assert.match(describeCoordinateProblem(91, 10) ?? "", /latitude 91 is outside/);
});

test("unverified and rejected companies are never publicly visible, even when complete", () => {
  for (const verificationStatus of ["unverified", "rejected"] as const) {
    const result = evaluatePublicationReadiness({ ...validFacts, verificationStatus });
    assert.equal(result.eligibleForPublication, true, verificationStatus);
    assert.equal(result.publiclyVisible, false, verificationStatus);
  }
});

test("a previously verified but incomplete company is not publicly visible", () => {
  const result = evaluatePublicationReadiness({
    verificationStatus: "verified",
    headquarters: null,
    sourceRecordCount: 0,
  });
  assert.equal(result.publiclyVisible, false);
  assert.deepEqual(
    result.issues.map((issue) => issue.code),
    ["missing_headquarters", "missing_source_record"],
  );
});

test("every missing requirement is reported with an explanatory message", () => {
  const result = evaluatePublicationReadiness({
    verificationStatus: "unverified",
    headquarters: { latitude: 200, longitude: 0.5 },
    sourceRecordCount: 0,
  });
  assert.deepEqual(
    result.issues.map((issue) => issue.code),
    ["invalid_headquarters_coordinates", "missing_source_record"],
  );
  assert.match(result.issues[0]!.message, /latitude 200 is outside the range -90 to 90/);
  assert.match(result.issues[1]!.message, /provenance cannot be traced/);
});

test("SQL conditions encode headquarters, coordinate range and source requirements", () => {
  const dialect = new PgDialect();
  const requirements = dialect.sqlToQuery(publicationRequirementsCondition());
  assert.match(requirements.sql, /"company_locations"\."is_headquarters" = true/);
  assert.match(requirements.sql, /"company_locations"\."latitude" between -90 and 90/);
  assert.match(requirements.sql, /"company_locations"\."longitude" between -180 and 180/);
  assert.match(requirements.sql, /not \("company_locations"\."latitude" = 0 and "company_locations"\."longitude" = 0\)/);
  assert.match(requirements.sql, /from "company_source_records"/);
  assert.doesNotMatch(requirements.sql, /verification_status/);

  const visible = dialect.sqlToQuery(publiclyVisibleCompanyCondition());
  assert.match(visible.sql, /"companies"\."verification_status" = \$1/);
  assert.deepEqual(visible.params, ["verified"]);
  assert.match(visible.sql, /from "company_source_records"/);
});
