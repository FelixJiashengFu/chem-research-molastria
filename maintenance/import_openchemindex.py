"""Build the software index from an OpenChemIndex checkout, after refreshing merged-data.json."""
import argparse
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
KNOWN_FLAG_BIT = 1 << 16
COLUMNS = ["name", "url", "desc", "zh", "platforms", "domains", "topics", "aliases",
           "language", "license", "stars", "flags", "catalogue"]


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
                  search_chunk_size=SEARCH_CHUNK_SIZE):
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

    search_chunk_count = (len(search_rows) + search_chunk_size - 1) // search_chunk_size if search_rows else 0
    meta_payload = {
        **head,
        "totalRows": len(positional),
        "columns": COLUMNS,
        "shardSize": shard_size,
        "searchChunkSize": search_chunk_size,
        "searchChunkCount": search_chunk_count,
        "knownFlagBit": KNOWN_FLAG_BIT,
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
        search_names = []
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
        _replace_json_dir(tmp_search, out_dir / "search", search_names, "c-*.json")
        (tmp_path / "catalog-facets.json").replace(out_dir / "catalog-facets.json")
        (tmp_path / "catalog-meta.json").replace(out_dir / "catalog-meta.json")
        legacy_search = out_dir / "catalog-search.json"
        if legacy_search.exists():
            legacy_search.unlink()
    return len(shard_names)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    args = parser.parse_args()
    head, rows = build(args.checkout, load(PUBLIC / "merged-data.json"))
    shard_count = write_outputs(PUBLIC / "open-chem-index", head, rows)
    print(f"{len(rows):,} unique URLs, {head['upstreamTotal']:,} source records, "
          f"{sum(bool(r['catalogue']) for r in rows)} links to the MolAstria catalogue, "
          f"{shard_count} shards")


if __name__ == "__main__":
    main()
