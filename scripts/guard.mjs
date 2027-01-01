import { execFileSync } from "node:child_process";
import { readFileSync, lstatSync } from "node:fs";

// Common accidents only. Never print a matching value.
const paths = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  { encoding: "utf8" },
)
  .split("\0")
  .filter(Boolean);
const privatePath =
  /(^|\/)(?:\.env(?:\..+)?|\.npmrc|id_rsa|id_ed25519|jobs\.json|coverage\.json|changes\.json|orbit-review|[^/]+\.(?:dump|pem|key|pfx|sqlite3?|zip|xlsx))(?:\/|$)/i;
const secret =
  /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----|sb_secret_[\w-]{16,}|postgres(?:ql)?:\/\/[^:\s/]+:[^\s/@]+@|github_pat_\w{30,}|gh[pousr]_\w{30,}|GOCSPX-[\w-]{20,}/;
let blocked = 0;
for (const path of paths) {
  if (path.endsWith(".env.example")) continue;
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) continue;
  if (
    privatePath.test(path) ||
    info.isSymbolicLink() ||
    (info.isFile() &&
      info.size < 5_000_000 &&
      secret.test(readFileSync(path, "utf8")))
  ) {
    console.error("Review potentially private file:", JSON.stringify(path));
    blocked++;
  }
}
if (blocked)
  throw Error(
    "Remove private material from the commit before pushing. Rotate exposed secrets.",
  );
console.log(
  "Checked",
  paths.length,
  "paths for common credential and export mistakes",
);
