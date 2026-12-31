"""Weekly review queue and read-only handoff from the private Orbit collector."""
import argparse
from monitor import generate
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import subprocess
import sys
import time
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SEARCH = "https://himalayas.app/jobs/api/search?q={}&sort=recent"
QUERIES = ("series a", "startup", "venture backed", "series b", "seed stage")
SIGNAL = re.compile(r"\b(series [a-f]|venture.backed|seed.stage|startup)\b", re.I)
EXCLUDE = re.compile(r"\b(recruiting|staffing|advisors|consultancy|talent|plc|services)\b", re.I)


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def save(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def key(name):
    name = unicodedata.normalize("NFKC", name).casefold()
    return re.sub(r"[\W_]", "", re.sub(r"(?:\.ai|\.io|\.com|\s+(?:inc|ltd|llc|gmbh))\.?$", "", name))


def fetch(query):
    request = Request(SEARCH.format(quote(query)), headers={"User-Agent": "StartupOrbit/1.0"})
    for attempt in range(3):
        try:
            with urlopen(request, timeout=25) as response:
                if "application/json" not in response.headers.get("Content-Type", ""):
                    raise ValueError("Unexpected response, review source manually")
                rows = json.load(response)["jobs"]
                if not isinstance(rows, list):
                    raise ValueError("Unexpected jobs format")
                return rows
        except HTTPError as exc:
            if exc.code < 500 or attempt == 2:
                raise
        except (URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(2 ** attempt)


def candidate(job, now):
    name = str(job.get("companyName") or "").strip()
    slug = str(job.get("companySlug") or "")
    url = str(job.get("guid") or "")
    if not key(name) or EXCLUDE.search(name) or not re.fullmatch(r"[a-z0-9-]+", slug):
        return
    if not url.startswith(f"https://himalayas.app/companies/{slug}/jobs/"):
        return
    expiry = str(job.get("expiryDate") or "")
    if not expiry.isdigit() or int(expiry) <= now.timestamp():
        return
    text = re.sub("<[^>]*>", " ", str(job.get("description", "")))
    match = SIGNAL.search(text)
    if not match or re.search(r"study startup|startup phase|startup ambassador|company is hiring its|our client is|on behalf of a client|on behalf of our client", text, re.I):
        return
    return dict(name=name, slug=slug, signal=match.group(), source=url,
                status="needs review", website=None, careers=None, headquartersSource=None)


def discover(folder, companies, now, search=fetch):
    week = now.strftime("%G-W%V")
    path = folder / f"leads-{week}.json"
    seen = {key(c["name"]) for c in companies}
    seen.update(key(urlsplit(c["website"]).hostname.removeprefix("www.").split(".")[0])
                for c in companies)
    leads = []
    for old in folder.glob("leads-*.json"):
        previous = read(old)["leads"]
        for row in previous:
            seen.update((key(row["name"]), key(row["slug"])))
        if old == path:
            leads = previous
    errors = []
    for query in QUERIES:
        if len(leads) >= 5:
            break
        try:
            jobs = search(query)
        except (OSError, ValueError, KeyError) as exc:
            errors.append(f"{query}: {exc}")
            break
        for job in jobs:
            row = candidate(job, now)
            if not row or seen.intersection((key(row["name"]), key(row["slug"]))):
                continue
            leads.append(row)
            seen.update((key(row["name"]), key(row["slug"])))
            if len(leads) == 5:
                break
    report = dict(week=week, source="Himalayas https://himalayas.app", leads=leads,
                  shortfall=max(0, 4-len(leads)), errors=errors)
    save(path, report)
    print(path, len(leads), "leads", errors)
    return report


def audit(folder, companies, now):
    report = read(folder / "validation-report.json")
    coverage = read(folder / "coverage.json")
    jobs = read(folder / "jobs.json")
    if (report["ok"] is not True or report["counts"]["jobs"] != len(jobs)
            or report["counts"]["coverageRows"] != len(coverage) or not jobs):
        raise ValueError("Invalid or inconsistent export")
    expected = {c["id"] for c in companies}
    if expected != {c["companyId"] for c in coverage}:
        raise ValueError("Coverage and website employer IDs differ")
    flags = []
    for row in coverage:
        if row["result"] not in ("complete", "confirmed-empty"):
            flags.append([row["companyId"], row.get("boardId"), row["result"]])
    def stale(value):
        if not value:
            return True
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return not -300 <= (now - stamp).total_seconds() <= 7 * 86400

    old = sum(stale(job["lastVerifiedAt"]) for job in jobs)
    late = sum(stale(row.get("checkedAt")) for row in coverage)
    return dict(checkedAt=now.isoformat(), jobs=len(jobs), companies=len(expected),
                flaggedBoards=flags, staleJobs=old, staleBoards=late,
                reviewRequired=bool(flags or old or late or stale(report["checkedAt"])))


def seeds(folder, companies):
    seen = {urlsplit(c["website"]).hostname.removeprefix("www.") for c in companies}
    names = {key(c["name"]) for c in companies}
    result = []
    for path in sorted(folder.glob("leads-*.json")):
        for row in read(path)["leads"]:
            if row["status"] != "approved":
                continue
            for field in ("website", "careers", "headquartersSource"):
                url = urlsplit(row[field] or "")
                if url.scheme != "https" or not url.hostname or url.username or url.password:
                    raise ValueError(f"Review {row['name']} {field}")
            domain = urlsplit(row["website"]).hostname.removeprefix("www.")
            if domain not in seen and key(row["name"]) not in names:
                seen.add(domain)
                names.add(key(row["name"]))
                result.append({"name": row["name"], "website": row["website"]})
    save(folder / "seeds.json", result)
    print(len(result), "approved seeds for address review")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["dashboard", "seeds", "discover", "audit", "refresh", "weekly"])
    parser.add_argument("collector", type=Path)
    args = parser.parse_args()
    folder = args.collector.resolve(strict=True)
    out = folder / "orbit-review"
    out.mkdir(exist_ok=True)
    if args.mode == "dashboard":
        print(generate(folder))
        return 0
    companies = read(ROOT / "src/companies.json")
    if args.mode == "seeds":
        seeds(out, companies)
        return 0
    history = out / "history"
    history.mkdir(exist_ok=True)
    now = datetime.now(timezone.utc)
    record = history / now.strftime("%Y%m%dT%H%M%S%fZ.json")
    start = time.monotonic()
    metrics = dict(mode=args.mode, startedAt=now.isoformat(), status="running")
    save(record, metrics)
    try:
        code = run(args.mode, folder, out, companies, metrics)
        metrics.update(status="review" if code else "passed", exitCode=code)
        return code
    except (Exception, KeyboardInterrupt) as exc:
        metrics.update(status="failed", error=type(exc).__name__)
        raise
    finally:
        metrics.update(durationSeconds=round(time.monotonic() - start, 2))
        save(record, metrics)
        try:
            print(generate(folder))
        except Exception as exc:
            print("Dashboard generation failed:", type(exc).__name__, file=sys.stderr)


def refresh(folder, metrics):
    def collector(*args):
        subprocess.run([sys.executable, "-m", "orbit_jobs", *args], cwd=folder, check=True)

    collector("recheck", "--resume")
    report = folder / "validation-report.json"
    previous = report.stat().st_mtime_ns if report.exists() else None
    try:
        collector("validate")
    except subprocess.CalledProcessError as exc:
        if exc.returncode != 1 or not report.exists() or report.stat().st_mtime_ns == previous:
            raise
        result = read(report)
        errors = result["checks"]["jobs"]["errors"]
        if (not errors or len(errors) != result["errorCount"] or
                not all(": the application deadline has passed (" in e for e in errors)):
            raise
        metrics["deadlineRetry"] = len(errors)
        collector("build")
        collector("validate")


def run(mode, folder, out, companies, metrics):
    issue = False
    if mode in ("discover", "weekly"):
        result = discover(out, companies, datetime.now(timezone.utc))
        metrics.update(leads=len(result["leads"]), shortfall=result["shortfall"],
                       feedErrors=len(result["errors"]))
        issue = bool(result["errors"] or result["shortfall"])
    if mode != "discover":
        summary = out / "refresh.json"
        save(summary, {"state": "incomplete", "reviewRequired": True})
        if mode != "audit":
            refresh(folder, metrics)
        result = audit(folder, companies, datetime.now(timezone.utc))
        changes = read(folder / "changes.json")
        if len(changes) != read(folder / "validation-report.json")["counts"]["changeRows"]:
            raise ValueError("Change count differs from validated report")
        metrics.update(jobs=result["jobs"], companies=result["companies"],
                       staleJobs=result["staleJobs"], staleBoards=result["staleBoards"],
                       flaggedBoards=len(result["flaggedBoards"]),
                       changeCounts=dict(Counter(row["change"] for row in changes)))
        flagged = {row[0] for row in result["flaggedBoards"]}
        missing = {}
        for row in changes:
            if row["change"] == "missing":
                cid = row["companyId"]
                missing[cid] = missing.get(cid, 0) + 1
        result["missingByEmployer"] = missing
        result["missingAtFlaggedEmployers"] = sum(n for cid, n in missing.items() if cid in flagged)
        metrics["missingAtFlaggedEmployers"] = result["missingAtFlaggedEmployers"]
        result["confirmedClosed"] = sum(row["change"] == "confirmed-closed" for row in changes)
        subprocess.run(["node", "importer/import.mjs", str(folder / "jobs.json"),
                        "--changes", str(folder / "changes.json")],
                       cwd=ROOT, check=True)
        save(summary, dict(state="dry-run", **result))
        print(summary, len(result["flaggedBoards"]), "boards flagged")
        issue |= result["reviewRequired"]
    return 2 if issue else 0


if __name__ == "__main__":
    sys.exit(main())
