"""Build the software index from an OpenChemIndex checkout, after refreshing merged-data.json."""
import argparse
from collections import defaultdict
import hashlib
import json
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from merge_data import canonical

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
FIELDS = {"fullName", "desc", "stars", "langIdx", "licIdx", "flags", "primaryDomIdx",
          "domMask", "topics", "quality", "platformIdx", "url", "homepage"}


def url_key(url):
    key = canonical(url)
    if urlsplit(key).hostname == "github.com":
        return key.removesuffix(".git").lower()
    return key


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def js(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace(
        "\u2028", "\\u2028").replace("\u2029", "\\u2029")


def build(src, catalogue):
    data = src / "public/data"
    meta, repos, zh = (load(data / name) for name in ("meta.json", "repos.json", "desc_zh.json"))
    if (meta["v"] != 2 or repos["v"] != 2 or not FIELDS.issubset(repos["fields"])
            or len(repos["fields"]) != len(set(repos["fields"]))):
        raise ValueError("Unsupported OpenChemIndex columns or version")
    if not repos["rows"] or len(repos["rows"]) != meta["total_repos"]:
        raise ValueError("OpenChemIndex snapshot count mismatch")

    known = {url_key(item["url"]): item["id"] for item in catalogue["items"]}
    platforms, domains = meta["platforms"], meta["domains"]
    languages = [item["name"] for item in meta["languages"]]
    licenses = [item["name"] for item in meta["licenses"]]
    records = {}
    for values in repos["rows"]:
        row = dict(zip(repos["fields"], values, strict=True))
        name, platform = row["fullName"], row["platformIdx"]
        if not name or not 0 <= platform < len(platforms):
            raise ValueError(f"Invalid platform or name: {name}")
        url = row["url"] or (f"https://github.com/{name}" if platforms[platform]["id"] == "github" else row["homepage"])
        if urlsplit(url).scheme not in ("http", "https"):
            raise ValueError(f"Missing project URL: {name}")
        key = url_key(url)
        mask = row["domMask"] or 1 << row["primaryDomIdx"]
        if not 0 < mask < 1 << len(domains):
            raise ValueError(f"Invalid domain mask: {name}")
        if key in records:
            other = records[key]
            other["domains"] |= mask
            # An up-to-date alias keeps the link active; retain discovery flags from either source.
            other["flags"] = ((other["flags"] | row["flags"]) & ~1) | (other["flags"] & row["flags"] & 1)
            if platform not in other["platforms"]:
                other["platforms"].append(platform)
            if name != other["name"] and name not in other["aliases"]:
                other["aliases"].append(name)
            other["topics"] = list(dict.fromkeys(other["topics"] + row["topics"]))
            continue
        if not (0 <= row["langIdx"] < len(languages) and 0 <= row["licIdx"] < len(licenses)):
            raise ValueError(f"Invalid language or license index: {name}")
        records[key] = dict(name=name, url=url, desc=row["desc"], zh=zh.get(name.lower(), ""),
                            platforms=[platform], domains=mask, topics=row["topics"], aliases=[],
                            language=languages[row["langIdx"]], license=licenses[row["licIdx"]],
                            stars=row["stars"], flags=row["flags"], quality=row["quality"],
                            catalogue=known.get(key, ""))

    revision = subprocess.check_output(["git", "-C", str(src), "rev-parse", "HEAD"], text=True).strip()
    if not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Missing OpenChemIndex revision")
    def labels(items):
        return [[item["id"], item["name_zh"], item["name_en"]] for item in items]

    head = dict(revision=revision, date=meta["generated_at"], upstreamTotal=meta["total_repos"],
                platforms=labels(platforms), domains=labels(domains))
    rows = sorted(records.values(), key=lambda row: (-row["quality"], -row["stars"], row["name"]))
    return head, rows


PAGE_SIZE = 30
SHARD_SIZE = 300
SEARCH_CHUNK_SIZE = 3000
SEARCH_INDEX_VERSION = 1
SEARCH_INDEX_BUCKETS = 256
SEARCH_INDEX_PAD = 3
KNOWN_FLAG_BIT = 1 << 16
COLUMNS = ["name", "url", "desc", "zh", "platforms", "domains", "topics", "aliases",
           "language", "license", "stars", "flags", "catalogue"]

_WORD_RE = re.compile(r"[a-z0-9]+")
_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]{2,}")
_SHORT_LATIN_RE = re.compile(r"^[a-z0-9]{1,4}$")


def parse_search_terms(path=None):
    """Parse MolAstriaTerms GROUPS directly from public/search-terms.js as a single source of truth."""
    src_path = Path(path) if path is not None else (PUBLIC / "search-terms.js")
    src = src_path.read_text(encoding="utf-8")
    anchor = "const GROUPS = ["
    start = src.find(anchor)
    if start < 0:
        raise ValueError(f"Could not locate GROUPS in {src_path}")
    i = start + len(anchor)
    n = len(src)
    groups = []
    current = None
    depth = 1

    while i < n and depth > 0:
        ch = src[i]
        if ch in " \t\r\n,":
            i += 1
            continue
        if ch == "/" and i + 1 < n and src[i + 1] == "/":
            nl = src.find("\n", i + 2)
            i = n if nl < 0 else nl + 1
            continue
        if ch == "/" and i + 1 < n and src[i + 1] == "*":
            end = src.find("*/", i + 2)
            if end < 0:
                raise ValueError(f"Unterminated block comment in {src_path}")
            i = end + 2
            continue
        if ch == "[":
            depth += 1
            if depth == 2:
                current = []
            i += 1
            continue
        if ch == "]":
            if depth == 2:
                if current:
                    groups.append(current)
                current = None
            depth -= 1
            i += 1
            continue
        if ch in ("'", '"'):
            quote = ch
            i += 1
            buf = []
            while i < n and src[i] != quote:
                if src[i] == "\\" and i + 1 < n:
                    esc = src[i + 1]
                    if esc == "n":
                        buf.append("\n")
                    elif esc == "t":
                        buf.append("\t")
                    elif esc == "r":
                        buf.append("\r")
                    else:
                        buf.append(esc)
                    i += 2
                else:
                    buf.append(src[i])
                    i += 1
            if i >= n:
                raise ValueError(f"Unterminated string literal in {src_path}")
            i += 1
            if depth == 2 and current is not None:
                current.append("".join(buf).lower())
            continue
        raise ValueError(f"Unexpected token {ch!r} while parsing GROUPS in {src_path}")

    if depth != 0 or not groups:
        raise ValueError(f"Failed to parse GROUPS from {src_path}")
    return groups


def _terms_hash(groups):
    return hashlib.sha256(js(groups).encode("utf-8")).hexdigest()[:16]


def _hash_bucket(key, bucket_count):
    h = 2166136261
    for ch in key:
        h = ((h ^ ord(ch)) * 16777619) & 0xFFFFFFFF
    return h % bucket_count


def _delta_encode(indices):
    if not indices:
        return []
    out = [indices[0]]
    for k in range(1, len(indices)):
        out.append(indices[k] - indices[k - 1])
    return out


def _intersect_postings(posting_lists, set_cache):
    """Intersect sorted posting lists from smallest to largest, preserving ascending order."""
    if not posting_lists:
        return []
    if len(posting_lists) == 1:
        return posting_lists[0][1]
    ordered = sorted(posting_lists, key=lambda item: len(item[1]))
    cand = ordered[0][1]
    if not cand:
        return []
    for key, plist in ordered[1:]:
        if not plist:
            return []
        pset = set_cache.get(key)
        if pset is None:
            pset = set(plist)
            set_cache[key] = pset
        cand = [i for i in cand if i in pset]
        if not cand:
            return []
    return cand


def _build_search_index(search_rows, groups, bucket_count=SEARCH_INDEX_BUCKETS):
    """Build compact lowercase names and sharded delta-encoded inverted index buckets."""
    names = [r[3] for r in search_rows]
    word_postings = defaultdict(list)
    cjk_postings = defaultdict(list)

    # Pre-classify synonym terms so the single tokenization pass collects exact postings
    # for short Latin terms (len 1-2) and unindexable plain terms, and substring closure
    # covers all alphanumeric tokens (len >= 3) required by synonym resolution.
    by_term = {}
    short_1_terms = set()
    short_2_terms = set()
    short_34_terms = set()
    syn_words = set()
    plain_specs = {}
    unindexable_plain = []

    for g in groups:
        for term in g:
            if term not in by_term:
                by_term[term] = g
            if _SHORT_LATIN_RE.match(term):
                tlen = len(term)
                if tlen == 1:
                    short_1_terms.add(term)
                elif tlen == 2:
                    short_2_terms.add(term)
                else:
                    short_34_terms.add(term)
                    syn_words.add(term)
            elif term not in plain_specs:
                words = list(dict.fromkeys(w for w in _WORD_RE.findall(term) if len(w) >= 3))
                cjk_bgs = list(dict.fromkeys(
                    seg[j:j + 2]
                    for seg in _CJK_RUN_RE.findall(term)
                    for j in range(len(seg) - 1)
                ))
                if not words and not cjk_bgs:
                    plain_specs[term] = ("scan", None, None)
                    unindexable_plain.append(term)
                elif len(words) == 1 and words[0] == term:
                    syn_words.add(term)
                    plain_specs[term] = ("word", term, None)
                elif len(cjk_bgs) == 1 and cjk_bgs[0] == term:
                    plain_specs[term] = ("cjk", term, None)
                else:
                    syn_words.update(words)
                    plain_specs[term] = ("verify", words, cjk_bgs)

    one_char_postings = defaultdict(list)
    two_char_postings = defaultdict(list)
    unindexable_postings = defaultdict(list)
    unindexable_tuple = tuple(unindexable_plain)

    for i, r in enumerate(search_rows):
        text = r[4]
        seen_w = set()
        for w in _WORD_RE.findall(text):
            wlen = len(w)
            if wlen >= 3:
                if w not in seen_w:
                    seen_w.add(w)
                    word_postings[w].append(i)
            elif wlen == 2:
                if w not in seen_w and (
                    w in short_2_terms
                    or (short_1_terms and (w[0] in short_1_terms or w[1] in short_1_terms))
                ):
                    seen_w.add(w)
                    two_char_postings[w].append(i)
            elif w in short_1_terms and w not in seen_w:
                seen_w.add(w)
                one_char_postings[w].append(i)
        seen_c = set()
        for seg in _CJK_RUN_RE.findall(text):
            for j in range(len(seg) - 1):
                bg = seg[j:j + 2]
                if bg not in seen_c:
                    seen_c.add(bg)
                    cjk_postings[bg].append(i)
        for term in unindexable_tuple:
            if term in text:
                unindexable_postings[term].append(i)

    # Snapshot exact whole-token postings for short Latin terms before substring closure.
    short_exact = {}
    for term in short_1_terms:
        short_exact[term] = one_char_postings.get(term, [])
    for term in short_2_terms:
        short_exact[term] = two_char_postings.get(term, [])
    for term in short_34_terms:
        short_exact[term] = word_postings[term] if term in word_postings else []

    # Substring postings for 1- and 2-char short Latin terms from indexed word tokens
    # and exact 1-/2-char token postings (no full-row fallback scans).
    short_12_terms = tuple(short_1_terms | short_2_terms)
    short_12_sub = {}
    if short_12_terms:
        for term in short_1_terms:
            sub_set = set(one_char_postings.get(term, ()))
            for w, plist in two_char_postings.items():
                if term in w:
                    sub_set.update(plist)
            short_12_sub[term] = sub_set
        for term in short_2_terms:
            short_12_sub[term] = set(two_char_postings.get(term, ()))
        for word, plist in word_postings.items():
            for term in short_12_terms:
                if term in word:
                    short_12_sub[term].update(plist)

    # Exact-substring closure for normalized alphanumeric words (len >= 3):
    # w in text <==> exists word W in words(text) with w in W.
    # Include synonym tokens in closure_targets while keeping emitted w: buckets
    # limited to actual catalog vocabulary words.
    catalog_vocab = set(word_postings.keys())
    closure_targets = catalog_vocab | syn_words
    extra_postings = defaultdict(set)
    for word, plist in word_postings.items():
        length = len(word)
        if length <= 3:
            continue
        if length <= 64:
            seen_sub = set()
            for a in range(length):
                for b in range(a + 3, length + 1):
                    if a == 0 and b == length:
                        continue
                    sub = word[a:b]
                    if sub in closure_targets and sub not in seen_sub:
                        seen_sub.add(sub)
                        extra_postings[sub].update(plist)
        else:
            for cand in closure_targets:
                if len(cand) < length and cand in word:
                    extra_postings[cand].update(plist)

    syn_word_postings = {}
    for word, extra in extra_postings.items():
        if word in catalog_vocab:
            word_postings[word] = sorted(set(word_postings[word]) | extra)
        else:
            syn_word_postings[word] = sorted(extra)

    def word_sub_postings(w):
        if w in word_postings:
            return word_postings[w]
        return syn_word_postings.get(w, [])

    # Resolve plain synonym terms from inverted word and CJK postings.
    plain_postings = {}
    set_cache = {}
    for term, (kind, arg1, arg2) in plain_specs.items():
        if kind == "scan":
            plain_postings[term] = unindexable_postings.get(term, [])
        elif kind == "word":
            plain_postings[term] = word_sub_postings(arg1)
        elif kind == "cjk":
            plain_postings[term] = cjk_postings.get(arg1, [])
        else:
            cand_lists = []
            empty = False
            for w in arg1:
                plist = word_sub_postings(w)
                if not plist:
                    empty = True
                    break
                cand_lists.append((("w", w), plist))
            if not empty:
                for bg in arg2:
                    plist = cjk_postings.get(bg)
                    if not plist:
                        empty = True
                        break
                    cand_lists.append((("c", bg), plist))
            if empty:
                plain_postings[term] = []
            else:
                candidates = _intersect_postings(cand_lists, set_cache)
                plain_postings[term] = [i for i in candidates if term in search_rows[i][4]]

    # Precompute exact MolAstriaTerms matchesToken(text, term) postings.
    group_base = {}
    for g in groups:
        gid = id(g)
        if gid in group_base:
            continue
        plists = []
        for term in g:
            plist = short_exact[term] if _SHORT_LATIN_RE.match(term) else plain_postings[term]
            if plist:
                plists.append(plist)
        if not plists:
            group_base[gid] = []
        elif len(plists) == 1:
            group_base[gid] = plists[0]
        else:
            merged = set()
            for plist in plists:
                merged.update(plist)
            group_base[gid] = sorted(merged)

    syn_postings = {}
    for term, g in by_term.items():
        base = group_base[id(g)]
        if _SHORT_LATIN_RE.match(term):
            if len(term) >= 3:
                sub_rows = word_sub_postings(term)
                if base and sub_rows:
                    merged = sorted(set(base) | set(sub_rows))
                else:
                    merged = base or sub_rows
            else:
                sub_set = short_12_sub.get(term)
                if base and sub_set:
                    merged = sorted(set(base) | sub_set)
                elif base:
                    merged = base
                elif sub_set:
                    merged = sorted(sub_set)
                else:
                    merged = []
            if merged:
                syn_postings[term] = merged
        elif base:
            syn_postings[term] = base

    buckets = [{} for _ in range(bucket_count)]
    for term, plist in syn_postings.items():
        key = "s:" + term
        buckets[_hash_bucket(key, bucket_count)][key] = _delta_encode(plist)
    for word, plist in word_postings.items():
        key = "w:" + word
        buckets[_hash_bucket(key, bucket_count)][key] = _delta_encode(plist)
    for bg, plist in cjk_postings.items():
        key = "c:" + bg
        buckets[_hash_bucket(key, bucket_count)][key] = _delta_encode(plist)

    return names, buckets


def _platform_mask(platforms):
    mask = 0
    for idx in platforms:
        mask |= 1 << idx
    return mask


def _search_text(row):
    parts = [row["name"]]
    parts.extend(row["aliases"])
    parts.append(row["desc"])
    parts.append(row["zh"])
    parts.append(row["language"])
    parts.append(row["license"])
    parts.extend(row["topics"])
    return " ".join(parts).lower()


def _replace_json_dir(tmp_dir, dst_dir, expected_names, glob_pattern):
    dst_dir.mkdir(exist_ok=True)
    expected = set(expected_names)
    for name in expected_names:
        (tmp_dir / name).replace(dst_dir / name)
    for existing in dst_dir.glob(glob_pattern):
        if existing.name not in expected:
            existing.unlink()


def write_outputs(out_dir, head, rows, shard_size=SHARD_SIZE, page_size=PAGE_SIZE,
                  search_chunk_size=SEARCH_CHUNK_SIZE,
                  search_index_buckets=SEARCH_INDEX_BUCKETS,
                  search_terms_path=None):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    positional = [[r[k] for k in COLUMNS] for r in rows]
    known_rows = []
    new_rows = []
    facets = []
    search_rows = []
    for row, pos in zip(rows, positional, strict=True):
        p_mask = _platform_mask(row["platforms"])
        flags_with_known = row["flags"] | (KNOWN_FLAG_BIT if row["catalogue"] else 0)
        if row["catalogue"]:
            known_rows.append(pos)
        if row["flags"] & 2:
            new_rows.append(pos)
        facets.append([row["domains"], p_mask, flags_with_known])
        search_rows.append([
            row["domains"],
            p_mask,
            flags_with_known,
            row["name"].lower(),
            _search_text(row),
        ])

    groups = parse_search_terms(search_terms_path)
    terms_hash = _terms_hash(groups)
    names, index_buckets = _build_search_index(search_rows, groups, bucket_count=search_index_buckets)

    search_chunk_count = (len(search_rows) + search_chunk_size - 1) // search_chunk_size if search_rows else 0
    meta_payload = {
        **head,
        "totalRows": len(positional),
        "columns": COLUMNS,
        "shardSize": shard_size,
        "searchChunkSize": search_chunk_size,
        "searchChunkCount": search_chunk_count,
        "knownFlagBit": KNOWN_FLAG_BIT,
        "searchIndex": {
            "version": SEARCH_INDEX_VERSION,
            "encoding": "delta",
            "hash": "fnv1a-32",
            "bucketCount": search_index_buckets,
            "bucketPrefix": "search/i-",
            "bucketPad": SEARCH_INDEX_PAD,
            "namesPath": "search/names.json",
            "termsHash": terms_hash,
        },
        "page1": positional[:page_size],
    }

    # Replace the whole snapshot only after serialization succeeds. A failed weekly import keeps the last good files.
    with TemporaryDirectory(dir=out_dir) as tmp:
        tmp_path = Path(tmp)
        tmp_shards = tmp_path / "shards"
        tmp_shards.mkdir()
        shard_names = []
        for idx, start in enumerate(range(0, len(positional), shard_size)):
            name = f"p-{idx:03d}.json"
            shard_names.append(name)
            (tmp_shards / name).write_text(
                js(positional[start:start + shard_size]), encoding="utf-8"
            )

        tmp_views = tmp_path / "views"
        tmp_views.mkdir()
        view_names = ["known.json", "new.json"]
        (tmp_views / "known.json").write_text(js(known_rows), encoding="utf-8")
        (tmp_views / "new.json").write_text(js(new_rows), encoding="utf-8")

        tmp_search = tmp_path / "search"
        tmp_search.mkdir()
        search_names = ["names.json"]
        (tmp_search / "names.json").write_text(js(names), encoding="utf-8")
        for idx, bucket in enumerate(index_buckets):
            name = f"i-{idx:0{SEARCH_INDEX_PAD}d}.json"
            search_names.append(name)
            (tmp_search / name).write_text(js(bucket), encoding="utf-8")
        for idx, start in enumerate(range(0, len(search_rows), search_chunk_size)):
            name = f"c-{idx:02d}.json"
            search_names.append(name)
            (tmp_search / name).write_text(
                js(search_rows[start:start + search_chunk_size]), encoding="utf-8"
            )

        (tmp_path / "catalog-facets.json").write_text(js(facets) + "\n", encoding="utf-8")
        (tmp_path / "catalog-meta.json").write_text(js(meta_payload) + "\n", encoding="utf-8")

        _replace_json_dir(tmp_shards, out_dir / "shards", shard_names, "p-*.json")
        _replace_json_dir(tmp_views, out_dir / "views", view_names, "*.json")
        _replace_json_dir(tmp_search, out_dir / "search", search_names, "*.json")
        (tmp_path / "catalog-facets.json").replace(out_dir / "catalog-facets.json")
        (tmp_path / "catalog-meta.json").replace(out_dir / "catalog-meta.json")
        legacy_search = out_dir / "catalog-search.json"
        if legacy_search.exists():
            legacy_search.unlink()
    return len(shard_names)


def rebuild_from_local_snapshot(out_dir):
    """Rebuild search index and snapshot outputs from an existing public/open-chem-index directory."""
    out_dir = Path(out_dir)
    meta = load(out_dir / "catalog-meta.json")
    columns = meta["columns"]
    head = {
        "revision": meta["revision"],
        "date": meta["date"],
        "upstreamTotal": meta["upstreamTotal"],
        "platforms": meta["platforms"],
        "domains": meta["domains"],
    }
    rows = []
    for shard_path in sorted((out_dir / "shards").glob("p-*.json")):
        for values in load(shard_path):
            rows.append(dict(zip(columns, values, strict=True)))
    if len(rows) != meta["totalRows"]:
        raise ValueError(f"Local snapshot count mismatch: {len(rows)} != {meta['totalRows']}")
    return head, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path, nargs="?")
    parser.add_argument("--rebuild-local", action="store_true",
                        help="Rebuild outputs and sharded search index from the local snapshot")
    args = parser.parse_args()
    if args.rebuild_local:
        head, rows = rebuild_from_local_snapshot(PUBLIC / "open-chem-index")
    else:
        if args.checkout is None:
            parser.error("checkout is required unless --rebuild-local is specified")
        head, rows = build(args.checkout, load(PUBLIC / "merged-data.json"))
    shard_count = write_outputs(PUBLIC / "open-chem-index", head, rows)
    print(f"{len(rows):,} unique URLs, {head['upstreamTotal']:,} source records, "
          f"{sum(bool(r['catalogue']) for r in rows)} links to the MolAstria catalogue, "
          f"{shard_count} shards")


if __name__ == "__main__":
    main()
