"""Regression checks for joining the upstream software snapshot to the main catalogue."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from import_openchemindex import COLUMNS, build, write_outputs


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
        shard_count = write_outputs(out_dir, head, rows, shard_size=2, page_size=2)
        self.assertEqual(shard_count, 3)

        meta = json.loads((out_dir / "catalog-meta.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["revision"], "b" * 40)
        self.assertEqual(meta["date"], "2026-12-01T00:00:00Z")
        self.assertEqual(meta["upstreamTotal"], 5)
        self.assertEqual(meta["totalRows"], 5)
        self.assertEqual(meta["columns"], COLUMNS)
        self.assertEqual(meta["shardSize"], 2)
        self.assertEqual(len(meta["page1"]), 2)

        shard_files = sorted((out_dir / "shards").glob("p-*.json"))
        self.assertEqual([p.name for p in shard_files], ["p-000.json", "p-001.json", "p-002.json"])
        shard_rows = []
        for sf in shard_files:
            shard_rows.extend(json.loads(sf.read_text(encoding="utf-8")))
        expected_positional = [[r[k] for k in COLUMNS] for r in rows]
        self.assertEqual(shard_rows, expected_positional)
        self.assertEqual(meta["page1"], shard_rows[:2])

        search = json.loads((out_dir / "catalog-search.json").read_text(encoding="utf-8"))
        self.assertEqual(search["columns"], COLUMNS)
        self.assertEqual(search["languages"], ["Python", "C++", "Rust"])
        self.assertEqual(search["licenses"], ["MIT", "Apache-2.0"])
        lang_col = COLUMNS.index("language")
        lic_col = COLUMNS.index("license")
        expanded = []
        for r in search["rows"]:
            row_copy = list(r)
            row_copy[lang_col] = search["languages"][row_copy[lang_col]]
            row_copy[lic_col] = search["licenses"][row_copy[lic_col]]
            expanded.append(row_copy)
        self.assertEqual(expanded, shard_rows)

    def test_write_outputs_cleans_up_stale_shards_atomically(self):
        out_dir = self.src / "out"
        head = dict(revision="c" * 40, date="2026-12-01T00:00:00Z", upstreamTotal=5,
                    platforms=[["github", "GitHub", "GitHub"]],
                    domains=[["quantum-chemistry", "量子化学", "Quantum Chemistry"]])
        write_outputs(out_dir, head, self._sample_rows(5), shard_size=2, page_size=2)
        stale = out_dir / "shards/p-099.json"
        stale.write_text("[]", encoding="utf-8")

        shard_count = write_outputs(out_dir, head, self._sample_rows(2), shard_size=2, page_size=2)
        self.assertEqual(shard_count, 1)
        remaining = sorted(p.name for p in (out_dir / "shards").glob("p-*.json"))
        self.assertEqual(remaining, ["p-000.json"])
        self.assertFalse(stale.exists())

    def test_write_outputs_preserves_existing_snapshot_on_failure(self):
        out_dir = self.src / "out"
        head = dict(revision="d" * 40, date="2026-12-01T00:00:00Z", upstreamTotal=2,
                    platforms=[["github", "GitHub", "GitHub"]],
                    domains=[["quantum-chemistry", "量子化学", "Quantum Chemistry"]])
        write_outputs(out_dir, head, self._sample_rows(2), shard_size=2, page_size=2)
        before_meta = (out_dir / "catalog-meta.json").read_text(encoding="utf-8")
        before_search = (out_dir / "catalog-search.json").read_text(encoding="utf-8")
        before_shard = (out_dir / "shards/p-000.json").read_text(encoding="utf-8")

        with self.assertRaises(KeyError):
            write_outputs(out_dir, head, [{"name": "broken"}], shard_size=2, page_size=2)

        self.assertEqual((out_dir / "catalog-meta.json").read_text(encoding="utf-8"), before_meta)
        self.assertEqual((out_dir / "catalog-search.json").read_text(encoding="utf-8"), before_search)
        self.assertEqual((out_dir / "shards/p-000.json").read_text(encoding="utf-8"), before_shard)
