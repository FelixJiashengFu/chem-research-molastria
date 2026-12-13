"""find_qm_data 并发扫描、record_count 复用、SQLite 缓存与超时验证。"""

from __future__ import annotations

import asyncio
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from chemdb_agent import server
from chemdb_agent.adapters import qcarchive


def call(name, args):
    return asyncio.run(server.mcp.call_tool(name, args)).structured_content


class _FakePortalClient:
    """模拟 PortalClient：按次统计 HTTP 请求并休眠固定 RTT。"""

    def __init__(
        self,
        datasets: list[dict],
        *,
        http_delay_s: float = 0.05,
        per_id_delay: dict[int, float] | None = None,
    ) -> None:
        self._datasets = datasets
        self._by_id = {d["id"]: d for d in datasets}
        self._http_delay_s = http_delay_s
        self._per_id_delay = per_id_delay or {}
        self._lock = threading.Lock()
        self.counts = {
            "total": 0,
            "list_datasets": 0,
            "get_dataset": 0,
            "specifications": 0,
            "record_count": 0,
        }
        self.fetched_ids: list[int] = []

    def _http(self, kind: str, n: int = 1, extra_delay: float = 0.0) -> None:
        delay = self._http_delay_s * n + extra_delay
        if delay > 0:
            time.sleep(delay)
        with self._lock:
            self.counts[kind] += n
            self.counts["total"] += n

    def reset_counts(self) -> None:
        with self._lock:
            for k in self.counts:
                self.counts[k] = 0
            self.fetched_ids.clear()

    def list_datasets(self) -> list[dict]:
        self._http("list_datasets", 1)
        return [
            {
                "id": d["id"],
                "dataset_type": "singlepoint",
                "dataset_name": d["name"],
                "record_count": d["record_count"],
            }
            for d in self._datasets
        ]

    def get_dataset_by_id(self, ds_id: int):
        extra = self._per_id_delay.get(ds_id, 0.0)
        # 真实 qcportal get_dataset_by_id 发 2 次 HTTP 请求（基本信息 + 类型详情）
        self._http("get_dataset", 2, extra_delay=extra)
        with self._lock:
            self.fetched_ids.append(ds_id)
        d = self._by_id[ds_id]
        return _FakeDataset(self, d)


class _FakeDataset:
    def __init__(self, client: _FakePortalClient, data: dict) -> None:
        self._client = client
        self.id = data["id"]
        self.name = data["name"]
        self.dataset_type = "singlepoint"
        self.description = data.get("description", f"Synthetic dataset {self.id}")
        self.extras = data.get("extras", {"elements": ["C", "H", "O"]})
        self._record_count = data["record_count"]
        self._specs = data["specs"]

    @property
    def record_count(self) -> int:
        self._client._http("record_count", 1)
        return self._record_count

    @property
    def specifications(self) -> dict:
        self._client._http("specifications", 1)
        return self._specs


def _make_spec(method: str, basis: str, program: str = "psi4", driver: str = "gradient"):
    return SimpleNamespace(
        specification=SimpleNamespace(program=program, driver=driver, method=method, basis=basis)
    )


def _synthetic_datasets(n: int = 40, *, matching_indices: set[int] | None = None) -> list[dict]:
    matching = set() if matching_indices is None else matching_indices
    out = []
    for i in range(n):
        ds_id = 1000 + i
        if i in matching:
            specs = {
                "spec_1": _make_spec("wb97m-d3bj", "def2-tzvppd"),
                "spec_2": _make_spec("b3lyp", "def2-svp"),
            }
        else:
            specs = {"spec_1": _make_spec("pbe", "def2-svp")}
        out.append(
            {
                "id": ds_id,
                "name": f"SPICE Synthetic Dataset {i:02d}",
                "record_count": 500 + i,
                "extras": {"elements": ["C", "H", "O", "N"]},
                "specs": specs,
            }
        )
    return out


def test_benchmark_cold_vs_baseline_and_warm_cache(data_dir, monkeypatch):
    """40 候选基准：顺序基线 161 次（~8.05s） vs 并发冷缓存 <=121 次（<1.5s, 0 record_count） vs 热缓存 0 次（<50ms）。"""
    datasets = _synthetic_datasets(40, matching_indices={35, 36, 37, 38, 39})
    fake_client = _FakePortalClient(datasets, http_delay_s=0.05)
    monkeypatch.setattr(qcarchive, "client", lambda server_: fake_client)

    # 1. 基线顺序路径：list_datasets + 40 x (get_dataset + dataset_summary 不传 record_count)
    t0 = time.monotonic()
    cands = qcarchive.list_datasets("ml", "spice")
    for d in cands[:40]:
        ds = qcarchive.get_dataset("ml", d["dataset_id"])
        qcarchive.dataset_summary("ml", ds)
    baseline_elapsed = time.monotonic() - t0
    baseline_calls = fake_client.counts["total"]
    assert baseline_calls == 161
    assert fake_client.counts["record_count"] == 40
    assert baseline_elapsed >= 7.5

    # 2. 冷缓存并发路径：find_qm_data 复用 record_count 并按波并发拉取
    fake_client.reset_counts()
    t1 = time.monotonic()
    cold_res = call(
        "find_qm_data",
        {"query": "spice", "method": "wb97m-d3bj", "basis": "def2-tzvppd", "server": "ml", "limit": 5},
    )
    cold_elapsed = time.monotonic() - t1
    assert cold_res["status"] == "ok"
    assert cold_res["server"] == "ml"
    assert cold_res["candidates"] == 40
    assert cold_res["scanned"] == 40
    assert [d["dataset_id"] for d in cold_res["datasets"]] == [1035, 1036, 1037, 1038, 1039]
    assert [d["record_count"] for d in cold_res["datasets"]] == [535, 536, 537, 538, 539]
    assert fake_client.counts["record_count"] == 0
    assert fake_client.counts["total"] <= 121
    assert cold_elapsed < 1.5
    assert baseline_elapsed / cold_elapsed > 5.0

    # 3. 热缓存重复查询：0 远程请求且 < 50 ms
    fake_client.reset_counts()
    t2 = time.monotonic()
    warm_res = call(
        "find_qm_data",
        {"query": "spice", "method": "wb97m-d3bj", "basis": "def2-tzvppd", "server": "ml", "limit": 5},
    )
    warm_elapsed = time.monotonic() - t2
    assert warm_res == cold_res
    assert fake_client.counts["total"] == 0
    assert warm_elapsed < 0.05

    # 4. 热缓存下更换筛选条件（method/basis/elements）：仍为 0 远程请求，且未丢失其他规格
    fake_client.reset_counts()
    t3 = time.monotonic()
    refined_res = call(
        "find_qm_data",
        {"query": "spice", "method": "b3lyp", "basis": "def2-svp", "elements": ["C", "H"], "server": "ml", "limit": 5},
    )
    refined_elapsed = time.monotonic() - t3
    assert refined_res["status"] == "ok"
    assert [d["dataset_id"] for d in refined_res["datasets"]] == [1035, 1036, 1037, 1038, 1039]
    assert fake_client.counts["total"] == 0
    assert refined_elapsed < 0.05

    # 5. CHEMDB_CACHE_TTL=0 绕过缓存，重新拉取且仍不调用 record_count
    monkeypatch.setenv("CHEMDB_CACHE_TTL", "0")
    fake_client.reset_counts()
    bypass_res = call(
        "find_qm_data",
        {"query": "spice", "method": "wb97m-d3bj", "basis": "def2-tzvppd", "server": "ml", "limit": 5},
    )
    assert bypass_res["status"] == "ok"
    assert [d["dataset_id"] for d in bypass_res["datasets"]] == [1035, 1036, 1037, 1038, 1039]
    assert fake_client.counts["total"] == 121
    assert fake_client.counts["record_count"] == 0


def test_deterministic_order_and_early_stop_first_wave(data_dir, monkeypatch):
    """第一波即凑满 limit=5：保持原始候选顺序，不拉取后续波次。"""
    datasets = _synthetic_datasets(40, matching_indices={0, 1, 2, 3, 4, 5, 6, 7})
    # 故意让前面的候选比后面的慢，确保波内乱序完成时输出仍按原顺序
    per_id_delay = {1000: 0.06, 1001: 0.04, 1002: 0.03, 1003: 0.01, 1004: 0.0, 1005: 0.0}
    fake_client = _FakePortalClient(datasets, http_delay_s=0.005, per_id_delay=per_id_delay)
    monkeypatch.setattr(qcarchive, "client", lambda server_: fake_client)

    res = call(
        "find_qm_data",
        {"query": "spice", "method": "wb97m-d3bj", "basis": "def2-tzvppd", "server": "ml", "limit": 5},
    )
    assert res["status"] == "ok"
    assert res["candidates"] == 40
    assert res["scanned"] == 5
    assert [d["dataset_id"] for d in res["datasets"]] == [1000, 1001, 1002, 1003, 1004]
    assert fake_client.counts["record_count"] == 0
    # 只拉取了第一波（最多 6 个），未触碰第 2 波及以后
    assert len(fake_client.fetched_ids) <= server.QCA_SCAN_WORKERS
    assert all(ds_id < 1006 for ds_id in fake_client.fetched_ids)


def test_find_qm_data_timeout_cancels_and_does_not_leak_threads(data_dir, monkeypatch):
    """超时后立即返回标准 error 载荷，不挂起也不泄漏扫描工作线程。"""
    datasets = _synthetic_datasets(20, matching_indices={0})
    fake_client = _FakePortalClient(datasets, http_delay_s=0.005, per_id_delay={1000 + i: 0.8 for i in range(20)})
    monkeypatch.setattr(qcarchive, "client", lambda server_: fake_client)
    monkeypatch.setattr(server, "source_timeout_s", lambda: 0.25)

    t0 = time.monotonic()
    res = call("find_qm_data", {"query": "spice", "server": "ml", "limit": 5})
    elapsed = time.monotonic() - t0

    assert res["status"] == "error"
    assert res["datasets"] == []
    assert "local" in res
    assert "CHEMDB_SOURCE_TIMEOUT" in res["message"]
    assert elapsed < 0.7

    # 等模拟慢请求自然结束后，确认没有残留的 chemdb-qca-scan 线程
    deadline = time.monotonic() + 2.0
    while time.monotonic() < deadline:
        alive_scan_threads = [t for t in threading.enumerate() if t.name.startswith("chemdb-qca-scan")]
        if not alive_scan_threads:
            break
        time.sleep(0.05)
    assert [t for t in threading.enumerate() if t.name.startswith("chemdb-qca-scan")] == []


def test_dataset_summary_skips_record_count_when_supplied():
    """显式传入 record_count 时绝不访问 ds.record_count；未传时保持向后兼容。"""

    class _StrictDataset:
        id = 42
        name = "SPICE Water"
        description = "desc"
        extras = {"elements": ["H", "O"]}
        specifications = {"s1": _make_spec("wb97m-d3bj", "def2-tzvppd")}

        def __init__(self) -> None:
            self.record_count_accessed = False

        @property
        def record_count(self) -> int:
            self.record_count_accessed = True
            return 999

    ds = _StrictDataset()
    summ_supplied = qcarchive.dataset_summary("ml", ds, record_count=123)
    assert summ_supplied["record_count"] == 123
    assert ds.record_count_accessed is False

    summ_fallback = qcarchive.dataset_summary("ml", ds)
    assert summ_fallback["record_count"] == 999
    assert ds.record_count_accessed is True


def test_qcarchive_client_reuses_per_thread_instance(monkeypatch):
    """不同工作线程获取各自独立的 PortalClient，同一线程内复用同一实例。"""
    import qcportal

    created: list[object] = []
    create_lock = threading.Lock()

    class _DummyPortalClient:
        def __init__(self, url, show_motd=False):
            self.url = url
            self.thread_id = threading.get_ident()
            with create_lock:
                created.append(self)

    monkeypatch.setattr(qcportal, "PortalClient", _DummyPortalClient)

    def worker(_):
        c1 = qcarchive.client("ml")
        c2 = qcarchive.client("ml")
        assert c1 is c2
        return id(c1)

    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(worker, i) for i in range(4)]
        # 用 barrier 或稍微错开不太必要，直接检查每个线程的 client.thread_id 与创建数
        ids = [f.result() for f in futs]

    # 每个创建的客户端都只属于创建它的线程
    assert len(created) >= 1
    assert len(set(ids)) == len(created)
