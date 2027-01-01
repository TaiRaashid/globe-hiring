// One-time setup by the repo administrator. Uses gh's login, never a repo token.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const repo = "TaiRaashid/globe-hiring";
const spec = JSON.parse(
  readFileSync(new URL("../.github/main-rules.json", import.meta.url), "utf8"),
);
const endpoint = "repos/" + repo + "/rulesets";
function api(...args) {
  return JSON.parse(
    execFileSync("gh", ["api", "--hostname", "github.com", ...args], {
      encoding: "utf8",
    }),
  );
}
const target = api("repos/" + repo);
if (!target.permissions?.admin || target.default_branch !== "main")
  throw Error(
    "Log into GitHub CLI as the repository admin and check the default branch.",
  );
const existing = api(endpoint + "?per_page=100").find(
  (r) => r.name === spec.name,
);
if (!existing && process.argv.includes("--apply")) {
  const created = api(
    endpoint,
    "--method",
    "POST",
    "--input",
    ".github/main-rules.json",
  );
  console.log("Created", created.name, created.id);
}
const rules = api("repos/" + repo + "/rules/branches/main");
const checks = rules.filter((r) => r.type === "required_status_checks");
const active =
  rules.some((r) => r.type === "pull_request") &&
  spec.rules
    .find((r) => r.type === "required_status_checks")
    .parameters.required_status_checks.every((want) =>
      checks.some(
        (r) =>
          r.parameters.strict_required_status_checks_policy &&
          r.parameters.required_status_checks.some(
            (c) =>
              c.context === want.context &&
              c.integration_id === want.integration_id,
          ),
      ),
    );
if (!active)
  throw Error(
    "Required PR and verify rule not confirmed. Review GitHub Settings > Rules > Rulesets.",
  );
console.log(
  "Confirmed GitHub requires a pull request and up-to-date verify and Cloudflare Pages checks on main.",
);
