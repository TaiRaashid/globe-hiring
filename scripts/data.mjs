import { parse } from "parse5";
import assert from "node:assert/strict";

export const norm = (s) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
export function domain(url) {
  const u = new URL(url);
  assert(
    u.protocol === "https:" && !u.username && !u.password,
    "Expected HTTPS",
  );
  return u.hostname.replace(/^www\./, "");
}
export function validate(rows) {
  const names = new Set(),
    hosts = new Set();
  assert(rows.length);
  for (const r of rows) {
    for (const key of [
      "name",
      "description",
      "city",
      "address",
      "industry",
      "country",
    ])
      assert(
        typeof r[key] === "string" && r[key].trim(),
        r.name + " missing " + key,
      );
    const host = domain(r.website),
      name = norm(r.name);
    assert(name && !names.has(name) && !hosts.has(host), "Duplicate " + r.name);
    names.add(name);
    hosts.add(host);
    assert(
      r.id === host && r.status === "active-private",
      "Review identity and status for " + r.name,
    );
    assert(
      /^\d{4}-\d\d-\d\d$/.test(r.verified) &&
        new Date(r.verified).toISOString().startsWith(r.verified) &&
        r.verified <= new Date().toISOString().slice(0, 10),
      r.name + " invalid date",
    );
    assert(
      ["city", "address"].includes(r.precision) &&
        Number.isFinite(r.latitude) &&
        Math.abs(r.latitude) <= 90 &&
        Number.isFinite(r.longitude) &&
        Math.abs(r.longitude) <= 180 &&
        (r.latitude || r.longitude),
      r.name + " coordinates",
    );
    assert(Array.isArray(r.sources) && r.sources.length);
    r.sources.forEach(domain);
    if (r.linkedin) domain(r.linkedin);
    if (r.logo) domain(r.logo);
  }
}
export function extract(html, url) {
  const tags = new Map();
  function* subtree(root) {
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      yield node;
      const children = node.childNodes || [];
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
  for (const node of subtree(parse(html))) {
    if (!node.tagName) continue;
    if (!tags.has(node.tagName)) tags.set(node.tagName, []);
    tags.get(node.tagName).push(node);
  }
  const elements = (name) => tags.get(name) || [];
  const attr = (node, key) => node?.attrs?.find((a) => a.name === key)?.value;
  const text = (node) =>
    node
      ? Array.from(subtree(node), (n) =>
          n.nodeName === "#text" ? n.value : "",
        ).join("")
      : "";
  if (
    /captcha|just a moment|access denied/i.test(text(elements("title")[0])) ||
    elements("iframe").some((el) => /captcha/i.test(attr(el, "src")))
  )
    throw Error("Manual access needed");
  const nodes = [];
  function visit(x) {
    if (Array.isArray(x)) x.forEach(visit);
    else if (x && typeof x === "object") {
      nodes.push(x);
      visit(x["@graph"]);
    }
  }
  elements("script")
    .filter((el) => attr(el, "type") === "application/ld+json")
    .forEach((s) => {
      try {
        visit(JSON.parse(text(s)));
      } catch {
        /* skip malformed data */
      }
    });
  const org =
    nodes.find((x) =>
      /Organization|Corporation|LocalBusiness/.test(x["@type"]),
    ) || {};
  const a = [org.address].flat()[0] || {};
  const country = a.addressCountry?.name || a.addressCountry;
  const address =
    typeof a === "string"
      ? a
      : [
          a.streetAddress,
          a.addressLocality,
          a.addressRegion,
          a.postalCode,
          country,
        ]
          .filter(Boolean)
          .join(", ");
  const contact = elements("a")
    .map((el) => attr(el, "href"))
    .find(
      (h) =>
        /contact|locations/i.test(h) &&
        URL.canParse(h, url) &&
        new URL(h, url).origin === new URL(url).origin,
    );
  return {
    description:
      org.description ||
      attr(
        elements("meta").find((el) => attr(el, "name") === "description"),
        "content",
      ),
    logo: org.logo?.url || org.logo,
    linkedin: [org.sameAs].flat().find((s) => /linkedin.com\/company/.test(s)),
    address: address || text(elements("address")[0]).trim(),
    city: a.addressLocality,
    region: a.addressRegion,
    country,
    contact: contact && new URL(contact, url).href,
  };
}
export function match(r, hits) {
  const matches = hits.filter(
    (h) =>
      r.city &&
      r.country &&
      norm(h.city || "") === norm(r.city) &&
      [h.country, h.country_code].some(
        (c) => c && norm(c) === norm(r.country),
      ) &&
      (!r.region ||
        [h.state, h.state_code].some((s) => s && norm(s) === norm(r.region))) &&
      h.rank?.confidence >= 0.8,
  );
  if (matches.length !== 1) return null;
  const h = matches[0];
  return {
    latitude: h.lat,
    longitude: h.lon,
    precision: h.result_type === "building" ? "address" : "city",
    matched: h.formatted,
  };
}
