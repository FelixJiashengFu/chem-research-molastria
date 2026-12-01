"""Regression checks for joining the upstream software snapshot to the main catalogue."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from import_openchemindex import build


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
