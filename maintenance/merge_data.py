"""Rebuild the combined offline catalogue from the two bundled source snapshots."""
import copy
from datetime import date
import hashlib
import json
from pathlib import Path
import sys
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public'
BOOT_LIMIT = 24

def canonical(url):
    parts = urlsplit(url.strip())
    if parts.scheme.lower() not in ('http', 'https', 'ftp') or not parts.netloc:
        raise ValueError(f'Unsupported resource URL: {url}')
    host = parts.netloc.lower().removeprefix('www.')
    query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True)
             if not k.lower().startswith('utm_') and k.lower() not in ('fbclid', 'gclid')]
    scheme = 'ftp' if parts.scheme.lower() == 'ftp' else 'https'
    return urlunsplit((scheme, host, parts.path.rstrip('/') or '/', urlencode(sorted(query)), parts.fragment))

def js_file(path, name, data):
    text = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    path.write_text(f'window.{name} = {text};\n', encoding='utf-8')

def build_boot(data):
    items = data.get('items', [])
    types = []
    type_counts = {}
    for item in items:
        t = item.get('type')
        if t not in type_counts:
            types.append(t)
            type_counts[t] = 0
        type_counts[t] += 1
    default_sorted = sorted(items, key=lambda i: 0 if 'atlas' in (i.get('origins') or []) else 1)
    initial_items = []
    for item in default_sorted[:BOOT_LIMIT]:
        atlas_records = item.get('atlasRecords') or []
        excerpt = item.get('excerpt') or (atlas_records[0].get('description', '') if atlas_records else '')
        row = {
            'id': item['id'],
            'title': item['title'],
            'excerpt': excerpt,
            'url': item['url'],
            'type': item['type'],
            'sourceIds': item.get('sourceIds', []),
            'origins': item.get('origins', []),
        }
        if item.get('mirror'):
            row['mirror'] = True
        if item.get('date'):
            row['date'] = item['date']
        if item.get('category'):
            row['category'] = item['category']
        atlas_numbers = [r['number'] for r in atlas_records if 'number' in r]
        if atlas_numbers:
            row['atlasNumbers'] = atlas_numbers
        initial_items.append(row)
    return {
        'generatedAt': data.get('generatedAt'),
        'stats': data.get('stats', {}),
        'sources': [
            {'id': s['id'], 'name': s['name'], 'itemCount': s.get('itemCount', 0)}
            for s in data.get('sources', [])
        ],
        'types': types,
        'typeCounts': type_counts,
        'initialItems': initial_items,
    }

def build(hub=None):
    hub_path = PUBLIC / 'hub/data.json'
    if hub is None:
        hub = json.loads(hub_path.read_text(encoding='utf-8-sig'))
    def _load_atlas_bundle(rel):
        text = (PUBLIC / rel).read_text(encoding='utf-8-sig').strip()
        prefix = 'window.CHEMDB_CONTENT = Object.assign(window.CHEMDB_CONTENT || {}, '
        if text.startswith(prefix) and text.endswith(');'):
            return json.loads(text[len(prefix):-2])
        return json.loads(text.split('=', 1)[1].strip().removesuffix(';'))

    atlas = {}
    atlas.update(_load_atlas_bundle('atlas/resources.js'))
    atlas.update(_load_atlas_bundle('atlas/guides-zh.js'))
    merged = {}
    hub_records = {}
    for raw in hub['items']:
        key = canonical(raw['url'])
        item = copy.deepcopy(raw)
        # Preserve IDs published by the former standalone ChemRxiv refresh so saved links and bookmarks survive.
        if raw['source'] == 'chemrxiv' and raw.get('metric', '').startswith('DOI:'):
            stable_id = hashlib.sha1(f"chemrxiv:{raw['metric']}".encode()).hexdigest()[:16]
        else:
            stable_id = hashlib.sha256(key.encode()).hexdigest()[:16]
        item.update(id=stable_id, origins=['hub'], sourceIds=[raw['source']])
        if key in merged:
            existing = merged[key]
            existing['sourceIds'] = list(dict.fromkeys(existing['sourceIds'] + [raw['source']]))
            existing['tags'] = list(dict.fromkeys(existing.get('tags', []) + raw.get('tags', [])))
            hub_records[key].append(raw)
            existing['sourceRecords'] = hub_records[key]
        else:
            merged[key] = item
            hub_records[key] = [raw]
    for raw in atlas['resources']:
        key = canonical(raw['url'])
        if key in merged:
            item = merged[key]
            item['origins'].append('atlas') if 'atlas' not in item['origins'] else None
            item['sourceIds'].append('atlas') if 'atlas' not in item['sourceIds'] else None
        else:
            item = dict(id=hashlib.sha256(key.encode()).hexdigest()[:16], source='atlas', type='database',
                        title=raw['name'], url=raw['url'], excerpt=raw['description'], date='', category=raw['category'],
                        tags=[raw['category']], origins=['atlas'], sourceIds=['atlas'])
            merged[key] = item
        item.setdefault('atlasRecords', []).append(raw)
        item['tags'] = list(dict.fromkeys(item.get('tags', []) + [raw['category']]))
    sources = copy.deepcopy(hub['sources'])
    sources.append(dict(id='atlas', name='ChemDB Atlas', color='#206452', url='../atlas/index.html',
                        role='数据库与研究资源目录', status='snapshot', statusLabel='人工整理目录', fetchedAt=atlas.get('date', '2026-10-27')))
    items = list(merged.values())
    for source in sources:
        source['itemCount'] = sum(source['id'] in item['sourceIds'] for item in items)
    hub_counts = {s['id']: sum(i['source'] == s['id'] for i in hub['items']) for s in hub['sources']}
    for source in hub['sources']:
        source['itemCount'] = hub_counts[source['id']]
    stats = dict(hubEntries=len(hub['items']), atlasEntries=len(atlas['resources']),
                 uniqueEntries=len(items), duplicates=len(hub['items']) + len(atlas['resources']) - len(items),
                 guideChapters=len(atlas['guides']), sources=len(sources),
                 directoryEntries=sum(i['source'] == 'resdir' or 'atlas' in i['origins'] for i in items))
    data = dict(generatedAt=hub.get('generatedAt'), packagedAt=date.today().isoformat(),
                sources=sources, items=items, stats=stats,
                note='数据为原项目保存的快照，合并未重新核验外部网站；全文与使用许可请查看原站。')
    (PUBLIC / 'merged-data.json').write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding='utf-8')
    js_file(PUBLIC / 'merged-data.js', 'CHEMRESEARCH_DATA', data)
    js_file(PUBLIC / 'catalog-boot.js', 'CHEMRESEARCH_BOOT', build_boot(data))
    hub_path.write_text(json.dumps(hub, ensure_ascii=False, indent=1), encoding='utf-8')
    js_file(PUBLIC / 'hub/data.js', 'CHEMVIS_DATA', hub)
    (ROOT / 'merge-report.json').write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(stats, ensure_ascii=False))
    return stats

def build_boot_from_merged():
    data = json.loads((PUBLIC / 'merged-data.json').read_text(encoding='utf-8-sig'))
    boot = build_boot(data)
    js_file(PUBLIC / 'catalog-boot.js', 'CHEMRESEARCH_BOOT', boot)
    return boot

if __name__ == '__main__':
    if '--boot-only' in sys.argv:
        build_boot_from_merged()
    else:
        build()
