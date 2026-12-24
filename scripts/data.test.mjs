import test from "node:test";
import assert from "node:assert/strict";
import rows from "../src/companies.json" with { type: "json" };
import { validate, match, extract } from "./data.mjs";
test("release dataset", () => validate(rows));
for (const change of [
  { latitude: 93 },
  { longitude: null },
  { status: "IPO" },
  { website: "http://example.com" },
  { sources: [] },
  { verified: "invalid" },
]) {
  test("reject " + JSON.stringify(change), () =>
    assert.throws(() => validate([{ ...rows[0], ...change }])),
  );
}
test("duplicate domains and names", () => {
  for (const change of [
    { website: rows[1].website, id: rows[1].id },
    { name: rows[1].name.toUpperCase() },
  ])
    assert.throws(() => validate([{ ...rows[0], ...change }, rows[1]]));
});
test("parse structured address", () =>
  assert.equal(
    extract(
      '<script type="application/ld+json">{"@type":"Organization","address":{"addressLocality":"London"}}</script>',
      "https://example.com",
    ).city,
    "London",
  ));
test("skip challenge", () =>
  assert.throws(() =>
    extract("<title>CAPTCHA</title>", "https://example.com"),
  ));
test("reject conflicting and ambiguous results", () => {
  const city = { city: "London", country: "UK" },
    hit = { ...city, lat: 51, lon: 0, rank: { confidence: 1 } };
  assert.equal(match(city, [hit]).latitude, 51);
  assert.equal(match(city, [hit, hit]), null);
  assert.equal(match(city, [{ ...hit, country: "Canada" }]), null);
});

test("extracts contact links, nested address and description", () => {
  const c = extract(
    '<meta name="description" content="Example"><address>1 <b>Main</b> Street</address><a href="https://other.example/contact">Other</a><a href="/contact">Contact</a>',
    "https://example.com",
  );
  assert.equal(c.description, "Example");
  assert.equal(c.address, "1 Main Street");
  assert.equal(c.contact, "https://example.com/contact");
});
