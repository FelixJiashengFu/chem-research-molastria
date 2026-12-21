# -*- coding: utf-8 -*-
"""Offline tests for the crawler's parsers and the stale-source fallback. No network.
Run: python -m unittest discover -s maintenance -p "test_*.py"
"""
import io
import json
import os
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlparse
import xml.etree.ElementTree as ET

import crawler as c


RSS = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>Blog</title>
<item><title>Schr&#246;dinger &amp; DFT: &lt;i&gt;ab initio&lt;/i&gt; π-stacking</title>
  <link>https://blog.example.org/a</link><pubDate>Tue, 03 Nov 2026 10:00:00 +0000</pubDate>
  <author>noreply@blogger.com (Jan Jensen)</author>
  <description><![CDATA[<p>We compare <b>CCSD(T)</b> &hellip; with 中文 text</p>]]></description></item>
<item><title>Same post again</title><link>https://blog.example.org/a</link></item>
<item><title>No link</title></item>
<item><title>Postdoc position in electronic structure</title><link>https://blog.example.org/b</link>
  <dc:creator>Ann Smith</dc:creator><pubDate>not a date</pubDate></item>
</channel></rss>"""

ATOM = """<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><title>Let the Agents Do the Benchmarking</title><link rel="alternate" href="https://pw.example.io/p1"/>
<published>2026-10-01T08:00:00+00:00</published><author><name>Pat Walters</name></author>
<summary>Docking and QSAR benchmarks</summary></entry></feed>"""


class Text(unittest.TestCase):
    def test_plain_unescapes_entities_and_strips_tags(self):
        self.assertEqual(c.clean(c.plain("What&#39;s the &quot;best&quot; <i>functional</i>&hellip;")), "What's the \"best\" functional …")
        self.assertEqual(c.clean(c.plain("Schr&ouml;dinger&#8217;s π")), "Schrödinger’s π")
        self.assertEqual(c.clean(c.plain("two-dimensional&amp;#xD;convection and a &amp;lt; b")), "two-dimensional convection and a &lt; b")

    def test_english_topics(self):
        self.assertIn("Gaussian", c.tags_en("ONIOM NMR Gaussian 16 error"))
        self.assertIn("安装与报错", c.tags_en("ONIOM NMR Gaussian 16 error"))
        self.assertNotIn("Gaussian", c.tags_en("Gaussian process regression of potential energy surfaces"))
        self.assertEqual(c.tags_en("GROMACS NPT equilibration")[0], "分子动力学")
        self.assertEqual(c.tags_en("Lunch menu"), [])
        it = c.item("x", "qa", "Hello world thread", "https://e.org/1")
        self.assertEqual(it["tags"], ["论坛问答"])  # no topic -> the type's default tag
        zh = c.item("x", "qa", "Gaussian 计算激发态", "https://e.org/2")
        self.assertEqual(zh["tags"], c.tags_for("Gaussian 计算激发态"))  # Chinese titles keep the old rules

    def test_event_type(self):
        self.assertEqual(c.event_type("PhD position in DFT"), "job")
        self.assertEqual(c.event_type("Summer School on Molecular Simulation"), "conference")
        self.assertEqual(c.event_type("Meet our new fellow"), "announcement")


class Feeds(unittest.TestCase):
    def test_rss(self):
        items = c.parse_feed(RSS, "cch", "CCH", "tutorial")
        self.assertEqual([i["url"] for i in items], ["https://blog.example.org/a", "https://blog.example.org/a", "https://blog.example.org/b"])
        a = items[0]
        self.assertEqual(a["title"], "Schrödinger & DFT: ab initio π-stacking")
        self.assertEqual(a["date"], "2026-11-03")
        self.assertEqual(a["authors"], "Jan Jensen")
        self.assertEqual(a["excerpt"], "We compare CCSD(T) … with 中文 text")
        self.assertEqual(a["category"], "CCH")
        self.assertIn("量子化学", a["tags"])
        self.assertEqual(items[2]["date"], "")  # unreadable date is left empty
        self.assertEqual(c.parse_feed(RSS, "molssi", "MolSSI", c.event_type)[2]["type"], "job")

    def test_skip_pattern(self):
        real = c.fetch
        try:
            c.fetch = lambda url, key, delay=0, timeout=0: (RSS, "ok")
            items, st = c.crawl_feeds("mmb", [("https://e.org/feed", "MMB", "tutorial", 10, 1, r"^Postdoc")])
            self.assertEqual((st, [i["url"] for i in items]), ("ok", ["https://blog.example.org/a"]))
        finally:
            c.fetch = real

    def test_duplicates_dropped_once(self):
        out, seen = [], set()
        c._add_new(out, c.parse_feed(RSS, "cch", "CCH"), seen)
        c._add_new(out, c.parse_feed(RSS, "cch", "CCH"), seen)
        self.assertEqual(len(out), 2)

    def test_atom_and_bad_xml(self):
        a = c.parse_feed(ATOM, "cheminf", "Practical Cheminformatics")[0]
        self.assertEqual((a["url"], a["date"], a["authors"]), ("https://pw.example.io/p1", "2026-10-01", "Pat Walters"))
        self.assertIn("化学信息与建模", a["tags"])
        self.assertEqual(c.parse_feed("<rss><channel></channel></rss>", "x", "x"), [])
        with self.assertRaises(ET.ParseError):
            c.parse_feed("<html>not a feed", "x", "x")

    def test_failed_feed_is_an_error_not_a_crash(self):
        real = c.fetch
        try:
            c.fetch = lambda url, key, delay=0, timeout=0: (None, "error-503")
            self.assertEqual(c.crawl_feeds("cch", [("https://e.org/feed", "CCH", "tutorial", 10, 2)]), ([], "error"))
            c.fetch = lambda url, key, delay=0, timeout=0: ("<html>Just a page", "ok")
            self.assertEqual(c.crawl_feeds("cch", [("https://e.org/feed", "CCH", "tutorial", 10, 2)]), ([], "error"))
        finally:
            c.fetch = real


class Apis(unittest.TestCase):
    def test_discourse(self):
        data = {"users": [{"id": 7, "username": "ana"}], "topic_list": {"topics": [
            {"id": 1, "slug": "welcome", "title": "Welcome", "pinned": True},
            {"id": 2, "slug": "site", "title": "Site feedback thread", "category_id": 9},
            {"id": 3, "slug": "npt-crash", "title": "NPT run crashes &amp; dies", "category_id": 5, "created_at": "2026-11-01T00:00:00Z",
             "posts_count": 4, "views": 50, "tags": [{"name": "mdrun"}], "posters": [{"user_id": 7, "description": "Original Poster, Most Recent Poster"}]},
            {"id": 4, "slug": "topic", "title": "How to cite the program?", "category_id": 1, "posts_count": 1, "tags": None}]}}
        items = c.parse_discourse(data, "https://forum.example.org", {5: "User discussions", 9: "Site feedback", 1: "Uncategorized"}, "f", "分子动力学")
        self.assertEqual([i["url"] for i in items], ["https://forum.example.org/t/npt-crash/3", "https://forum.example.org/t/topic/4"])
        t = items[0]
        self.assertEqual((t["title"], t["authors"], t["date"], t["category"], t["metric"]),
                         ("NPT run crashes & dies", "ana", "2026-11-01", "User discussions · mdrun", "💬 3 · 👁 50"))
        self.assertIn("分子动力学", t["tags"])
        self.assertEqual(items[1]["tags"], ["分子动力学"])  # forum topic replaces the generic 论坛问答
        self.assertEqual(items[1]["category"], "")

    def test_stackexchange(self):
        data = {"items": [{"title": "Why is my &quot;SCF&quot; not converging?", "link": "https://mattermodeling.stackexchange.com/questions/1/x",
                           "creation_date": 1793836800, "score": 3, "answer_count": 1, "tags": ["dft", "vasp"],
                           "owner": {"display_name": "Jos&#233;"}, "body": "<p>I use <code>ISMEAR=0</code></p>"},
                          {"title": "no link"}]}
        items = c.parse_stackexchange(data, "mattermodeling")
        self.assertEqual(len(items), 1)
        q = items[0]
        self.assertEqual((q["title"], q["authors"], q["date"], q["metric"], q["category"]),
                         ('Why is my "SCF" not converging?', "José", "2026-11-05", "▲ 3 · 💬 1", "dft · vasp"))
        self.assertEqual(c.parse_stackexchange({}, "x"), [])

    def test_releases(self):
        data = [{"name": "", "tag_name": "v1.0rc", "prerelease": True, "html_url": "https://github.com/o/r/releases/tag/rc"},
                {"name": "Quantum ESPRESSO", "tag_name": "qe-7.5", "html_url": "https://github.com/o/r/releases/tag/qe-7.5",
                 "published_at": "2026-07-09T00:00:00Z", "body": "## Fixes\n* [bug fixes](https://x) in **pw.x**", "author": {"login": "dev"}},
                {"name": "2026_09_2 (Q3 2026) Release", "tag_name": "Release_2026_09_2", "html_url": "https://github.com/o/r/releases/tag/b",
                 "published_at": "2026-11-05T00:00:00Z", "body": ""}]
        qe = c.parse_releases(data, "Quantum ESPRESSO", "QEF/q-e")
        self.assertEqual([i["title"] for i in qe], ["Quantum ESPRESSO qe-7.5", "Quantum ESPRESSO 2026_09_2 (Q3 2026) Release"])
        self.assertEqual(qe[0]["excerpt"], "Fixes bug fixes in pw.x")
        self.assertNotIn("安装与报错", qe[0]["tags"])
        self.assertEqual(c.parse_releases({"message": "API rate limit exceeded"}, "x", "o/r"), [])


class Fallback(unittest.TestCase):
    def test_failed_source_keeps_last_snapshot(self):
        prev = {"sources": [{"id": "matsci", "fetchedAt": "2026-10-29T13:00:00+00:00"},
                            {"id": "chemrxiv", "name": "ChemRxiv", "status": "ok", "fetchedAt": "2026-10-29T13:05:00+00:00"}],
                "items": [{"source": "matsci", "url": "https://matsci.org/t/a/1", "title": "old"},
                          {"source": "chemrxiv", "url": "https://doi.org/10.26434/x", "title": "preprint"}]}
        fresh = {"arxiv": ([{"source": "arxiv", "url": "https://arxiv.org/abs/1", "title": "p"},
                            {"source": "arxiv", "url": "https://arxiv.org/abs/1", "title": "p again"}], "ok"),
                 "matsci": ([], "error-503")}
        sources, items = c.assemble(fresh, prev, "2026-11-05T13:00:00+00:00")
        by = {s["id"]: s for s in sources}
        self.assertEqual((by["matsci"]["status"], by["matsci"]["usedCache"], by["matsci"]["fetchedAt"], by["matsci"]["itemCount"]),
                         ("cache", True, "2026-10-29T13:00:00+00:00", 1))
        self.assertEqual(by["arxiv"]["itemCount"], 1)  # duplicate URL dropped
        ids = [s["id"] for s in sources]
        self.assertEqual(ids[ids.index("arxiv") + 1], "chemrxiv")
        self.assertEqual((by["chemrxiv"]["status"], by["chemrxiv"]["fetchedAt"]), ("cache", "2026-10-29T13:05:00+00:00"))
        self.assertEqual(by["psi4forum"]["itemCount"], 0)  # never fetched and no cache: check-catalogue refuses it
        self.assertEqual(sorted(i["url"] for i in items), ["https://arxiv.org/abs/1", "https://doi.org/10.26434/x", "https://matsci.org/t/a/1"])


class ChemRxiv(unittest.TestCase):
    def test_newest_version_wins_even_if_the_first_version_was_indexed_later(self):
        work = {"DOI": "10.26434/chemrxiv.1/v2", "title": ["DFT &amp; molecular dynamics"],
                "abstract": "<jats:p>Abstract Energy &amp; forces</jats:p>",
                "author": [{"given": "Ada", "family": "Zhou"}], "posted": {"date-parts": [[2026, 12, 6]]},
                "created": {"date-time": "2026-12-06T08:05:00Z"}}
        old = {**work, "DOI": "10.26434/chemrxiv.1/v1", "created": {"date-time": "2026-12-08T08:05:00Z"}}
        irrelevant = {**work, "DOI": "10.26434/chemrxiv.2/v1", "title": ["Chemical imagery"], "abstract": "A survey"}
        records = c.parse_chemrxiv([old, irrelevant, work], 50)
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual((record['url'], record['title'], record['excerpt'], record['authors'], record['date']), (
            'https://doi.org/10.26434/chemrxiv.1/v2', 'DFT & molecular dynamics', 'Energy & forces', 'Ada Zhou', '2026-12-06'))

    def test_empty_or_failed_fetch_does_not_replace_records(self):
        with patch.object(c, 'fetch', return_value=('not JSON', 'error-503')):
            self.assertEqual(c.crawl_chemrxiv(), ([], 'error-503'))
        with patch.object(c, 'fetch', return_value=(json.dumps({'message': {'items': []}}), 'ok')):
            self.assertEqual(c.crawl_chemrxiv(), ([], 'empty'))

    def test_uses_actual_posting_date_to_rank_newly_indexed_papers(self):
        work = {"DOI": "10.26434/chemrxiv.1/v1", "title": ["DFT and molecular dynamics"],
                "posted": {"date-parts": [[2026, 12, 6]]}, "created": {"date-time": "2026-12-08T08:05:00Z"}}
        backfill = {**work, "DOI": "10.26434/chemrxiv.2/v1", "posted": {"date-parts": [[2026, 8, 6]]}}
        self.assertEqual(c.parse_chemrxiv([backfill, work], 1)[0]['metric'], 'DOI:10.26434/chemrxiv.1/v1')


class _FakeResponse:
    def __init__(self, text, status_code=200, headers=None):
        self.text = text
        self.status_code = status_code
        self.headers = headers or {"content-type": "text/html; charset=utf-8"}


class ConcurrencyAndRateLimiting(unittest.TestCase):
    def setUp(self):
        with c._host_limiters_guard:
            c._host_limiters.clear()

    def tearDown(self):
        with c._host_limiters_guard:
            c._host_limiters.clear()

    def test_thread_local_sessions_have_expected_headers(self):
        barrier = threading.Barrier(4)
        results = []
        guard = threading.Lock()

        def worker():
            barrier.wait()
            s1 = c._get_session()
            s2 = c._get_session()
            with guard:
                results.append((threading.get_ident(), s1, s2))

        with ThreadPoolExecutor(max_workers=4) as pool:
            futs = [pool.submit(worker) for _ in range(4)]
            for f in futs:
                f.result()

        self.assertEqual(len(results), 4)
        session_ids = set()
        for _, s1, s2 in results:
            self.assertIs(s1, s2)
            self.assertEqual(s1.headers.get("User-Agent"), c.UA)
            self.assertEqual(s1.headers.get("Accept-Language"), "zh-CN,zh;q=0.9,en;q=0.7")
            session_ids.add(id(s1))
        self.assertEqual(len(session_ids), 4)

    def test_atomic_cache_write_no_corruption_or_temp_files(self):
        payloads = [f"<html><title>Page {i}</title><body>" + ("x" * 20000) + f"END-{i}</body></html>" for i in range(8)]
        idx_lock = threading.Lock()
        counter = [0]

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True):
                with idx_lock:
                    i = counter[0]
                    counter[0] += 1
                return _FakeResponse(payloads[i % len(payloads)])

        with tempfile.TemporaryDirectory() as tmpdir:
            cache_dir = Path(tmpdir)
            with patch.object(c, "CACHE", cache_dir), patch.object(c, "_get_session", return_value=FakeSession()):
                with ThreadPoolExecutor(max_workers=8) as pool:
                    futs = [pool.submit(c.fetch, f"https://host{i}.example.org/same", "atomic_test", 0.0) for i in range(8)]
                    for f in futs:
                        html, st = f.result()
                        self.assertEqual(st, "ok")
                        self.assertIn(html, payloads)

            files = list(cache_dir.iterdir())
            self.assertEqual(len(files), 8)
            self.assertFalse(any(p.name.endswith(".tmp") for p in files))
            for p in files:
                self.assertIn(p.read_text(encoding="utf-8"), payloads)

            # Also verify concurrent writes to the exact same cache path never corrupt or leave temp files.
            same_path = cache_dir / "shared.html"
            barrier = threading.Barrier(8)

            def write_same(i):
                barrier.wait()
                c._write_cache_atomic(same_path, payloads[i])

            with ThreadPoolExecutor(max_workers=8) as pool:
                for f in [pool.submit(write_same, i) for i in range(8)]:
                    f.result()

            self.assertIn(same_path.read_text(encoding="utf-8"), payloads)
            self.assertFalse(any(p.name.endswith(".tmp") for p in cache_dir.iterdir()))

    def test_same_host_api_overlaps_io_within_bounds_and_respects_dispatch_delay(self):
        delay = 0.04
        req_duration = 0.11
        metrics_lock = threading.Lock()
        in_flight = {}
        max_in_flight = {}
        starts = {}

        crossref_work = {
            "DOI": "10.1021/test.1",
            "title": ["DFT benchmark of molecular dynamics"],
            "abstract": "DFT molecular dynamics simulation study",
            "author": [{"given": "Ada", "family": "Zhou"}],
            "published-online": {"date-parts": [[2026, 12, 1]]},
            "container-title": ["J. Chem. Theory Comput."],
        }
        chemrxiv_work = {
            "DOI": "10.26434/chemrxiv.99/v1",
            "title": ["DFT and molecular dynamics benchmark"],
            "abstract": "Electronic structure and force fields simulation",
            "author": [{"given": "Ada", "family": "Zhou"}],
            "posted": {"date-parts": [[2026, 12, 2]]},
            "created": {"date-time": "2026-12-02T08:00:00Z"},
        }

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True, headers=None):
                parsed = urlparse(url)
                host = parsed.netloc.lower()
                start = time.monotonic()
                with metrics_lock:
                    cur = in_flight.get(host, 0) + 1
                    in_flight[host] = cur
                    max_in_flight[host] = max(max_in_flight.get(host, 0), cur)
                    starts.setdefault(host, []).append(start)
                time.sleep(req_duration)
                with metrics_lock:
                    in_flight[host] -= 1
                items = [crossref_work] if parsed.path.startswith("/journals/") else [chemrxiv_work]
                return _FakeResponse(json.dumps({"message": {"items": items}}), headers={"content-type": "application/json"})

        real_fetch = c.fetch

        def fast_delay_fetch(url, source_key, delay=delay, timeout=22):
            return real_fetch(url, source_key, delay=0.04, timeout=timeout)

        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(c, "CACHE", Path(tmpdir)), \
                 patch.object(c, "_get_session", return_value=FakeSession()), \
                 patch.object(c, "CROSSREF_JOURNALS", c.CROSSREF_JOURNALS[:5]), \
                 patch.object(c, "fetch", side_effect=fast_delay_fetch):
                with ThreadPoolExecutor(max_workers=2) as pool:
                    f_cr = pool.submit(c.crawl_crossref)
                    f_cx = pool.submit(c.crawl_chemrxiv)
                    cr_items, cr_st = f_cr.result()
                    cx_items, cx_st = f_cx.result()

        self.assertEqual(cr_st, "ok")
        self.assertEqual(cx_st, "ok")
        self.assertTrue(cr_items)
        self.assertTrue(cx_items)
        host_starts = sorted(starts["api.crossref.org"])
        self.assertEqual(len(host_starts), 6)
        self.assertGreaterEqual(max_in_flight["api.crossref.org"], 2)
        self.assertLessEqual(max_in_flight["api.crossref.org"], c.HOST_CONCURRENCY["api.crossref.org"])
        for prev_start, next_start in zip(host_starts, host_starts[1:]):
            self.assertGreaterEqual(next_start - prev_start, delay - 0.01)

    def test_host_lock_is_not_held_across_http_io(self):
        lock_states = []
        entered = threading.Event()
        release = threading.Event()

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True, headers=None):
                host = urlparse(url).netloc.lower()
                limiter = c._get_host_limiter(host)
                acquired = limiter.lock.acquire(blocking=False)
                if acquired:
                    limiter.lock.release()
                lock_states.append((host, limiter.lock.locked(), acquired))
                if host == "api.crossref.org":
                    entered.set()
                    release.wait(timeout=2.0)
                return _FakeResponse("<html><title>ok</title></html>")

        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(c, "CACHE", Path(tmpdir)), patch.object(c, "_get_session", return_value=FakeSession()):
                with ThreadPoolExecutor(max_workers=2) as pool:
                    f_api = pool.submit(c.fetch, "https://api.crossref.org/works", "cr_lock_test", 0.02)
                    self.assertTrue(entered.wait(timeout=2.0))
                    # While f_api is blocked in HTTP I/O, limiter.lock must be free for another thread.
                    api_limiter = c._get_host_limiter("api.crossref.org")
                    self.assertFalse(api_limiter.lock.locked())
                    got_lock = api_limiter.lock.acquire(blocking=False)
                    self.assertTrue(got_lock)
                    api_limiter.lock.release()
                    release.set()
                    f_html = pool.submit(c.fetch, "http://sobereva.com/", "sob_lock_test", 0.02)
                    _, st_api = f_api.result()
                    _, st_html = f_html.result()

        self.assertEqual(st_api, "ok")
        self.assertEqual(st_html, "ok")
        self.assertEqual(len(lock_states), 2)
        for _, was_locked, acquired in lock_states:
            self.assertFalse(was_locked)
            self.assertTrue(acquired)

    def test_scraped_html_hosts_stay_single_flight_and_paced(self):
        delay = 0.05
        req_duration = 0.04
        metrics_lock = threading.Lock()
        in_flight = [0]
        max_in_flight = [0]
        intervals = []

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True):
                start = time.monotonic()
                with metrics_lock:
                    in_flight[0] += 1
                    max_in_flight[0] = max(max_in_flight[0], in_flight[0])
                time.sleep(req_duration)
                end = time.monotonic()
                with metrics_lock:
                    in_flight[0] -= 1
                    intervals.append((start, end))
                return _FakeResponse("<html><title>Sobereva</title></html>")

        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(c, "CACHE", Path(tmpdir)), patch.object(c, "_get_session", return_value=FakeSession()):
                with ThreadPoolExecutor(max_workers=3) as pool:
                    futs = [pool.submit(c.fetch, f"http://sobereva.com/{i}", f"sob_{i}", delay) for i in range(3)]
                    for f in futs:
                        _, st = f.result()
                        self.assertEqual(st, "ok")

        self.assertEqual(max_in_flight[0], 1)
        intervals.sort()
        for (prev_start, prev_end), (next_start, _) in zip(intervals, intervals[1:]):
            self.assertGreaterEqual(next_start, prev_end - 0.005)
            self.assertGreaterEqual(next_start - prev_start, delay - 0.01)

    def test_api_headers_and_github_token_scoping(self):
        seen_calls = []

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True, headers=None):
                host = (urlparse(url).hostname or "").lower()
                seen_calls.append((host, dict(headers) if headers else None))
                return _FakeResponse("{}", headers={"content-type": "application/json"})

        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(c, "CACHE", Path(tmpdir)), \
                 patch.object(c, "_get_session", return_value=FakeSession()), \
                 patch.dict(os.environ, {"GITHUB_TOKEN": "ghs_test_secret", "CROSSREF_MAILTO": "ops@molastria.com"}, clear=False):
                c.fetch("https://api.github.com/repos/pyscf/pyscf/releases?per_page=1", "gh_hdr", delay=0.0)
                c.fetch("https://api.crossref.org/journals/1549-9618/works", "cr_hdr", delay=0.0)
                c.fetch("http://sobereva.com/", "sob_hdr", delay=0.0)

        by_host = dict(seen_calls)
        self.assertEqual(by_host["api.github.com"]["Authorization"], "Bearer ghs_test_secret")
        self.assertEqual(by_host["api.github.com"]["Accept"], "application/vnd.github+json")
        self.assertIn("mailto:ops@molastria.com", by_host["api.crossref.org"]["User-Agent"])
        self.assertNotIn("Authorization", by_host["api.crossref.org"])
        self.assertIsNone(by_host["sobereva.com"])

    def test_github_unauthenticated_uses_conservative_delay_and_omits_auth_header(self):
        seen_delays = []

        def fake_fetch(url, source_key, delay=1.15, timeout=22):
            seen_delays.append((source_key, delay))
            return ('{"items": []}' if source_key.startswith("github_") else "[]"), "ok"

        env_without_token = {k: v for k, v in os.environ.items() if k != "GITHUB_TOKEN"}
        with patch.dict(os.environ, env_without_token, clear=True):
            self.assertNotIn("Authorization", c._request_headers("api.github.com"))
            with patch.object(c, "fetch", side_effect=fake_fetch), \
                 patch.object(c, "RELEASE_REPOS", c.RELEASE_REPOS[:2]):
                c.crawl_github()
                c.crawl_releases()

        search_delays = [d for k, d in seen_delays if k.startswith("github_")]
        release_delays = [d for k, d in seen_delays if k == "ghrel"]
        self.assertTrue(all(d == c.GITHUB_UNAUTH_SEARCH_DELAY for d in search_delays))
        self.assertTrue(all(d == c.GITHUB_UNAUTH_RELEASE_DELAY for d in release_delays))

        seen_delays.clear()
        with patch.dict(os.environ, {"GITHUB_TOKEN": "ghs_ci_token"}, clear=False):
            with patch.object(c, "fetch", side_effect=fake_fetch), \
                 patch.object(c, "RELEASE_REPOS", c.RELEASE_REPOS[:2]):
                c.crawl_github()
                c.crawl_releases()

        search_delays = [d for k, d in seen_delays if k.startswith("github_")]
        release_delays = [d for k, d in seen_delays if k == "ghrel"]
        self.assertTrue(all(d == c.GITHUB_SEARCH_DELAY for d in search_delays))
        self.assertTrue(all(d == c.GITHUB_RELEASE_DELAY for d in release_delays))

    def test_rate_limit_429_and_secondary_403_preserve_cache_and_backoff(self):
        responses = [
            _FakeResponse('{"message":"Too Many Requests"}', status_code=429, headers={"content-type": "application/json", "Retry-After": "12"}),
            _FakeResponse('{"message":"You have exceeded a secondary rate limit"}', status_code=403, headers={"content-type": "application/json", "X-RateLimit-Remaining": "0"}),
        ]

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True, headers=None):
                return responses.pop(0)

        with tempfile.TemporaryDirectory() as tmpdir:
            cache_dir = Path(tmpdir)
            url = "https://api.github.com/repos/pyscf/pyscf/releases?per_page=6"
            cache_name = "ghrel_" + c.hashlib.md5(url.encode()).hexdigest()[:10] + ".html"
            cached_payload = '[{"name":"cached-v1","tag_name":"v1"}]'
            (cache_dir / cache_name).write_text(cached_payload, encoding="utf-8")

            with patch.object(c, "CACHE", cache_dir), patch.object(c, "_get_session", return_value=FakeSession()):
                before = time.monotonic()
                body1, st1 = c.fetch(url, "ghrel", delay=0.01)
                after_429 = c._get_host_limiter("api.github.com").next_slot
                self.assertEqual(st1, "error-429")
                self.assertEqual(body1, cached_payload)
                self.assertGreaterEqual(after_429 - before, 11.0)
                self.assertEqual((cache_dir / cache_name).read_text(encoding="utf-8"), cached_payload)

                with c._host_limiters_guard:
                    c._host_limiters.clear()
                before2 = time.monotonic()
                body2, st2 = c.fetch(url, "ghrel", delay=0.01)
                after_403 = c._get_host_limiter("api.github.com").next_slot
                self.assertEqual(st2, "error-403")
                self.assertEqual(body2, cached_payload)
                self.assertGreaterEqual(after_403 - before2, 1.5)
                self.assertEqual((cache_dir / cache_name).read_text(encoding="utf-8"), cached_payload)

    def test_distinct_hosts_run_in_parallel_and_slow_host_does_not_block_others(self):
        slow_delay = 0.35
        fast_delay = 0.02
        metrics_lock = threading.Lock()
        active = [0]
        peak_active = [0]
        finish_times = {}
        t0 = time.monotonic()

        class FakeSession:
            def get(self, url, timeout=22, allow_redirects=True):
                host = urlparse(url).netloc.lower()
                with metrics_lock:
                    active[0] += 1
                    peak_active[0] = max(peak_active[0], active[0])
                time.sleep(slow_delay if host == "slow.example.org" else fast_delay)
                with metrics_lock:
                    active[0] -= 1
                    finish_times[host] = time.monotonic() - t0
                return _FakeResponse(f"<html><title>{host}</title></html>")

        urls = [
            "https://slow.example.org/",
            "https://fast0.example.org/",
            "https://fast1.example.org/",
            "https://fast2.example.org/",
            "https://fast3.example.org/",
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.object(c, "CACHE", Path(tmpdir)), patch.object(c, "_get_session", return_value=FakeSession()):
                with ThreadPoolExecutor(max_workers=5) as pool:
                    futs = [pool.submit(c.fetch, u, "par", 0.05) for u in urls]
                    for f in futs:
                        _, st = f.result()
                        self.assertEqual(st, "ok")

        self.assertGreaterEqual(peak_active[0], 2)
        for i in range(4):
            self.assertLess(finish_times[f"fast{i}.example.org"], slow_delay * 0.6)
        self.assertGreaterEqual(finish_times["slow.example.org"], slow_delay * 0.9)


class DeterministicOrderingAndParity(unittest.TestCase):
    def test_crawl_resdir_preserves_order_and_failed_list_under_out_of_order_completion(self):
        fake_officials = [
            ("Alpha", "https://alpha.example.org/", "量子化学软件", "software"),
            ("Beta", "https://beta.example.org/", "量子化学软件", "software"),
            ("Gamma", "https://gamma.example.org/", "分子动力学", "software"),
            ("Delta", "https://delta.example.org/", "分子动力学", "software"),
            ("Epsilon", "https://epsilon.example.org/", "数据库与平台", "database"),
            ("Zeta", "https://zeta.example.org/", "数据库与平台", "database"),
        ]
        sleeps = {
            "https://alpha.example.org/": 0.08,
            "https://beta.example.org/": 0.06,
            "https://gamma.example.org/": 0.04,
            "https://delta.example.org/": 0.02,
            "https://epsilon.example.org/": 0.01,
            "https://zeta.example.org/": 0.0,
        }
        prev = [{"source": "resdir", "type": "software", "title": "Beta", "url": "https://beta.example.org/", "excerpt": "cached beta", "date": "", "category": "量子化学软件", "tags": ["量子化学软件"]}]

        def fake_fetch(url, key, delay=1.15, timeout=22):
            time.sleep(sleeps[url])
            if "beta" in url or "epsilon" in url:
                return None, "error-503"
            return f"<html><head><title>{key} home</title><meta name='description' content='desc for {key}'></head></html>", "ok"

        err_buf = io.StringIO()
        with patch.object(c, "OFFICIALS", fake_officials), patch.object(c, "fetch", side_effect=fake_fetch), redirect_stderr(err_buf):
            items, status = c.crawl_resdir(prev)

        self.assertEqual(status, "partial")  # 4/6 < 0.7
        self.assertEqual([it["url"] for it in items], [
            "https://alpha.example.org/",
            "https://beta.example.org/",
            "https://gamma.example.org/",
            "https://delta.example.org/",
            "https://zeta.example.org/",
        ])
        self.assertEqual(items[1]["excerpt"], "cached beta")
        self.assertIn("['Beta', 'Epsilon']", err_buf.getvalue())

    def test_crawl_feeds_preserves_order_and_deduplicates_across_feeds(self):
        def make_rss(entries):
            body = "".join(f"<item><title>{t}</title><link>{u}</link><pubDate>Tue, 03 Nov 2026 10:00:00 +0000</pubDate></item>" for t, u in entries)
            return f"<?xml version='1.0' encoding='UTF-8'?><rss version='2.0'><channel>{body}</channel></rss>"

        responses = {
            "https://f0.example.org/rss": (0.06, make_rss([("Post Zero", "https://shared.example.org/dup"), ("Post Zero B", "https://f0.example.org/2")]), "ok"),
            "https://f1.example.org/rss": (0.04, None, "error-503"),
            "https://f2.example.org/rss": (0.02, make_rss([("Duplicate Post", "https://shared.example.org/dup"), ("Post Two", "https://f2.example.org/1")]), "ok"),
            "https://f3.example.org/rss": (0.0, make_rss([("Post Three", "https://f3.example.org/1")]), "ok"),
        }

        def fake_fetch(url, key, delay=1.15, timeout=22):
            slp, body, st = responses[url]
            time.sleep(slp)
            return body, st

        feeds = [
            ("https://f0.example.org/rss", "Feed 0", "tutorial", 10, 1),
            ("https://f1.example.org/rss", "Feed 1", "tutorial", 10, 1),
            ("https://f2.example.org/rss", "Feed 2", "tutorial", 10, 1),
            ("https://f3.example.org/rss", "Feed 3", "tutorial", 10, 1),
        ]
        with patch.object(c, "fetch", side_effect=fake_fetch):
            items, status = c.crawl_feeds("cheminf", feeds)

        self.assertEqual(status, "partial")
        self.assertEqual([it["url"] for it in items], [
            "https://shared.example.org/dup",
            "https://f0.example.org/2",
            "https://f2.example.org/1",
            "https://f3.example.org/1",
        ])
        self.assertEqual(items[0]["title"], "Post Zero")

    def test_crawl_all_matches_serial_baseline_and_chains_keinsci(self):
        xmol_hits = [0]
        xmol_lock = threading.Lock()

        sob_home = """<html><body><article class="post"><h2 class="post-title"><a href="http://sobereva.com/701">Multiwfn DFT tutorial</a></h2>
            <time datetime="2026-12-01"></time><ul class="post-meta"><li>Views: 120</li></ul><div class="post-content">Wavefunction analysis guide</div></article></body></html>"""
        sob_list = """<html><body><div class="post-content">Multiwfn DFT tutorial
http://sobereva.com/701
http://bbs.keinsci.com/thread-12345-1-1.html
</div></body></html>"""
        xmol_html = """<html><body>100,000+篇文章 500本期刊
            <a href="/paper/search">Literature Search</a>
            <a href="/paper/1">Organic</a></body></html>"""
        ccl_html = """<html><body><a href="https://server.ccl.net/chemistry/resources/software/orca.html">ORCA software notes</a></body></html>"""
        arxiv_xml = """<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
            <entry><id>http://arxiv.org/abs/2612.00001</id><title>DFT study of water</title><summary>Electronic structure calculation</summary>
            <published>2026-12-05T00:00:00Z</published><author><name>Ada Zhou</name></author><arxiv:primary_category term="physics.chem-ph"/></entry></feed>"""
        crossref_json = json.dumps({"message": {"items": [{
            "DOI": "10.1021/test.2026", "title": ["DFT simulation of catalysis"], "abstract": "DFT catalysis",
            "author": [{"given": "Ada", "family": "Zhou"}], "published-online": {"date-parts": [[2026, 12, 4]]},
            "container-title": ["J. Chem. Theory Comput."]}]}})
        chemrxiv_json = json.dumps({"message": {"items": [{
            "DOI": "10.26434/chemrxiv.555/v1", "title": ["DFT and molecular dynamics"], "abstract": "force fields and electronic structure",
            "author": [{"given": "Ada", "family": "Zhou"}], "posted": {"date-parts": [[2026, 12, 3]]},
            "created": {"date-time": "2026-12-03T00:00:00Z"}}]}})
        github_json = json.dumps({"items": [{
            "full_name": "org/qchem-tool", "html_url": "https://github.com/org/qchem-tool", "description": "Quantum chemistry tool",
            "updated_at": "2026-12-01T00:00:00Z", "language": "Python", "stargazers_count": 42, "owner": {"login": "org"}}]})
        ghrel_json = json.dumps([{
            "name": "v2.0", "tag_name": "v2.0", "html_url": "https://github.com/grimme-lab/xtb/releases/tag/v2.0",
            "published_at": "2026-12-01T00:00:00Z", "body": "New DFT method", "author": {"login": "dev"}}])
        se_json = json.dumps({"items": [{
            "title": "SCF convergence in VASP", "link": "https://mattermodeling.stackexchange.com/questions/99/scf",
            "creation_date": 1793836800, "score": 5, "answer_count": 2, "tags": ["dft"], "owner": {"display_name": "Lin"}, "body": "Help"}]})
        discourse_cats = json.dumps({"category_list": {"categories": [{"id": 1, "name": "General"}]}})
        discourse_latest = json.dumps({"users": [{"id": 1, "username": "u1"}], "topic_list": {"topics": [{
            "id": 10, "slug": "dft-help", "title": "DFT help", "category_id": 1, "created_at": "2026-12-02T00:00:00Z",
            "posts_count": 2, "views": 10, "tags": [], "posters": [{"user_id": 1, "description": "Original Poster"}]}]}})

        def fake_fetch(url, source_key, delay=1.15, timeout=22):
            host = (urlparse(url).hostname or "").lower()
            if url == "http://sobereva.com/":
                return sob_home, "ok"
            if url == "http://sobereva.com/list.html":
                return sob_list, "ok"
            if url.startswith("http://sobereva.com/category/"):
                return sob_home, "ok"
            if url == "https://www.x-mol.com/":
                with xmol_lock:
                    xmol_hits[0] += 1
                return xmol_html, "ok"
            if url == "http://bbs.keinsci.com/forum.php":
                return None, "blocked"
            if host == "server.ccl.net":
                return ccl_html, "ok"
            if host == "export.arxiv.org":
                return arxiv_xml, "ok"
            if "api.crossref.org/journals/" in url:
                return crossref_json, "ok"
            if "api.crossref.org/works?" in url:
                return chemrxiv_json, "ok"
            if "api.github.com/search/" in url:
                return github_json, "ok"
            if "api.github.com/repos/" in url:
                return ghrel_json, "ok"
            if host == "api.stackexchange.com":
                return se_json, "ok"
            if host == "matsci.org":
                return None, "error-503"
            if url.endswith("categories.json?include_subcategories=true"):
                return discourse_cats, "ok"
            if "latest.json?page=" in url:
                return discourse_latest, "ok"
            if source_key in ("cch", "mmb", "rzepa", "cheminf", "molssi", "psik"):
                return RSS, "ok"
            if source_key.startswith("res_"):
                if host == "gaussian.com":
                    return None, "error-503"
                return f"<html><head><title>{source_key} title</title><meta name='description' content='desc {source_key}'></head></html>", "ok"
            return None, "error"

        prev_snapshot = {
            "sources": [{"id": "matsci", "fetchedAt": "2026-11-01T00:00:00+00:00"}],
            "items": [
                {"source": "matsci", "url": "https://matsci.org/t/cached/1", "title": "Cached matsci"},
                {"source": "resdir", "type": "software", "title": "Gaussian", "url": "https://gaussian.com/",
                 "excerpt": "Cached Gaussian", "date": "", "category": "量子化学软件", "tags": ["量子化学软件"]},
            ],
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            pub_dir = Path(tmpdir)
            (pub_dir / "data.json").write_text(json.dumps(prev_snapshot), encoding="utf-8")

            with patch.object(c, "PUBLIC", pub_dir), \
                 patch.object(c, "fetch", side_effect=fake_fetch), \
                 patch.object(c, "OFFICIALS", c.OFFICIALS[:5]), \
                 patch.object(c, "CROSSREF_JOURNALS", c.CROSSREF_JOURNALS[:2]), \
                 patch.object(c, "RELEASE_REPOS", c.RELEASE_REPOS[:2]), \
                 patch("crawler.time.sleep", return_value=None):
                concurrent_out = c.crawl_all(max_keinsci=50)

                # Run the exact serial baseline with the same mocked responses and timestamp.
                prev_resdir = [it for it in prev_snapshot["items"] if it["source"] == "resdir"]
                sob_items, pairs, sob_status = c.crawl_sobereva()
                xmol_items, xmol_status, xmol_stats = c.crawl_xmol()
                serial_fresh = {
                    "sobereva": (sob_items, sob_status),
                    "xmol": (xmol_items, xmol_status),
                    "keinsci": c.crawl_keinsci(pairs, 50),
                }
                for sid, fn in [("ccl", c.crawl_ccl), ("arxiv", c.crawl_arxiv), ("chemrxiv", c.crawl_chemrxiv),
                                ("crossref", c.crawl_crossref), ("github", c.crawl_github),
                                ("resdir", lambda: c.crawl_resdir(prev_resdir)), *c.INTL_CRAWLERS.items()]:
                    serial_fresh[sid] = fn()
                serial_sources, serial_items = c.assemble(serial_fresh, prev_snapshot, concurrent_out["generatedAt"])

        self.assertEqual(xmol_hits[0], 2)  # once in concurrent_out, once in serial baseline
        self.assertEqual(concurrent_out["xmolHomepageStats"], xmol_stats)
        self.assertEqual(concurrent_out["sources"], serial_sources)
        self.assertEqual(concurrent_out["items"], serial_items)
        by_source = {s["id"]: s for s in concurrent_out["sources"]}
        self.assertEqual(by_source["keinsci"]["status"], "mirror")
        self.assertEqual(by_source["keinsci"]["itemCount"], 1)
        self.assertEqual(by_source["matsci"]["status"], "cache")
        self.assertTrue(by_source["matsci"]["usedCache"])

    def test_parallel_crossref_github_and_releases_preserve_deterministic_order_and_status(self):
        fake_journals = [
            ("1111-1111", "J1", False),
            ("2222-2222", "J2", False),
            ("3333-3333", "J3", False),
            ("4444-4444", "J4", False),
        ]
        cr_payloads = {
            "crossref_1111-1111": (0.06, json.dumps({"message": {"items": [
                {"DOI": "10.1/shared", "title": ["First Journal Shared Paper"], "published-online": {"date-parts": [[2026, 12, 1]]}},
                {"DOI": "10.1/j1", "title": ["Journal One Paper"], "published-online": {"date-parts": [[2026, 12, 2]]}},
            ]}}), "ok"),
            "crossref_2222-2222": (0.04, None, "error-503"),
            "crossref_3333-3333": (0.02, json.dumps({"message": {"items": [
                {"DOI": "10.1/shared", "title": ["Duplicate From J3"], "published-online": {"date-parts": [[2026, 12, 1]]}},
                {"DOI": "10.1/j3", "title": ["Journal Three Paper"], "published-online": {"date-parts": [[2026, 12, 2]]}},
            ]}}), "ok"),
            "crossref_4444-4444": (0.0, json.dumps({"message": {"items": [
                {"DOI": "10.1/j4", "title": ["Journal Four Paper"], "published-online": {"date-parts": [[2026, 12, 3]]}},
            ]}}), "ok"),
        }

        def fake_cr_fetch(url, source_key, delay=0.25, timeout=22):
            slp, body, st = cr_payloads[source_key]
            time.sleep(slp)
            return body, st

        with patch.object(c, "CROSSREF_JOURNALS", fake_journals), patch.object(c, "fetch", side_effect=fake_cr_fetch):
            cr_items, cr_status = c.crawl_crossref()

        self.assertEqual(cr_status, "partial")
        self.assertEqual([it["title"] for it in cr_items], [
            "Journal Four Paper",
            "Journal One Paper",
            "Journal Three Paper",
            "First Journal Shared Paper",
        ])

        gh_payloads = {
            "github_computational-chemistry": (0.06, json.dumps({"items": [
                {"full_name": "org/shared", "html_url": "https://github.com/org/shared", "description": "from first topic", "stargazers_count": 100, "owner": {"login": "org"}},
                {"full_name": "org/a", "html_url": "https://github.com/org/a", "description": "repo a", "stargazers_count": 50, "owner": {"login": "org"}},
            ]}), "ok"),
            "github_quantum-chemistry": (0.03, json.dumps({"items": [
                {"full_name": "org/shared", "html_url": "https://github.com/org/shared", "description": "from second topic", "stargazers_count": 100, "owner": {"login": "org"}},
                {"full_name": "org/b", "html_url": "https://github.com/org/b", "description": "repo b", "stargazers_count": 50, "owner": {"login": "org"}},
            ]}), "ok"),
            "github_molecular-dynamics": (0.0, None, "error-429"),
        }

        def fake_gh_fetch(url, source_key, delay=1.0, timeout=22):
            slp, body, st = gh_payloads[source_key]
            time.sleep(slp)
            return body, st

        with patch.object(c, "fetch", side_effect=fake_gh_fetch):
            gh_items, gh_status = c.crawl_github()

        self.assertEqual(gh_status, "error-429")
        self.assertEqual([(it["title"], it["excerpt"]) for it in gh_items], [
            ("org/shared", "from first topic"),
            ("org/a", "repo a"),
            ("org/b", "repo b"),
        ])

        fake_repos = [("Alpha", "o/alpha"), ("Beta", "o/beta"), ("Gamma", "o/gamma")]
        rel_payloads = {
            "/repos/o/alpha/releases": (0.06, json.dumps([
                {"name": "v1.0", "tag_name": "v1.0", "html_url": "https://github.com/o/alpha/releases/tag/v1.0", "published_at": "2026-12-01T00:00:00Z", "body": "", "author": {"login": "a"}},
            ]), "ok"),
            "/repos/o/beta/releases": (0.03, None, "error-503"),
            "/repos/o/gamma/releases": (0.0, json.dumps([
                {"name": "v2.0", "tag_name": "v2.0", "html_url": "https://github.com/o/gamma/releases/tag/v2.0", "published_at": "2026-12-01T00:00:00Z", "body": "", "author": {"login": "g"}},
            ]), "ok"),
        }

        def fake_rel_fetch(url, source_key, delay=0.25, timeout=22):
            slp, body, st = rel_payloads[urlparse(url).path]
            time.sleep(slp)
            return body, st

        with patch.object(c, "RELEASE_REPOS", fake_repos), patch.object(c, "fetch", side_effect=fake_rel_fetch):
            rel_items, rel_status = c.crawl_releases()

        self.assertEqual(rel_status, "partial")
        self.assertEqual([it["title"] for it in rel_items], ["Alpha v1.0", "Gamma v2.0"])


if __name__ == "__main__":
    unittest.main()
