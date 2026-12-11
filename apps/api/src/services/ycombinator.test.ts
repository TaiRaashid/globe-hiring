import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeYcCompany,
  normalizeYcDomain,
  normalizeYcWebsite,
  fetchYcCandidates,
  fetchYcCandidatesByIds,
  classifyYcMatch,
  getYcImportBlockReason,
} from "./ycombinator.js";

test("normalizes a valid YC record into the discovery candidate shape", () => {
  const candidate = normalizeYcCompany({
    id: 271,
    slug: "airbnb",
    name: "Airbnb",
    website: "http://airbnb.com",
    all_locations: "San Francisco, CA, USA; New York, NY, USA",
    long_description: "A community marketplace.",
    one_liner: "Book unique stays.",
    team_size: 50,
    launched_at: 1217548800,
    industry: "Consumer",
    subindustry: "Travel",
    industries: ["Travel"],
    tags: ["Marketplace", "Travel"],
    batch: "W09",
    isHiring: false,
    status: "Active",
  });

  assert.ok(candidate);
  assert.equal(candidate.ycId, 271);
  assert.equal(candidate.name, "Airbnb");
  assert.equal(candidate.websiteUrl, "http://airbnb.com");
  assert.equal(candidate.normalizedDomain, "airbnb.com");
  assert.deepEqual(candidate.locations, ["San Francisco, CA, USA", "New York, NY, USA"]);
  assert.deepEqual(candidate.industries, ["Consumer", "Travel"]);
  assert.equal(candidate.teamSize, 50);
  assert.equal(candidate.batch, "W09");
  assert.equal(candidate.foundedYear, 2008);
  assert.equal(candidate.externalUrl, "https://www.ycombinator.com/companies/airbnb");
});

test("rejects malformed records without a positive numeric ID, slug, or name", () => {
  assert.equal(normalizeYcCompany(null), null);
  assert.equal(normalizeYcCompany({ id: "10", slug: "test", name: "Test" }), null);
  assert.equal(normalizeYcCompany({ id: 10, slug: "", name: "Test" }), null);
  assert.equal(normalizeYcCompany({ id: 10, slug: "test", name: "" }), null);
});

test("validates website protocols and normalizes domains", () => {
  assert.equal(normalizeYcWebsite("example.com"), "https://example.com");
  assert.equal(normalizeYcWebsite("https://www.example.com/"), "https://www.example.com");
  assert.equal(normalizeYcWebsite("javascript:alert(1)"), null);
  assert.equal(normalizeYcDomain("https://www.example.com/path"), "example.com");
  assert.equal(normalizeYcDomain(null), null);
});

test("marks missing website and description as validation issues", () => {
  const candidate = normalizeYcCompany({ id: 12, slug: "no-site", name: "No Site" });
  assert.ok(candidate);
  assert.equal(candidate.websiteUrl, null);
  assert.deepEqual(candidate.validationIssues, ["missing_or_invalid_website", "missing_description"]);
});

test("fetches the public all/hiring snapshots and merges hiring status", async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    calls.push(url);
    const isHiring = url.includes("/hiring.json");
    const payload = isHiring
      ? [{ id: 1, slug: "acme", name: "Acme" }]
      : [
          { id: 1, slug: "acme", name: "Acme", website: "https://acme.example" },
          { id: 2, slug: "beta", name: "Beta", website: "https://beta.example" },
        ];
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const candidates = await fetchYcCandidates(2);
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0]?.isHiring, true);
    assert.equal(candidates[1]?.isHiring, false);
    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("classifies external-ID, domain, ambiguous-domain, name and conflict matches", () => {
  assert.equal(classifyYcMatch({
    existingSourceCompanyId: "company-1",
    domainCompanyIds: ["company-1"],
    nameCompanyIds: [],
  }), "already_imported");
  assert.equal(classifyYcMatch({
    existingSourceCompanyId: "company-1",
    domainCompanyIds: ["company-1", "company-2"],
    nameCompanyIds: [],
  }), "conflicting_matches");
  assert.equal(classifyYcMatch({
    existingSourceCompanyId: null,
    domainCompanyIds: ["company-1"],
    nameCompanyIds: [],
  }), "domain_match");
  assert.equal(classifyYcMatch({
    existingSourceCompanyId: null,
    domainCompanyIds: ["company-1", "company-2"],
    nameCompanyIds: [],
  }), "ambiguous_domain_match");
  assert.equal(classifyYcMatch({
    existingSourceCompanyId: null,
    domainCompanyIds: [],
    nameCompanyIds: ["company-1"],
  }), "name_match_review");
  assert.equal(classifyYcMatch({
    existingSourceCompanyId: null,
    domainCompanyIds: [],
    nameCompanyIds: [],
  }), "new_candidate");
});

test("import policy requires a valid website but does not require fabricated coordinates", () => {
  const withoutWebsite = normalizeYcCompany({ id: 1, slug: "no-site", name: "No Site" });
  assert.ok(withoutWebsite);
  assert.equal(getYcImportBlockReason(withoutWebsite), "missing_or_invalid_website");

  const withWebsite = normalizeYcCompany({
    id: 2, slug: "good", name: "Good Company", website: "https://good.example",
    all_locations: "London, UK",
  });
  assert.ok(withWebsite);
  assert.equal(getYcImportBlockReason(withWebsite), null);
  assert.deepEqual(withWebsite.locations, ["London, UK"]);
});

test("selected candidate refresh returns only requested YC IDs", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    const payload = url.includes("/hiring.json")
      ? [{ id: 2, slug: "two", name: "Two" }]
      : [
          { id: 1, slug: "one", name: "One", website: "https://one.example" },
          { id: 2, slug: "two", name: "Two", website: "https://two.example" },
          { id: 3, slug: "three", name: "Three", website: "https://three.example" },
        ];
    return new Response(JSON.stringify(payload), { status: 200 });
  }) as typeof fetch;

  try {
    const candidates = await fetchYcCandidatesByIds([3, 1, 3]);
    assert.deepEqual(candidates.map((candidate) => candidate.ycId), [3, 1]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("flags inactive or dead YC company records for manual review", () => {
  const inactive = normalizeYcCompany({
    id: 9, slug: "inactive", name: "Inactive Co", website: "https://inactive.example", status: "Inactive",
  });
  assert.ok(inactive);
  assert.ok(inactive.validationIssues.includes("company_status_requires_review"));
  assert.equal(getYcImportBlockReason(inactive), "company_status_requires_review");
});
