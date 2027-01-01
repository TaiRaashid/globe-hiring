import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { card } from "./cards.mjs";
import assert from "node:assert/strict";
const html = readFileSync("dist/index.html", "utf8");
const paths = new Set(["/", "/about/", "/contact/", "/terms/", "/privacy/"]);
function publish(path, title, desc) {
  assert(!paths.has(path));
  paths.add(path);
  mkdirSync("dist" + path, { recursive: true });
  const page = card(html, path, title, desc);
  assert(
    page.includes('property="og:title"') &&
      page.includes('rel="canonical"') &&
      page.includes('src="/assets/'),
  );
  writeFileSync("dist" + path + "index.html", page);
}
for (const c of JSON.parse(readFileSync("src/companies.json", "utf8"))) {
  assert(
    /^[a-z0-9.-]+$/.test(c.id) && c.id.includes(".") && !c.id.includes(".."),
    c.id,
  );
  publish(
    "/company/" + c.id + "/",
    c.name + " in " + c.city + ", " + c.country,
    c.description +
      " Explore the company on the globe and check current openings.",
  );
}
publish(
  "/jobs/",
  "Startup jobs",
  "Find jobs by role, location and employer. Check each listing and apply directly.",
);
publish(
  "/jobs/india/",
  "Startup jobs open to applicants in India",
  "Explore startup roles marked as open to applicants in India. Check eligibility on the original listing.",
);
publish(
  "/jobs/remote/",
  "Remote startup jobs",
  "Browse remote jobs and check country restrictions directly with the employer.",
);
publish(
  "/jobs/internships/",
  "Startup internships",
  "Explore internships around the world and narrow your search by skill or location.",
);
for (const path of paths) readFileSync("dist" + path + "index.html");
writeFileSync(
  "dist/sitemap.xml",
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    [...paths]
      .map(
        (p) => "<url><loc>https://startup-orbit.pages.dev" + p + "</loc></url>",
      )
      .join("") +
    "</urlset>",
);
console.log("Checked", paths.size, "public routes");
