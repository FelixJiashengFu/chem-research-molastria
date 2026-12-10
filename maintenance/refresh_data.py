"""Optional online refresh. Run with a virtual environment after installing requirements."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
from crawler import SOURCES_META, crawl_all, crawl_chemrxiv
from merge_data import build

def refresh_chemrxiv_only(days=21, count=50):
    items, status = crawl_chemrxiv(days, count)
    if not items:
        raise SystemExit(f'ChemRxiv refresh returned no records ({status}). The snapshot is unchanged.')
    path = Path(__file__).resolve().parents[1] / 'public/hub/data.json'
    hub = json.loads(path.read_text(encoding='utf-8-sig'))
    source = next(s for s in SOURCES_META if s['id'] == 'chemrxiv')
    now = datetime.now(timezone.utc).astimezone().isoformat(timespec='seconds')
    sources = [s for s in hub['sources'] if s['id'] != 'chemrxiv']
    at = next((i + 1 for i, s in enumerate(sources) if s['id'] == 'arxiv'), len(sources))
    sources.insert(at, {**source, 'status': 'ok', 'statusLabel': '直抓成功', 'fetchedAt': now,
                        'itemCount': len(items), 'usedCache': False})
    hub['sources'] = sources
    hub['items'] = [item for item in hub['items'] if item['source'] != 'chemrxiv'] + items
    build(hub)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--max-keinsci', type=int, help='maximum number of Keinsci entries for a full refresh')
    parser.add_argument('--chemrxiv-only', nargs='*', type=int, metavar='DAYS COUNT',
                        help='refresh only ChemRxiv, optionally overriding the default 21 days and 50 entries')
    args = parser.parse_args()
    if args.chemrxiv_only is not None:
        if len(args.chemrxiv_only) > 2 or any(n < 1 for n in args.chemrxiv_only) or args.max_keinsci is not None:
            parser.error('--chemrxiv-only takes up to two positive integers and cannot be combined with --max-keinsci')
        refresh_chemrxiv_only(*args.chemrxiv_only)
    else:
        build(crawl_all() if args.max_keinsci is None else crawl_all(args.max_keinsci))
    print('Updated Hub snapshot, merged catalogue, and offline data scripts. Reload the browser to see changes.')
