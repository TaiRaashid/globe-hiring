import test from "node:test";
import assert from "node:assert/strict";
import { parseCompanyEdit } from "./company-management.js";

test("company edit supports careers, funding and optional field clearing", () => {
  const result = parseCompanyEdit({ name: " Acme ", careersUrl: "https://example.com/jobs", fundingTotal: 2000000, fundingValuation: null, description: "", workMode: "hybrid" });
  assert.deepEqual(result.changes, { name: "Acme", careersUrl: "https://example.com/jobs", fundingTotal: 2000000, fundingValuation: null, description: "", workMode: "hybrid" });
  assert.equal(result.headquarters, undefined);
  assert.equal(parseCompanyEdit({ careersUrl: "" }).changes.careersUrl, null);
});
test("company edits cannot change identity, verification or source records", () => {
  for (const body of [{}, { id: "other" }, { verificationStatus: "verified" }, { sources: [] }, { name: " " }]) assert.throws(() => parseCompanyEdit(body));
});
test("company editing rejects invalid monetary, year, enum and URL values", () => {
  for (const body of [{ fundingTotal: -1 }, { fundingTotal: null }, { fundingValuation: 1.5 }, { foundedYear: 9999 }, { workMode: "other" }, { careersUrl: "javascript:alert(1)" }, { websiteUrl: "not a URL" }, { logoUrl: "https://u:p@example.com" }]) assert.throws(() => parseCompanyEdit(body));
});
test("headquarters editing supports create, update and explicit removal", () => {
  assert.deepEqual(parseCompanyEdit({ headquarters: { city: "Surat", country: "India", countryCode: "in", latitude: 21.17, longitude: 72.83 } }).headquarters, { city: "Surat", country: "India", countryCode: "IN", region: null, latitude: 21.17, longitude: 72.83 });
  assert.equal(parseCompanyEdit({ headquarters: null }).headquarters, null);
});
test("headquarters editing refuses missing and invalid coordinates", () => {
  for (const headquarters of [{}, { latitude: 91, longitude: 10 }, { latitude: 10, longitude: 181 }, { latitude: 0, longitude: 0 }, { latitude: "12", longitude: 20 }, { latitude: 10, longitude: Infinity }, { latitude: 10, longitude: 20, countryCode: "IND" }]) assert.throws(() => parseCompanyEdit({ headquarters }));
});
