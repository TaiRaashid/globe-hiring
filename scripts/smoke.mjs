import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright-core";
import { preview } from "vite";

const executablePath =
  process.env.ORBIT_CHROME ||
  [
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ...[
      process.env.PROGRAMFILES,
      process.env["PROGRAMFILES(X86)"],
      process.env.LOCALAPPDATA,
    ]
      .filter(Boolean)
      .flatMap((root) => [
        root + "/Google/Chrome/Application/chrome.exe",
        root + "/Microsoft/Edge/Application/msedge.exe",
      ]),
  ].find((p) => existsSync(p));
assert(
  executablePath,
  "Install Chrome or Edge, or set ORBIT_CHROME to its executable path",
);
const server = await preview({
  preview: { port: 0, host: "127.0.0.1", open: false },
});
const baseURL = "http://127.0.0.1:" + server.httpServer.address().port;
let browser;
try {
  browser = await chromium.launch({
    executablePath,
    args: ["--disable-webgl"],
  });
  for (const width of [1280, 375]) {
    console.log("Checking width", width);
    const page = await browser.newPage({
      baseURL,
      viewport: { width, height: 810 },
      permissions: ["clipboard-write", "clipboard-read"],
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(10000);
    const job = {
      id: "example.org:board:123",
      title: "Engineering intern",
      company: "Example",
      company_id: "example.org",
      location_text: "Mumbai",
      workplace: "remote",
      employment: "internship",
      seniority: "entry",
      india: "eligible",
      verified: "2027-01-01",
      apply_url: "https://example.org/apply",
      source_url: "https://example.org/jobs",
    };
    const queries = [];
    await page.route("**/*", async (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.origin === baseURL) return route.continue();
      if (!url.pathname.startsWith("/rest/v1/rpc/")) return route.abort();
      const params = req.postDataJSON();
      queries.push(params);
      const json = url.pathname.endsWith("orbit_job_detail")
        ? {}
        : params.job_id === "missing"
          ? []
          : [job];
      await route.fulfill({ json });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    await page.goto("/");
    await button("Sign in").click();
    await button("Continue with Google").waitFor();
    await button("Keep exploring").click();
    assert(
      await page
        .locator("header")
        .evaluate((h) => h.scrollWidth <= h.clientWidth),
    );
    if (width > 740) {
      await page.getByLabel("Search startups or cities").fill("1Password");
      await page
        .getByRole("button", { name: /^1Password Toronto/ })
        .first()
        .click();
      await button("Save company").click();
      await page.getByText("Save this company", { exact: true }).waitFor();
    }
    await page.goto("/company/1password.com/");
    await page
      .getByRole("heading", { name: "1Password", exact: true })
      .waitFor();
    await page.goto("/jobs/internships/");
    await page.locator(".job-row").first().click();
    assert(queries.some((q) => q.kind === "internship"));
    await page.locator(".job-detail .share-link").click();
    await page.getByText("Copied", { exact: true }).waitFor();
    const url = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(url, baseURL + "/job/" + encodeURIComponent(job.id));
    await page.goto(url);
    await page.locator(".job-detail h2").waitFor();
    assert.equal(await page.locator(".job-detail h2").innerText(), job.title);
    await page.goto("/job/missing");
    await page.getByText(/This job is no longer available/).waitFor();
    assert.equal(await page.locator(".job-detail .visit").count(), 0);
    await page.goto("/privacy/");
    await page
      .getByRole("heading", { name: "Privacy policy", exact: true })
      .waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Browser checks passed");
} finally {
  await browser?.close();
  await server.close();
}
