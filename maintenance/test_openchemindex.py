"""Regression checks for joining the upstream software snapshot to the main catalogue."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from import_openchemindex import (
    COLUMNS,
    KNOWN_FLAG_BIT,
    SEARCH_INDEX_VERSION,
    _hash_bucket,
    build,
    parse_search_terms,
    write_outputs,
)


class TestOpenChemIndex(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.src = Path(directory.name)
        self.data = self.src / "public/data"
        self.data.mkdir(parents=True)
        labels = [{"id": "github", "name_zh": "GitHub", "name_en": "GitHub"}]
        self.meta = dict(v=2, total_repos=2, domains=labels, platforms=labels, generated_at="2026-11-30",
                         languages=[{"name": "Python"}], licenses=[{"name": "MIT"}])
        item = dict(fullName="team/Tool", desc="Analysis", stars=5, langIdx=0, licIdx=0, flags=1,
                    primaryDomIdx=0, domMask=1, topics=[], quality=5, platformIdx=0, url="", homepage="")
        self.repos = dict(v=2, fields=list(item), rows=[list(item.values()),
                          list(dict(item, fullName="alias", url="https://github.com/team/tool.git/", flags=2).values())])
        self.catalogue = {"items": [{"id": "test-id", "url": "https://github.com/team/TOOL"}]}

    def write(self):
        for name, obj in (("meta", self.meta), ("repos", self.repos), ("desc_zh", {"team/tool": "分析"})):
            (self.data / (name + ".json")).write_text(json.dumps(obj))

    def _sample_rows(self, count):
        langs = ["Python", "C++", "Rust"]
        lics = ["MIT", "Apache-2.0"]
        return [
            dict(
                name=f"org/tool-{i}",
                url=f"https://github.com/org/tool-{i}",
                desc=f"Tool {i}",
                zh=f"工具 {i}",
                platforms=[0],
                domains=1,
                topics=["chem", f"t{i}"],
                aliases=[],
                language=langs[i % len(langs)],
                license=lics[i % len(lics)],
                stars=100 - i,
                flags=2 if i % 2 == 0 else 0,
                catalogue=f"cat-{i}" if i == 0 else "",
            )
            for i in range(count)
        ]

    def test_github_aliases_share_one_link_and_catalogue_record(self):
        self.write()
        with patch.object(subprocess, "check_output", return_value="a" * 40):
            head, rows = build(self.src, self.catalogue)
        self.assertEqual((head["upstreamTotal"], len(rows)), (2, 1))
        self.assertEqual(rows[0]["catalogue"], "test-id")
        self.assertEqual(rows[0]["zh"], "分析")
        self.assertEqual(rows[0]["aliases"], ["alias"])
        self.assertEqual(rows[0]["flags"], 2)

    def test_incomplete_snapshot_rejected_before_publish(self):
        self.meta["total_repos"] += 1
        self.write()
        with self.assertRaisesRegex(ValueError, "count mismatch"):
            build(self.src, self.catalogue)

    def test_write_outputs_manifest_shards_and_round_trip_equality(self):
        out_dir = self.src / "out"
        head = dict(revision="b" * 40, date="2026-12-01T00:00:00Z", upstreamTotal=5,
                    platforms=[["github", "GitHub", "GitHub"]],
                    domains=[["quantum-chemistry", "量子化学", "Quantum Chemistry"]])
        rows = self._sample_rows(5)
        shard_count = write_outputs(out_dir, head, rows, shard_size=2, page_size=2, search_chunk_size=2)
        self.assertEqual(shard_count, 3)

        meta = json.loads((out_dir / "catalog-meta.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["revision"], "b" * 40)
        self.assertEqual(meta["date"], "2026-12-01T00:00:00Z")
        self.assertEqual(meta["upstreamTotal"], 5)
        self.assertEqual(meta["totalRows"], 5)
        self.assertEqual(meta["columns"], COLUMNS)
        self.assertEqual(meta["shardSize"], 2)
        self.assertEqual(meta["searchChunkSize"], 2)
        self.assertEqual(meta["searchChunkCount"], 3)
        self.assertEqual(meta["knownFlagBit"], KNOWN_FLAG_BIT)
        self.assertEqual(meta["searchIndex"]["version"], SEARCH_INDEX_VERSION)
        self.assertEqual(meta["searchIndex"]["encoding"], "delta")
        self.assertEqual(meta["searchIndex"]["hash"], "fnv1a-32")
        self.assertEqual(meta["searchIndex"]["bucketPrefix"], "search/i-")
        self.assertEqual(meta["searchIndex"]["namesPath"], "search/names.json")
        self.assertEqual(len(meta["searchIndex"]["termsHash"]), 16)
        self.assertEqual(len(meta["page1"]), 2)
        self.assertFalse((out_dir / "catalog-search.json").exists())

        names = json.loads((out_dir / "search/names.json").read_text(encoding="utf-8"))
        self.assertEqual(names, [r["name"].lower() for r in rows])

        shard_files = sorted((out_dir / "shards").glob("p-*.json"))
        self.assertEqual([p.name for p in shard_files], ["p-000.json", "p-001.json", "p-002.json"])
        shard_rows = []
        for sf in shard_files:
            shard_rows.extend(json.loads(sf.read_text(encoding="utf-8")))
        expected_positional = [[r[k] for k in COLUMNS] for r in rows]
        self.assertEqual(shard_rows, expected_positional)
        self.assertEqual(meta["page1"], shard_rows[:2])

        known_rows = json.loads((out_dir / "views/known.json").read_text(encoding="utf-8"))
        self.assertEqual(known_rows, [r for r in expected_positional if r[COLUMNS.index("catalogue")]])
        new_rows = json.loads((out_dir / "views/new.json").read_text(encoding="utf-8"))
        self.assertEqual(new_rows, [r for r in expected_positional if r[COLUMNS.index("flags")] & 2])

        facets = json.loads((out_dir / "catalog-facets.json").read_text(encoding="utf-8"))
        self.assertEqual(len(facets), len(rows))
        for r, facet in zip(rows, facets, strict=True):
            expected_flags = r["flags"] | (KNOWN_FLAG_BIT if r["catalogue"] else 0)
            self.assertEqual(facet, [r["domains"], 1, expected_flags])

        chunk_files = sorted((out_dir / "search").glob("c-*.json"))
        self.assertEqual([p.name for p in chunk_files], ["c-00.json", "c-01.json", "c-02.json"])
        chunk_rows = []
        for cf in chunk_files:
            chunk_rows.extend(json.loads(cf.read_text(encoding="utf-8")))
        self.assertEqual(len(chunk_rows), len(rows))
        for r, cr in zip(rows, chunk_rows, strict=True):
            expected_flags = r["flags"] | (KNOWN_FLAG_BIT if r["catalogue"] else 0)
            expected_text = " ".join([r["name"], *r["aliases"], r["desc"], r["zh"],
                                      r["language"], r["license"], *r["topics"]]).lower()
            self.assertEqual(cr, [r["domains"], 1, expected_flags, r["name"].lower(), expected_text])

    def test_write_outputs_cleans_up_stale_shards_atomically(self):
        out_dir = self.src / "out"
        head = dict(revision="c" * 40, date="2026-12-01T00:00:00Z", upstreamTotal=5,
                    platforms=[["github", "GitHub", "GitHub"]],
                    domains=[["quantum-chemistry", "量子化学", "Quantum Chemistry"]])
        write_outputs(out_dir, head, self._sample_rows(5), shard_size=2, page_size=2,
                      search_chunk_size=2, search_index_buckets=4)
        stale_shard = out_dir / "shards/p-099.json"
        stale_shard.write_text("[]", encoding="utf-8")
        stale_chunk = out_dir / "search/c-99.json"
        stale_chunk.write_text("[]", encoding="utf-8")
        stale_bucket = out_dir / "search/i-999.json"
        stale_bucket.write_text("{}", encoding="utf-8")
        stale_view = out_dir / "views/stale.json"
        stale_view.write_text("[]", encoding="utf-8")
        legacy_search = out_dir / "catalog-search.json"
        legacy_search.write_text("{}", encoding="utf-8")

        shard_count = write_outputs(out_dir, head, self._sample_rows(2), shard_size=2, page_size=2,
                                    search_chunk_size=2, search_index_buckets=2)
        self.assertEqual(shard_count, 1)
        self.assertEqual(sorted(p.name for p in (out_dir / "shards").glob("p-*.json")), ["p-000.json"])
        self.assertEqual(sorted(p.name for p in (out_dir / "search").glob("c-*.json")), ["c-00.json"])
        self.assertEqual(sorted(p.name for p in (out_dir / "search").glob("i-*.json")), ["i-000.json", "i-001.json"])
        self.assertTrue((out_dir / "search/names.json").exists())
        self.assertEqual(sorted(p.name for p in (out_dir / "views").glob("*.json")), ["known.json", "new.json"])
        self.assertFalse(stale_shard.exists())
        self.assertFalse(stale_chunk.exists())
        self.assertFalse(stale_bucket.exists())
        self.assertFalse(stale_view.exists())
        self.assertFalse(legacy_search.exists())

    def test_write_outputs_preserves_existing_snapshot_on_failure(self):
        out_dir = self.src / "out"
        head = dict(revision="d" * 40, date="2026-12-01T00:00:00Z", upstreamTotal=2,
                    platforms=[["github", "GitHub", "GitHub"]],
                    domains=[["quantum-chemistry", "量子化学", "Quantum Chemistry"]])
        write_outputs(out_dir, head, self._sample_rows(2), shard_size=2, page_size=2,
                      search_chunk_size=2, search_index_buckets=4)
        before_meta = (out_dir / "catalog-meta.json").read_text(encoding="utf-8")
        before_facets = (out_dir / "catalog-facets.json").read_text(encoding="utf-8")
        before_known = (out_dir / "views/known.json").read_text(encoding="utf-8")
        before_chunk = (out_dir / "search/c-00.json").read_text(encoding="utf-8")
        before_names = (out_dir / "search/names.json").read_text(encoding="utf-8")
        before_bucket = (out_dir / "search/i-000.json").read_text(encoding="utf-8")
        before_shard = (out_dir / "shards/p-000.json").read_text(encoding="utf-8")

        with self.assertRaises(KeyError):
            write_outputs(out_dir, head, [{"name": "broken"}], shard_size=2, page_size=2,
                          search_chunk_size=2, search_index_buckets=4)

        self.assertEqual((out_dir / "catalog-meta.json").read_text(encoding="utf-8"), before_meta)
        self.assertEqual((out_dir / "catalog-facets.json").read_text(encoding="utf-8"), before_facets)
        self.assertEqual((out_dir / "views/known.json").read_text(encoding="utf-8"), before_known)
        self.assertEqual((out_dir / "search/c-00.json").read_text(encoding="utf-8"), before_chunk)
        self.assertEqual((out_dir / "search/names.json").read_text(encoding="utf-8"), before_names)
        self.assertEqual((out_dir / "search/i-000.json").read_text(encoding="utf-8"), before_bucket)
        self.assertEqual((out_dir / "shards/p-000.json").read_text(encoding="utf-8"), before_shard)

    def test_sharded_index_postings_cover_words_substrings_cjk_and_synonyms(self):
        out_dir = self.src / "out"
        head = dict(revision="e" * 40, date="2026-12-01T00:00:00Z", upstreamTotal=4,
                    platforms=[["github", "GitHub", "GitHub"]],
                    domains=[["quantum-chemistry", "量子化学", "Quantum Chemistry"]])
        rows = [
            dict(name="pyscf/pyscf", url="https://github.com/pyscf/pyscf",
                 desc="Python module for quantum chemistry and DFT", zh="量子化学密度泛函",
                 platforms=[0], domains=1, topics=["dft"], aliases=[],
                 language="Python", license="Apache-2.0", stars=100, flags=0, catalogue=""),
            dict(name="org/gpu4pyscf", url="https://github.com/org/gpu4pyscf",
                 desc="GPU accelerated DFTB package", zh="加速计算",
                 platforms=[0], domains=1, topics=[], aliases=[],
                 language="Python", license="MIT", stars=50, flags=0, catalogue=""),
            dict(name="org/nmr-kit", url="https://github.com/org/nmr-kit",
                 desc="NMR chemical shift analyzer", zh="核磁共振分析",
                 platforms=[0], domains=1, topics=["nmr"], aliases=[],
                 language="Python", license="MIT", stars=40, flags=0, catalogue=""),
            dict(name="org/pynmr-only", url="https://github.com/org/pynmr-only",
                 desc="pynmr viewer without standalone token", zh="谱图查看",
                 platforms=[0], domains=1, topics=[], aliases=[],
                 language="Python", license="MIT", stars=30, flags=0, catalogue=""),
        ]
        bucket_count = 8
        write_outputs(out_dir, head, rows, shard_size=4, page_size=4,
                      search_chunk_size=4, search_index_buckets=bucket_count)

        def decode(deltas):
            out = []
            acc = 0
            for d in deltas:
                acc += d
                out.append(acc)
            return out

        def lookup(key):
            b = _hash_bucket(key, bucket_count)
            data = json.loads((out_dir / f"search/i-{b:03d}.json").read_text(encoding="utf-8"))
            return decode(data[key]) if key in data else None

        # Substring closure on normalized words: pyscf matches both pyscf and gpu4pyscf
        self.assertEqual(lookup("w:pyscf"), [0, 1])
        # Synonym postings: "dft" matches both "dft" (row 0) and substring "dftb" (row 1)
        self.assertEqual(lookup("s:dft"), [0, 1])
        # Synonym postings: "密度泛函" matches word-boundary "dft" (row 0) but NOT "dftb" (row 1)
        self.assertEqual(lookup("s:密度泛函"), [0])
        # Synonym postings: "nmr" matches substring "nmr" (row 2) and "pynmr" (row 3)
        self.assertEqual(lookup("s:nmr"), [2, 3])
        # Synonym postings: "核磁" matches word-boundary "nmr" (row 2) but NOT "pynmr" (row 3)
        self.assertEqual(lookup("s:核磁"), [2])
        # CJK bigrams
        self.assertEqual(lookup("c:核磁"), [2])
        self.assertEqual(lookup("c:共振"), [2])
        self.assertEqual(lookup("c:谱图"), [3])

    def test_parse_search_terms_handles_brackets_and_comments(self):
        groups = parse_search_terms()
        self.assertGreater(len(groups), 100)
        flat = {term for g in groups for term in g}
        self.assertIn("cyclo[18]carbon", flat)
        self.assertIn("dft", flat)
        self.assertIn("核磁", flat)
        self.assertIn("votca-csg", flat)
