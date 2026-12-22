"""MCP 工具层：查询链（录制回放）、缺 key、超时、导出路径、本地分片导出。"""

import asyncio
import json
import time

import pytest
from ase.io import read
from conftest import make_vcr
from fastmcp.exceptions import ToolError

from chemdb_agent import server

srv_vcr = make_vcr()


def call(name, args):
    return asyncio.run(server.mcp.call_tool(name, args)).structured_content


def test_chain_formula_to_record_to_extxyz(data_dir, monkeypatch):
    monkeypatch.delenv("MP_API_KEY", raising=False)
    with srv_vcr.use_cassette("srv_chain_gan.yaml"):
        res = call("search_structures", {"formula": "NGa", "databases": ["optimade-alexandria-pbe", "optimade-cod"], "limit": 2})
    assert res["status"] == "ok" and res["count"] >= 2
    by_db = {s["database"]: s for s in res["sources"]}
    assert by_db["optimade-cod"]["status"] == "ok"
    alex = [r for r in res["results"] if r["database"] == "optimade-alexandria-pbe"]
    assert alex and all(r["reduced_formula"] == "GaN" and r["has_energy"] for r in alex)
    cod = [r for r in res["results"] if r["database"] == "optimade-cod"]
    assert cod and not cod[0]["has_energy"]
    # get_record 走缓存，不联网（这里不开 cassette，联网就会失败）
    got = call("get_record", {"record_id": alex[0]["record_id"]})
    assert got["origin"] == "cache" and got["record"]["energy"] == alex[0]["energy_ev"]
    # 带能量的导出成功；混进纯结构记录被拒绝
    ids = [r["record_id"] for r in alex]
    out = call("export_training_set", {"record_ids": ids, "path": "gan.extxyz", "level_of_theory": alex[0]["theory_key"]})
    frames = read(out["path"], index=":")
    assert out["status"] == "ok" and len(frames) == out["n_records"] >= 1
    assert frames[0].get_potential_energy() == pytest.approx(alex[0]["energy_ev"])
    manifest = json.loads(open(out["manifest_path"], encoding="utf-8").read())
    assert manifest["records"][0]["database"] == "optimade-alexandria-pbe"
    assert manifest["records"][0]["license"] == "CC-BY-4.0"
    with pytest.raises(ToolError, match="没有能量"):
        call("export_training_set", {"record_ids": ids + [cod[0]["record_id"]], "path": "mixed.extxyz"})


def test_mp_without_key_reports_and_other_sources_still_answer(data_dir, monkeypatch, tmp_path):
    monkeypatch.delenv("MP_API_KEY", raising=False)
    monkeypatch.delenv("PMG_MAPI_KEY", raising=False)
    monkeypatch.delenv("MAPI_KEY", raising=False)
    monkeypatch.setenv("PMG_CONFIG_FILE", str(tmp_path / "missing.yaml"))
    with srv_vcr.use_cassette("srv_chain_gan.yaml", allow_playback_repeats=True):
        res = call("search_structures", {"formula": "GaN", "databases": ["mp", "optimade-alexandria-pbe"], "limit": 2})
    mp_row = next(s for s in res["sources"] if s["database"] == "mp")
    assert mp_row["status"] == "missing_key" and "MP_API_KEY" in mp_row["message"]
    assert res["status"] == "partial" and res["count"] >= 1
    with pytest.raises(ToolError, match="MP_API_KEY"):
        call("get_record", {"record_id": "mp:mp-149"})
    # 默认组合不含 mp，并在 notes 里说明
    chosen, notes = server._expand_databases(None)
    assert "mp" not in chosen and any("MP_API_KEY" in n for n in notes)


def test_search_molecules_tool_pubchem(data_dir):
    vcr_old = make_vcr()
    with vcr_old.use_cassette("pubchem_caffeine.yaml"):
        res = call("search_molecules", {"query": "caffeine", "limit": 3})
    assert res["status"] == "ok" and res["results"][0]["record_id"] == "pubchem:2519"
    assert not res["results"][0]["has_energy"]


def test_unknown_database_and_empty_query(data_dir):
    with pytest.raises(ToolError, match="未知数据库"):
        call("search_structures", {"elements": ["Si"], "databases": ["optimade-nope"]})
    with pytest.raises(ToolError, match="formula 或 elements"):
        call("search_structures", {})


def test_slow_source_times_out_without_blocking_others(monkeypatch):
    monkeypatch.setattr(server, "source_timeout_s", lambda: 0.3)
    t0 = time.monotonic()
    out = server._run_sources({"slow": lambda: time.sleep(2) or [], "fast": lambda: [1]})
    assert time.monotonic() - t0 < 1.5
    assert out["slow"][0] == "timeout" and "CHEMDB_SOURCE_TIMEOUT" in out["slow"][1]
    assert out["fast"] == ("ok", [1])


def test_export_path_must_stay_in_data_dir(data_dir, tmp_path_factory):
    outside = tmp_path_factory.mktemp("outside") / "x.extxyz"
    with pytest.raises(ValueError, match="数据目录"):
        server._export_path(str(outside))
    with pytest.raises(ValueError, match="数据目录"):
        server._export_path("../../escape.extxyz")
    assert server._export_path("sub/a.extxyz") == (data_dir / "exports" / "sub" / "a.extxyz").resolve()
    with pytest.raises(ToolError, match="二选一"):
        call("export_training_set", {"record_ids": ["x:1"], "dataset": "d"})


def test_export_local_dataset_and_find_local(data_dir):
    from test_local_catalog_net_cache import rec, write

    write(data_dir, 0, [rec(0), rec(2)])
    out = call("export_training_set", {"dataset": "SPICE T", "path": "spice.extxyz"})
    assert out["n_records"] == 2
    frames = read(out["path"], index=":")
    assert [f.info["record_id"] for f in frames] == ["qcarchive-ml:1000", "qcarchive-ml:1002"]
    got = call("get_record", {"record_id": "qcarchive-ml:1002"})
    assert got["origin"] == "local"
    st = call("catalog_status", {})
    assert st["local_catalog"]["n_records"] == 2


def test_empty_results_are_explained():
    out = server._report({"optimade-cod": ("ok", []), "nomad": ("ok", [])}, [])
    assert out["status"] == "ok" and out["count"] == 0
    assert any("没有匹配结果" in n for n in out["notes"])


def test_shard_size_gate_then_download(data_dir, monkeypatch):
    """估计超过上限时只返回估计值；confirm=true 才下载并登记到本地目录。"""
    from types import SimpleNamespace

    from test_local_catalog_net_cache import rec

    from chemdb_agent.adapters import qcarchive

    ds = SimpleNamespace(id=9, name="SPICE T", entry_names=[f"e{i}" for i in range(5)])
    monkeypatch.setattr(qcarchive, "get_dataset", lambda server_, dataset: ds)
    monkeypatch.setattr(qcarchive, "check_specification", lambda d, s: {"program": "psi4", "driver": "gradient", "method": "wb97m-d3bj", "basis": "def2-tzvppd"})
    monkeypatch.setattr(qcarchive, "iterate_records", lambda server_, d, s, names: ((n, rec(int(n[1:]))) for n in names))
    monkeypatch.setattr(server, "SHARD_CONFIRM_BYTES", 100)
    args = {"dataset": "9", "specification": "wb97m-d3bj/def2-tzvppd", "start": 1, "count": 3}
    gate = call("fetch_dataset_shard", args)
    assert gate["status"] == "needs_confirmation" and gate["entries"] == 3 and gate["estimated_bytes"] > 100
    assert call("catalog_status", {})["local_catalog"]["n_records"] == 0
    done = call("fetch_dataset_shard", {**args, "confirm": True})
    assert done["status"] == "ok" and done["n_records"] == 3 and done["license"] == "CC0-1.0"
    assert done["file"].endswith("0000001-0000003.jsonl")
    with pytest.raises(ToolError, match="超出范围"):
        call("fetch_dataset_shard", {**args, "start": 99})


def test_remember_batches_sqlite_writes_and_skips_empty(data_dir, monkeypatch):
    from test_local_catalog_net_cache import rec

    from chemdb_agent.cache import Cache

    connects = 0
    orig_connect = Cache._connect

    def counting_connect(self):
        nonlocal connects
        connects += 1
        return orig_connect(self)

    monkeypatch.setattr(Cache, "_connect", counting_connect)

    server._remember([])
    assert connects == 0
    assert not (data_dir / "cache.sqlite").exists()

    records = [rec(i) for i in range(10)]
    server._remember(records)
    assert connects == 1
    assert server._cache().stats()["entries"] == 10


def test_export_training_set_batches_reads_mixed_sources_and_edge_cases(data_dir, monkeypatch):
    from test_local_catalog_net_cache import rec, write

    from chemdb_agent.cache import Cache

    r0, r1, r2, r3, r4 = (rec(i) for i in range(5))
    # r0 and r3 in cache; r1 in local shard; r2 and r4 fetched via network
    server._remember([r0, r3])
    write(data_dir, 0, [r1])

    network_records = {r2.record_id: r2, r4.record_id: r4}
    fetched_ids = []

    def fake_fetch(record_id: str):
        fetched_ids.append(record_id)
        if record_id not in network_records:
            raise ValueError(f"missing {record_id}")
        return network_records[record_id]

    monkeypatch.setattr(server, "_fetch_record", fake_fetch)

    connects = 0
    orig_connect = Cache._connect

    def counting_connect(self):
        nonlocal connects
        connects += 1
        return orig_connect(self)

    monkeypatch.setattr(Cache, "_connect", counting_connect)

    # Mix cache hits, local shard hit, network misses, and whitespace duplicates
    out = call(
        "export_training_set",
        {
            "record_ids": [
                f"  {r2.record_id} ",
                r0.record_id,
                r1.record_id,
                r0.record_id,
                r4.record_id,
                f" {r3.record_id}",
                r2.record_id,
            ],
            "path": "mixed_order.extxyz",
        },
    )
    assert out["status"] == "ok" and out["n_records"] == 5
    frames = read(out["path"], index=":")
    assert [f.info["record_id"] for f in frames] == [
        r2.record_id,
        r0.record_id,
        r1.record_id,
        r4.record_id,
        r3.record_id,
    ]
    assert set(fetched_ids) == {r2.record_id, r4.record_id}
    # 1 connection for get_many + 1 connection for batched _remember of network misses
    assert connects == 2

    # Second export of cached records (r0, r2, r3, r4) uses only 1 SQLite connection and no network
    connects = 0
    fetched_ids.clear()
    out2 = call(
        "export_training_set",
        {"record_ids": [r4.record_id, r0.record_id, r2.record_id, r3.record_id], "path": "cached_only.extxyz"},
    )
    assert out2["n_records"] == 4
    assert [f.info["record_id"] for f in read(out2["path"], index=":")] == [
        r4.record_id,
        r0.record_id,
        r2.record_id,
        r3.record_id,
    ]
    assert fetched_ids == []
    assert connects == 1

    # CHEMDB_CACHE_TTL=0 skips cache read connection, falls back to local/network without dropping records
    monkeypatch.setenv("CHEMDB_CACHE_TTL", "0")
    connects = 0
    fetched_ids.clear()
    out3 = call(
        "export_training_set",
        {"record_ids": [r1.record_id, r2.record_id], "path": "ttl_zero.extxyz"},
    )
    assert out3["n_records"] == 2
    assert [f.info["record_id"] for f in read(out3["path"], index=":")] == [r1.record_id, r2.record_id]
    assert fetched_ids == [r2.record_id]
    # 0 connections for get_many (TTL=0), 1 connection for _remember([r2])
    assert connects == 1

    # Failed fetch raises ToolError
    with pytest.raises(ToolError, match="missing qcarchive-ml:9999"):
        call("export_training_set", {"record_ids": [r1.record_id, "qcarchive-ml:9999"], "path": "fail.extxyz"})


def test_export_training_set_batches_local_catalog_lookups(data_dir, monkeypatch):
    import builtins
    from pathlib import Path

    from test_local_catalog_net_cache import rec, write

    from chemdb_agent.adapters import local_catalog

    recs = [rec(i) for i in range(8)]
    # r0 in cache; r1..r3 in shard 0; r4..r6 in shard 1; r7 fetched via network
    server._remember([recs[0]])
    m0 = write(data_dir, 0, recs[1:4])
    m1 = write(data_dir, 4, recs[4:7])
    shard0 = (data_dir / m0["file"]).resolve()
    shard1 = (data_dir / m1["file"]).resolve()

    fetched_ids = []

    def fake_fetch(record_id: str):
        fetched_ids.append(record_id)
        if record_id == recs[7].record_id:
            return recs[7]
        raise ValueError(f"unexpected fetch {record_id}")

    monkeypatch.setattr(server, "_fetch_record", fake_fetch)

    def forbid_single_get(*args, **kwargs):
        raise AssertionError("local_catalog.get should not be called by _load_records")

    monkeypatch.setattr(local_catalog, "get", forbid_single_get)

    get_many_calls = 0
    orig_get_many = local_catalog.get_many

    def counting_get_many(root, record_ids):
        nonlocal get_many_calls
        get_many_calls += 1
        return orig_get_many(root, record_ids)

    monkeypatch.setattr(local_catalog, "get_many", counting_get_many)

    catalog_connects = 0
    orig_connect = local_catalog._connect

    def counting_connect(root):
        nonlocal catalog_connects
        catalog_connects += 1
        return orig_connect(root)

    monkeypatch.setattr(local_catalog, "_connect", counting_connect)

    shard_opens: dict[Path, int] = {}
    orig_open = builtins.open

    def counting_open(file, *args, **kwargs):
        f = orig_open(file, *args, **kwargs)
        try:
            resolved = Path(file).resolve()
        except TypeError:
            return f
        if resolved in (shard0, shard1):
            shard_opens[resolved] = shard_opens.get(resolved, 0) + 1
        return f

    monkeypatch.setattr(builtins, "open", counting_open)

    # export_training_set across cache, 2 local shards, network, duplicates, and whitespace
    out = call(
        "export_training_set",
        {
            "record_ids": [
                f"  {recs[6].record_id} ",
                recs[0].record_id,
                recs[3].record_id,
                recs[1].record_id,
                recs[6].record_id,
                recs[4].record_id,
                recs[7].record_id,
            ],
            "path": "batched_local.extxyz",
        },
    )
    assert out["status"] == "ok" and out["n_records"] == 6
    frames = read(out["path"], index=":")
    assert [f.info["record_id"] for f in frames] == [
        recs[6].record_id,
        recs[0].record_id,
        recs[3].record_id,
        recs[1].record_id,
        recs[4].record_id,
        recs[7].record_id,
    ]
    assert fetched_ids == [recs[7].record_id]
    assert get_many_calls == 1
    assert catalog_connects == 1
    assert shard_opens == {shard0: 1, shard1: 1}

    # Direct _load_records with all-cached IDs skips local_catalog completely
    get_many_calls = 0
    catalog_connects = 0
    shard_opens.clear()
    loaded_cached = server._load_records([recs[0].record_id, recs[7].record_id])
    assert [r.record_id for r in loaded_cached] == [recs[0].record_id, recs[7].record_id]
    assert get_many_calls == 0
    assert catalog_connects == 0
    assert shard_opens == {}

    # Direct _load_records with multiple uncached local IDs opens SQLite and each shard once
    loaded_local = server._load_records([recs[5].record_id, recs[2].record_id, recs[1].record_id, recs[4].record_id])
    assert [r.record_id for r in loaded_local] == [
        recs[5].record_id,
        recs[2].record_id,
        recs[1].record_id,
        recs[4].record_id,
    ]
    assert get_many_calls == 1
    assert catalog_connects == 1
    assert shard_opens == {shard0: 1, shard1: 1}

