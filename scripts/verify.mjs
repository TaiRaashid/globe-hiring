import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const mode = process.argv[2];
const env = { ...process.env };
// Checks never require production credentials.
for (const name of [
  "ORBIT_DATABASE_URL",
  "DATABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "CLOUDFLARE_API_TOKEN",
])
  delete env[name];

function run(label, program, ...args) {
  console.log("\n--- " + label + " ---");
  const result = spawnSync(program, args, { stdio: "inherit", env });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) {
    console.error("FAILED — " + label);
    process.exit(result.status || 1);
  }
}
const npm = (label, ...args) =>
  run(label, process.execPath, process.env.npm_execpath, ...args);
const node = (label, file) => run(label, process.execPath, file);
const pages = env.CF_PAGES === "1";
const actions = env.GITHUB_ACTIONS === "true";
const local = env.ORBIT_CHECK === "1";

if (mode === "check") {
  env.ORBIT_CHECK = "1";
  npm("Release rehearsal", "run", "build");
} else if (mode === "before") {
  run(
    "Validate startup data",
    process.execPath,
    "scripts/collect.mjs",
    "check",
  );
  if (pages || actions || local) {
    if (actions || local) node("Check repository files", "scripts/guard.mjs");
    npm("Lint", "run", "lint");
    npm("Application and routing tests", "test");
    npm(
      "Install locked offline test tools",
      "ci",
      "--prefix",
      "importer",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
    );
    node("Importer replay and rollback", "importer/test.mjs");
    node("Migrations and account isolation", "importer/saves.test.mjs");
    const python =
      env.ORBIT_PYTHON || (process.platform === "win32" ? "python" : "python3");
    run(
      "Weekly pipeline fixtures",
      python,
      "-m",
      "unittest",
      "discover",
      "-s",
      "pipeline",
    );
    if (actions || local) {
      npm("Dependency audit", "audit", "--audit-level=high");
      npm(
        "Importer dependency audit",
        "audit",
        "--prefix",
        "importer",
        "--audit-level=high",
      );
    }
  }
} else if (mode === "after") {
  node("Generate public pages", "scripts/discovery.mjs");
  node("Check final output and deployment headers", "scripts/check-build.mjs");
  if (actions || local)
    node("Desktop and mobile browser checks", "scripts/smoke.mjs");
} else if (mode === "hooks") {
  const current = spawnSync("git", ["config", "--get", "core.hooksPath"], {
    encoding: "utf8",
  });
  if (current.status === 0 && current.stdout.trim() === ".githooks")
    process.exit(0);
  if (current.status !== 1 || existsSync(".git/hooks/pre-push"))
    throw Error(
      "Existing Git hook configuration detected. Integrate .githooks/pre-push manually.",
    );
  run(
    "Enable checks for this clone",
    "git",
    "config",
    "--local",
    "core.hooksPath",
    ".githooks",
  );
} else throw Error("Unknown verification step");
