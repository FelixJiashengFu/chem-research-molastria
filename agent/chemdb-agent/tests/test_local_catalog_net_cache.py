"""本地目录索引、共用 HTTP（重试/超时/报错）与缓存：纯离线。"""

import json
import time

import pytest
import requests
from ase.build import molecule

from chemdb_agent import cache, net
from chemdb_agent.adapters import local_catalog as lc
from chemdb_agent.schema import EnergyType, LevelOfTheory, Source, UnifiedRecord


def rec(i, method="wb97m-d3bj"):
    mol = molecule("H2O" if i % 2 == 0 else "CH4")
    return UnifiedRecord.from_atoms(
        mol, record_id=f"qcarchive-ml:{1000 + i}", charge=0, multiplicity=1, energy=-2000.0 - i,
        energy_type=EnergyType.TOTAL, level_of_theory=LevelOfTheory(method=method, basis_set="def2-tzvppd", program="psi4"),
        source=Source(database="qcarchive-ml", dataset_version="SPICE T"), license="CC0-1.0",
    )


def write(root, start, records, dataset="SPICE T", dsid=9):
    return lc.write_shard(root, source="qcarchive-ml", dataset=dataset, dataset_id=dsid, specification="wb97m-d3bj/def2-tzvppd",
                          start=start, records=records, license="CC0-1.0", level_of_theory={"method": "wb97m-d3bj"})


def test_write_get_search_load(tmp_path):
    m1 = write(tmp_path, 0, [rec(0), rec(1)])
    write(tmp_path, 2, [rec(2)])
    assert m1["n_records"] == 2 and m1["file"].endswith("0000000-0000001.jsonl")
    assert (tmp_path / m1["file"]).exists()
    manifest = json.loads((tmp_path / m1["file"].replace(".jsonl", ".manifest.json")).read_text(encoding="utf-8"))
    assert manifest["license"] == "CC0-1.0" and manifest["sha256"]
    got = lc.get(tmp_path, "qcarchive-ml:1001")
    assert got is not None and got.energy == -2001.0 and got.source.dataset_version == "SPICE T"
    assert lc.get(tmp_path, "qcarchive-ml:9999") is None
    assert len(lc.load_dataset(tmp_path, "SPICE T")) == 3
    assert len(lc.load_dataset(tmp_path, "9")) == 3
    hits = lc.search(tmp_path, elements=["C"])
    assert hits["n_records"] == 1
    st = lc.stats(tmp_path)
    assert st["n_shards"] == 2 and st["n_records"] == 3 and st["shards"][0]["size_bytes"] > 0
    with pytest.raises(KeyError, match="fetch_dataset_shard"):
        lc.load_dataset(tmp_path, "nope")
    with pytest.raises(ValueError):
        write(tmp_path, 5, [])


def test_rebuild_index_from_manifests(tmp_path):
    write(tmp_path, 0, [rec(0), rec(1)])
    (tmp_path / "catalog.sqlite").unlink()
    assert lc.get(tmp_path, "qcarchive-ml:1000") is None
    assert lc.stats(tmp_path)["n_records"] == 2  # 索引缺失时 stats 先重建
    assert lc.get(tmp_path, "qcarchive-ml:1000") is not None


def _tamper_db_path(root, new_path):
    import sqlite3

    with sqlite3.connect(root / "catalog.sqlite") as conn:
        conn.execute("UPDATE shards SET path = ?", (new_path,))


@pytest.mark.parametrize("kind", ["traversal", "absolute", "empty", "shard_root", "symlink"])
def test_db_tampered_shard_path_rejected(tmp_path, kind):
    root = tmp_path / "data"
    outside = tmp_path / "outside.jsonl"
    outside.write_text(rec(0).model_dump_json() + "\n", encoding="utf-8")

    write(root, 0, [rec(0)])
    if kind == "traversal":
        bad_path = "../outside.jsonl"
    elif kind == "absolute":
        bad_path = str(outside.resolve())
    elif kind == "empty":
        bad_path = ""
    elif kind == "shard_root":
        bad_path = "shards"
    else:
        link = root / "shards" / "escape.jsonl"
        link.symlink_to(outside)
        bad_path = "shards/escape.jsonl"

    _tamper_db_path(root, bad_path)

    with pytest.raises(ValueError):
        lc.get(root, "qcarchive-ml:1000")
    with pytest.raises(ValueError):
        lc.get_many(root, ["qcarchive-ml:1000"])
    with pytest.raises(ValueError):
        lc.load_dataset(root, "SPICE T")
    with pytest.raises(ValueError):
        lc.stats(root)


@pytest.mark.parametrize("kind", ["traversal", "absolute", "empty", "symlink_data", "symlink_manifest"])
def test_rebuild_index_rejects_escaping_paths(tmp_path, kind):
    root = tmp_path / "data"
    outside_jsonl = tmp_path / "outside.jsonl"
    outside_jsonl.write_text(rec(0).model_dump_json() + "\n", encoding="utf-8")

    m = write(root, 0, [rec(0)])
    mpath = root / m["file"].replace(".jsonl", ".manifest.json")
    manifest = json.loads(mpath.read_text(encoding="utf-8"))

    if kind == "traversal":
        manifest["file"] = "../outside.jsonl"
        mpath.write_text(json.dumps(manifest), encoding="utf-8")
    elif kind == "absolute":
        manifest["file"] = str(outside_jsonl.resolve())
        mpath.write_text(json.dumps(manifest), encoding="utf-8")
    elif kind == "empty":
        manifest["file"] = ""
        mpath.write_text(json.dumps(manifest), encoding="utf-8")
    elif kind == "symlink_data":
        link = root / "shards" / "escape.jsonl"
        link.symlink_to(outside_jsonl)
        manifest["file"] = "shards/escape.jsonl"
        mpath.write_text(json.dumps(manifest), encoding="utf-8")
    else:
        outside_manifest = tmp_path / "outside.manifest.json"
        outside_manifest.write_text(json.dumps(manifest), encoding="utf-8")
        mpath.unlink()
        mpath.symlink_to(outside_manifest)

    (root / "catalog.sqlite").unlink()
    with pytest.raises(ValueError):
        lc.rebuild_index(root)
    with pytest.raises(ValueError):
        lc.stats(root)


def test_rebuild_index_normalizes_valid_shard_path(tmp_path):
    import sqlite3

    m = write(tmp_path, 0, [rec(0)])
    mpath = tmp_path / m["file"].replace(".jsonl", ".manifest.json")
    manifest = json.loads(mpath.read_text(encoding="utf-8"))
    # Insert a redundant sub/.. segment that still resolves inside shards/
    manifest["file"] = manifest["file"].replace("shards/", "shards/./sub/../", 1)
    mpath.write_text(json.dumps(manifest), encoding="utf-8")

    assert lc.rebuild_index(tmp_path) == 1
    with sqlite3.connect(tmp_path / "catalog.sqlite") as conn:
        stored = conn.execute("SELECT path FROM shards").fetchone()[0]
    assert stored == m["file"]
    assert lc.get(tmp_path, "qcarchive-ml:1000") is not None


def test_get_many_batching_single_pass_and_edge_cases(tmp_path, monkeypatch):
    import builtins
    from pathlib import Path

    connects = 0
    orig_connect = lc._connect

    def counting_connect(root):
        nonlocal connects
        connects += 1
        return orig_connect(root)

    monkeypatch.setattr(lc, "_connect", counting_connect)

    # Empty input and missing catalog.sqlite do not open SQLite or create catalog.sqlite
    assert lc.get_many(tmp_path, []) == {}
    assert lc.get_many(tmp_path, ["qcarchive-ml:1000"]) == {}
    assert connects == 0
    assert not (tmp_path / "catalog.sqlite").exists()

    # Write 3 shards: two will be touched, one untouched
    m0 = write(tmp_path, 0, [rec(i) for i in range(20)])
    m1 = write(tmp_path, 20, [rec(i) for i in range(20, 30)])
    m2 = write(tmp_path, 30, [rec(i) for i in range(30, 35)])
    shard0 = (tmp_path / m0["file"]).resolve()
    shard1 = (tmp_path / m1["file"]).resolve()
    shard2 = (tmp_path / m2["file"]).resolve()

    connects = 0
    shard_opens: dict[Path, int] = {}
    shard_lines: dict[Path, int] = {}
    orig_open = builtins.open

    class CountingFile:
        def __init__(self, f, path: Path):
            self._f = f
            self._path = path

        def __enter__(self):
            self._f.__enter__()
            return self

        def __exit__(self, *args):
            return self._f.__exit__(*args)

        def __iter__(self):
            for line in self._f:
                shard_lines[self._path] = shard_lines.get(self._path, 0) + 1
                yield line

    def counting_open(file, *args, **kwargs):
        f = orig_open(file, *args, **kwargs)
        try:
            resolved = Path(file).resolve()
        except TypeError:
            return f
        if resolved.suffix == ".jsonl":
            shard_opens[resolved] = shard_opens.get(resolved, 0) + 1
            return CountingFile(f, resolved)
        return f

    parse_calls = 0
    orig_validate_json = UnifiedRecord.model_validate_json

    @classmethod
    def counting_validate_json(cls, *args, **kwargs):
        nonlocal parse_calls
        parse_calls += 1
        return orig_validate_json(*args, **kwargs)

    monkeypatch.setattr(builtins, "open", counting_open)
    monkeypatch.setattr(UnifiedRecord, "model_validate_json", counting_validate_json)

    # Multi-shard lookup with duplicates, unknown IDs, and early stop before EOF
    query = [
        "qcarchive-ml:1003",
        "qcarchive-ml:1001",
        "qcarchive-ml:1003",
        "qcarchive-ml:9999",
        "qcarchive-ml:1025",
        "qcarchive-ml:1020",
    ]
    got = lc.get_many(tmp_path, query)
    assert set(got) == {"qcarchive-ml:1001", "qcarchive-ml:1003", "qcarchive-ml:1020", "qcarchive-ml:1025"}
    assert got["qcarchive-ml:1001"].energy == -2001.0
    assert got["qcarchive-ml:1003"].energy == -2003.0
    assert got["qcarchive-ml:1020"].energy == -2020.0
    assert got["qcarchive-ml:1025"].energy == -2025.0
    assert connects == 1
    assert shard_opens == {shard0: 1, shard1: 1}
    assert shard2 not in shard_opens
    # Early stop: shard0 max line is 3 (4 lines scanned of 20), shard1 max line is 5 (6 lines scanned of 10)
    assert shard_lines[shard0] == 4
    assert shard_lines[shard1] == 6
    assert parse_calls == 4

    # All-unknown IDs open SQLite once and open 0 shard files
    connects = 0
    shard_opens.clear()
    assert lc.get_many(tmp_path, ["qcarchive-ml:8888", "qcarchive-ml:9999"]) == {}
    assert connects == 1
    assert shard_opens == {}

    # Empty input after catalog exists still skips SQLite completely
    connects = 0
    assert lc.get_many(tmp_path, []) == {}
    assert connects == 0

    # Large batch exceeding _GET_MANY_CHUNK_SIZE (1,250 IDs across 2 shards)
    large_root = tmp_path / "large"
    base = rec(0)
    recs_a = [base.model_copy(update={"record_id": f"qcarchive-ml:{2000 + i}", "energy": -2000.0 - i}) for i in range(700)]
    recs_b = [base.model_copy(update={"record_id": f"qcarchive-ml:{2700 + i}", "energy": -2700.0 - i}) for i in range(550)]
    ma = write(large_root, 0, recs_a)
    mb = write(large_root, 700, recs_b)
    sharda = (large_root / ma["file"]).resolve()
    shardb = (large_root / mb["file"]).resolve()

    connects = 0
    shard_opens.clear()
    large_ids = [r.record_id for r in recs_a] + [r.record_id for r in recs_b] + ["qcarchive-ml:2000", "qcarchive-ml:missing"]
    large_got = lc.get_many(large_root, large_ids)
    assert len(large_got) == 1250
    assert large_got["qcarchive-ml:2000"].energy == -2000.0
    assert large_got["qcarchive-ml:3249"].energy == -3249.0
    assert connects == 1
    assert shard_opens == {sharda: 1, shardb: 1}


class FakeResp:
    def __init__(self, code, body=None, text="", headers=None):
        self.status_code, self._body, self.text, self.headers = code, body, text, headers or {}

    def json(self):
        if self._body is None:
            raise ValueError("no json")
        return self._body


def fake_session(monkeypatch, responses):
    calls = []

    def request(method, url, **kw):
        calls.append((method, url, kw.get("timeout")))
        r = responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r

    monkeypatch.setattr(net.session(), "request", request)
    monkeypatch.setattr(net.time, "sleep", lambda s: None)
    return calls


def test_net_retries_5xx_then_succeeds(monkeypatch):
    calls = fake_session(monkeypatch, [FakeResp(502, text="<html>bad gateway</html>"), requests.ConnectionError(), FakeResp(200, {"ok": 1})])
    assert net.request("X", "https://x.invalid/a") == {"ok": 1}
    assert len(calls) == 3 and calls[0][2] == net.timeout_s()


def test_net_4xx_is_immediate_with_server_reason(monkeypatch):
    calls = fake_session(monkeypatch, [FakeResp(400, {"errors": [{"detail": "bad filter"}]})])
    with pytest.raises(net.SourceError, match="HTTP 400：bad filter") as e:
        net.request("OPTIMADE x", "https://x.invalid/v1/structures")
    assert e.value.status == 400 and len(calls) == 1


def test_net_gives_up_after_timeouts(monkeypatch):
    monkeypatch.setenv("CHEMDB_HTTP_TIMEOUT", "7")
    fake_session(monkeypatch, [requests.Timeout(), requests.Timeout(), requests.Timeout()])
    with pytest.raises(net.SourceError, match="3 次尝试均失败：超时（7 秒）"):
        net.request("NOMAD", "https://x.invalid/api")


def test_net_non_json_and_text(monkeypatch):
    fake_session(monkeypatch, [FakeResp(200, None, text="<html>"), FakeResp(200, None, text="M  END")])
    with pytest.raises(net.SourceError, match="不是 JSON"):
        net.request("X", "https://x.invalid/a")
    assert net.request("X", "https://x.invalid/b", as_json=False) == "M  END"


def test_cache_ttl(tmp_path, monkeypatch):
    c = cache.Cache(tmp_path)
    c.put("record:a", {"x": 1})
    assert c.get("record:a") == {"x": 1}
    assert c.stats()["entries"] == 1
    # per-call ttl shorter than default 7-day TTL
    real = time.time
    monkeypatch.setattr(cache.time, "time", lambda: real() + 10)
    assert c.get("record:a", ttl=5) is None
    assert c.get("record:a", ttl=60) == {"x": 1}
    assert c.get("record:a", ttl=0) is None
    # CHEMDB_CACHE_TTL=0 always disables cache reads, even with per-call ttl
    monkeypatch.setattr(cache.time, "time", real)
    monkeypatch.setenv("CHEMDB_CACHE_TTL", "0")
    assert c.get("record:a") is None
    assert c.get("record:a", ttl=3600) is None
    # smaller CHEMDB_CACHE_TTL takes precedence over larger per-call ttl
    monkeypatch.setenv("CHEMDB_CACHE_TTL", "1")
    monkeypatch.setattr(cache.time, "time", lambda: real() + 5)
    assert c.get("record:a") is None
    assert c.get("record:a", ttl=3600) is None
    assert c.get("record:missing") is None


def test_cache_batch_chunking_and_connection_counts(tmp_path, monkeypatch):
    c = cache.Cache(tmp_path)
    connects = 0
    orig_connect = c._connect

    def counting_connect():
        nonlocal connects
        connects += 1
        return orig_connect()

    monkeypatch.setattr(c, "_connect", counting_connect)

    # Empty batches do not open SQLite
    c.put_many({})
    assert c.get_many([]) == {}
    assert connects == 0

    # Write >1,000 keys in a single connection
    items = {f"record:k{i}": {"i": i} for i in range(1250)}
    c.put_many(items)
    assert connects == 1

    # Read >1,000 keys (plus missing and duplicates) in a single connection across chunks
    query_keys = list(items.keys()) + ["record:missing-1", "record:missing-2", "record:k0", "record:k1249"]
    got = c.get_many(query_keys)
    assert connects == 2
    assert len(got) == 1250
    assert got["record:k0"] == {"i": 0}
    assert got["record:k1249"] == {"i": 1249}

    # TTL=0 skips SQLite completely
    monkeypatch.setenv("CHEMDB_CACHE_TTL", "0")
    assert c.get_many(["record:k0", "record:k1"]) == {}
    assert connects == 2

    # Per-call TTL filters expired entries
    monkeypatch.delenv("CHEMDB_CACHE_TTL", raising=False)
    real = time.time
    monkeypatch.setattr(cache.time, "time", lambda: real() + 10)
    assert c.get_many(["record:k0", "record:k1"], ttl=5) == {}
    assert c.get_many(["record:k0", "record:k1"], ttl=60) == {"record:k0": {"i": 0}, "record:k1": {"i": 1}}

