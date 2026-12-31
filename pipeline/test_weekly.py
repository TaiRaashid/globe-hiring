import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from weekly import audit, discover, read, save, seeds

NOW = datetime(2026, 12, 28, tzinfo=timezone.utc)
KNOWN = [{"name": "Alpha", "website": "https://alpha.io", "id": "alpha.io"}]


def job(name, text="Series A"):
    return dict(companyName=name, companySlug=name.lower(), description=text,
                expiryDate=int(NOW.timestamp())+900000,
                guid=f"https://himalayas.app/companies/{name.lower()}/jobs/example")


class Weekly(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)

    def test_cap_history_and_retry(self):
        def feed(q):
            return [job("Agency", "We recruit for a startup on behalf of a client"), job("Alpha"), job("Hiring", "A startup company is hiring its team"),
                    dict(job("Old"), expiryDate=1)] + [job(f"Beta{i}") for i in range(9)]
        batch = discover(self.path, KNOWN, NOW, feed)
        self.assertEqual(batch, discover(self.path, KNOWN, NOW, feed))
        self.assertEqual(len(batch["leads"]), 5)
        self.assertEqual(batch["leads"][0]["name"], "Beta0")
        later = discover(self.path, KNOWN, NOW+timedelta(days=7), feed)
        self.assertEqual(len(later["leads"]), 4)
        self.assertEqual(later["leads"][0]["name"], "Beta5")

    def test_block(self):
        def blocked(q):
            raise ValueError("challenge")
        batch = discover(self.path, KNOWN, NOW, blocked)
        self.assertTrue(batch["errors"])
        self.assertEqual(batch["shortfall"], 4)

    def test_manual_gate(self):
        discover(self.path, KNOWN, NOW, lambda q: [job("Beta")])
        self.assertFalse(seeds(self.path, KNOWN))
        path = next(self.path.glob("leads-*"))
        batch = read(path)
        row = batch["leads"][0]
        row.update(status="approved", website="https://beta.test")
        save(path, batch)
        with self.assertRaises(ValueError):
            seeds(self.path, KNOWN)
        row.update(careers="https://beta.test/jobs", headquartersSource="https://beta.test/contact")
        save(path, batch)
        self.assertEqual(len(seeds(self.path, KNOWN)), 1)
        row["website"] = "https://www.alpha.io"
        save(path, batch)
        self.assertFalse(seeds(self.path, KNOWN))

    def test_coverage(self):
        stamp = NOW.isoformat()
        save(self.path/"validation-report.json", dict(ok=True, checkedAt=stamp,
             counts=dict(jobs=1, coverageRows=1)))
        save(self.path/"jobs.json", [dict(lastVerifiedAt=stamp)])
        row = dict(companyId="alpha.io", result="complete", checkedAt=stamp)
        save(self.path/"coverage.json", [row])
        self.assertFalse(audit(self.path, KNOWN, NOW)["reviewRequired"])
        self.assertTrue(audit(self.path, KNOWN, NOW+timedelta(days=8))["reviewRequired"])
        save(self.path/"coverage.json", [dict(row, result="partial")])
        self.assertTrue(audit(self.path, KNOWN, NOW)["reviewRequired"])
        with self.assertRaises(ValueError):
            audit(self.path, [], NOW)

    def test_history(self):
        from unittest.mock import patch
        from weekly import main
        with patch("sys.argv", ["weekly.py", "audit", str(self.path)]):
            with patch("weekly.run", return_value=2):
                self.assertEqual(main(), 2)
            with patch("weekly.run", side_effect=ValueError("private detail")):
                with self.assertRaises(ValueError):
                    main()
        history = [read(f) for f in (self.path/"orbit-review"/"history").glob("*.json")]
        self.assertCountEqual([r["status"] for r in history], ["review", "failed"])
        self.assertTrue(all(r["durationSeconds"] >= 0 for r in history))
        self.assertNotIn("private detail", str(history))

    def test_deadline_retry(self):
        import subprocess
        from unittest.mock import patch
        from weekly import refresh
        for errors in (1, 2):
            calls = []
            def invoke(args, **kwargs):
                calls.append(args[3])
                if len(calls) == 2:
                    save(self.path/"validation-report.json", {"errorCount": errors,
                         "checks": {"jobs": {"errors": ["id: the application deadline has passed (build)"]}}})
                    raise subprocess.CalledProcessError(1, args)

            (self.path/"validation-report.json").unlink(missing_ok=True)
            with patch("weekly.subprocess.run", side_effect=invoke):
                if errors == 1:
                    refresh(self.path, {})
                    self.assertEqual(calls, ["recheck", "validate", "build", "validate"])
                else:
                    with self.assertRaises(subprocess.CalledProcessError):
                        refresh(self.path, {})
                    self.assertEqual(len(calls), 2)

    def test_private_report(self):
        from monitor import generate, freshness
        self.assertEqual(freshness([dict(lastVerifiedAt=NOW.isoformat(), expiresAt="2026-12-28")],
                                   NOW), {"recent": 1})
        save(self.path/"validation-report.json", dict(ok=True,checkedAt=NOW.isoformat(),
             counts=dict(jobs=0,coverageRows=1,changeRows=0)))
        save(self.path/"coverage.json", [dict(companyName="</script><script>alert(1)</script>",
             companyId="a",result="blocked",private="EXCLUDED")])
        for name in ("jobs", "changes"):
            save(self.path/(name+".json"), [])
        page = generate(self.path).read_text(encoding="utf-8")
        self.assertNotIn("EXCLUDED", page)
        self.assertNotIn("<script>alert", page)
        self.assertIn("blocked", page)
