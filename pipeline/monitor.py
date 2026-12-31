"""Build a private, standalone status page. No network or database access."""
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def timestamp(value):
    if len(value) == 10:
        return datetime.fromisoformat(value).replace(tzinfo=timezone.utc) + timedelta(days=1)
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def freshness(jobs, now):
    counts = Counter()
    for job in jobs:
        age = now - timestamp(job["lastVerifiedAt"])
        if job.get("expiresAt") and timestamp(job["expiresAt"]) <= now:
            counts["expired"] += 1
        elif age < timedelta(0) or age > timedelta(days=14):
            counts["outside"] += 1
        elif age > timedelta(days=7):
            counts["aging"] += 1
        else:
            counts["recent"] += 1
    return dict(counts)


def fields(row, keys):
    return {k: row[k] for k in keys.split() if k in row}


def generate(folder):
    now = datetime.now(timezone.utc)
    out = folder / "orbit-review"
    out.mkdir(exist_ok=True)
    data = dict(created=now.isoformat(), runs=[], boards=[], changes=[], warnings=[])
    for path in sorted((out / "history").glob("*.json"), reverse=True)[:100]:
        try:
            row = read(path)
            data["runs"].append(fields(row, "startedAt mode status jobs durationSeconds flaggedBoards "
                                       "changeCounts leads error retained confirmedClosed fresh deadlineRetry"))
        except (OSError, ValueError, TypeError):
            data["warnings"].append("Unreadable history file " + path.name)
    try:
        report = read(folder / "validation-report.json")
        coverage = read(folder / "coverage.json")
        jobs = read(folder / "jobs.json")
        changes = read(folder / "changes.json")
        counts = report["counts"]
        if not report["ok"] or (counts["jobs"], counts["coverageRows"], counts["changeRows"]) != (
                len(jobs), len(coverage), len(changes)):
            data["warnings"].append("Validation failed or counts disagree. Review validation-report.json before publishing.")
        data.update(checked=report["checkedAt"], jobs=len(jobs), freshness=freshness(jobs, now),
                    companies=len({r["companyId"] for r in coverage}))
        names = {}
        for row in coverage:
            names[row["companyId"]] = row["companyName"]
            data["boards"].append(fields(row, "companyName companyId provider boardId result "
                                             "jobsFound jobsVerified checkedAt reason nextAction"))
        grouped = defaultdict(Counter)
        for change in changes:
            grouped[change["companyId"]][change["change"]] += 1
        data["changes"] = [dict(name=names.get(k, k), **v) for k, v in grouped.items()]
    except (OSError, ValueError, TypeError, KeyError):
        data["warnings"].append("Incomplete collector files. Check the last run before using these counts.")
    template = Path(__file__).with_name("monitor.html").read_text(encoding="utf-8")
    payload = json.dumps(data, ensure_ascii=True).replace("<", r"\u003c")
    target = out / "dashboard.html"
    tmp = target.with_suffix(".html.tmp")
    tmp.write_text(template.replace("__DATA__", payload), encoding="utf-8")
    tmp.replace(target)
    return target
