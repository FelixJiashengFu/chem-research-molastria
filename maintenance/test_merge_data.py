"""Unit tests for maintenance/merge_data.py sourceRecords deduplication."""
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import merge_data


class MergeDataSourceRecordsTest(unittest.TestCase):
    def test_omits_empty_and_single_source_records_and_keeps_multi_record_collisions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            public = root / 'public'
            (public / 'hub').mkdir(parents=True)
            (public / 'atlas').mkdir(parents=True)

            hub = {
                'generatedAt': '2026-12-21T00:00:00Z',
                'sources': [
                    {'id': 'sobereva', 'name': 'Sobereva 博客', 'lang': 'zh'},
                    {'id': 'ccl', 'name': 'CCL Archive', 'lang': 'en'},
                ],
                'items': [
                    {
                        'id': 'h1',
                        'source': 'sobereva',
                        'type': 'tutorial',
                        'title': 'Hub Only Entry',
                        'url': 'https://example.org/hub-only',
                        'excerpt': 'Single hub record',
                        'date': '2026-12-01',
                        'category': 'DFT',
                        'tags': ['DFT'],
                        'mirror': True,
                    },
                    {
                        'id': 'h2',
                        'source': 'sobereva',
                        'type': 'software',
                        'title': 'Hub Plus Atlas Entry',
                        'url': 'https://example.org/shared-db',
                        'excerpt': 'Shared with atlas',
                        'date': '2026-12-02',
                        'category': 'Database',
                        'tags': ['Database'],
                    },
                    {
                        'id': 'm1',
                        'source': 'ccl',
                        'type': 'software',
                        'title': 'Text Processing',
                        'url': 'https://server.ccl.net/cca/text-processing',
                        'excerpt': '',
                        'date': '2026-11-01',
                        'category': '',
                        'tags': ['软件归档'],
                    },
                    {
                        'id': 'm2',
                        'source': 'ccl',
                        'type': 'software',
                        'title': 'Text Processing Tools',
                        'url': 'https://server.ccl.net/cca/text-processing/',
                        'excerpt': '',
                        'date': '2026-11-02',
                        'category': '',
                        'tags': ['工具'],
                    },
                ],
            }

            atlas_resources = {
                'date': '2026-10-27',
                'resources': [
                    {
                        'number': 1,
                        'name': 'Shared DB',
                        'url': 'https://www.example.org/shared-db/',
                        'category': 'Databases',
                        'description': 'Atlas description for shared entry',
                        'detail': 'Detailed usage',
                        'access': 'Free',
                        'integration': 'catalog',
                    },
                    {
                        'number': 2,
                        'name': 'Atlas Only DB',
                        'url': 'https://example.org/atlas-only',
                        'category': 'Databases',
                        'description': 'Only in ChemDB Atlas',
                        'detail': 'Atlas-only usage',
                        'access': 'Free',
                        'integration': 'adapter',
                    },
                ],
            }
            atlas_guides = {'guides': [{'id': 'g1', 'title': 'Guide 1'}]}

            (public / 'atlas/resources.js').write_text(
                'window.CHEMDB_CONTENT = Object.assign(window.CHEMDB_CONTENT || {}, '
                + json.dumps(atlas_resources, ensure_ascii=False)
                + ');\n',
                encoding='utf-8',
            )
            (public / 'atlas/guides-zh.js').write_text(
                'window.CHEMDB_CONTENT = Object.assign(window.CHEMDB_CONTENT || {}, '
                + json.dumps(atlas_guides, ensure_ascii=False)
                + ');\n',
                encoding='utf-8',
            )

            with mock.patch.object(merge_data, 'ROOT', root), mock.patch.object(merge_data, 'PUBLIC', public):
                merge_data.build(hub=hub)

            merged_json = json.loads((public / 'merged-data.json').read_text(encoding='utf-8'))
            merged_js_text = (public / 'merged-data.js').read_text(encoding='utf-8').strip()
            self.assertTrue(merged_js_text.startswith('window.CHEMRESEARCH_DATA = '))
            self.assertTrue(merged_js_text.endswith(';'))
            merged_js = json.loads(merged_js_text[len('window.CHEMRESEARCH_DATA = '):-1])
            self.assertEqual(merged_json, merged_js)

            by_title = {item['title']: item for item in merged_json['items']}
            self.assertEqual(len(by_title), 4)

            # 1. Hub-only item: no sourceRecords
            hub_only = by_title['Hub Only Entry']
            self.assertNotIn('sourceRecords', hub_only)
            self.assertEqual(hub_only['origins'], ['hub'])
            self.assertTrue(hub_only['mirror'])

            # 2. Hub-plus-atlas item: no sourceRecords, has atlasRecords
            hub_atlas = by_title['Hub Plus Atlas Entry']
            self.assertNotIn('sourceRecords', hub_atlas)
            self.assertEqual(hub_atlas['origins'], ['hub', 'atlas'])
            self.assertEqual(len(hub_atlas['atlasRecords']), 1)

            # 3. Atlas-only item: no sourceRecords, has atlasRecords
            atlas_only = by_title['Atlas Only DB']
            self.assertNotIn('sourceRecords', atlas_only)
            self.assertEqual(atlas_only['origins'], ['atlas'])
            self.assertEqual(len(atlas_only['atlasRecords']), 1)

            # 4. Multi-record hub collision: keeps full sourceRecords list of length 2
            multi = by_title['Text Processing']
            self.assertIn('sourceRecords', multi)
            self.assertEqual(len(multi['sourceRecords']), 2)
            self.assertEqual(
                [r['title'] for r in multi['sourceRecords']],
                ['Text Processing', 'Text Processing Tools'],
            )
            self.assertEqual(multi['tags'], ['软件归档', '工具'])

            # Regression guard: no item has an empty or single-entry sourceRecords array
            for item in merged_json['items']:
                if 'sourceRecords' in item:
                    self.assertGreaterEqual(len(item['sourceRecords']), 2)


if __name__ == '__main__':
    unittest.main()
