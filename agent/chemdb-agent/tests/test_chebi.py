"""ChEBI 适配器（录制回放）。"""

import pytest
from conftest import make_vcr

from chemdb_agent.adapters import chebi

chebi_vcr = make_vcr()


def test_chebi_get_aspirin():
    with chebi_vcr.use_cassette("chebi_15365.yaml"):
        rec = chebi.get_record("CHEBI:15365")
    assert rec.record_id == "chebi:15365"
    assert rec.extras["molecular_formula"] == "C9H8O4"
    assert rec.extras["inchikey"] == "BSYNRYMUTXBXSQ-UHFFFAOYSA-N"
    assert len(rec.atoms) == 13 and rec.extras["heavy_atoms_only"]
    assert rec.charge == 0 and rec.multiplicity == 1 and rec.energy is None
    assert rec.license == "CC-BY-4.0"


def test_chebi_search_by_name():
    with chebi_vcr.use_cassette("chebi_search_caffeine.yaml"):
        recs = chebi.search_molecules("caffeine", by="name", limit=2)
    assert recs and all(r.record_id.startswith("chebi:") for r in recs)
    assert any(r.extras["molecular_formula"] == "C8H10N4O2" for r in recs)


def test_chebi_bad_args():
    with pytest.raises(ValueError, match="SMILES"):
        chebi.search_molecules("CCO", by="smiles")
    with pytest.raises(ValueError, match="ChEBI ID"):
        chebi.get_record("aspirin")


_MINIMAL_MOLFILE = (
    "\n     RDKit          2D\n\n"
    "  2  1  0  0  0  0  0  0  0  0999 V2000\n"
    "    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n"
    "    1.2000    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n"
    "  1  2  2  0\n"
    "M  END\n"
)


def test_chebi_search_reuses_metadata_skips_structureless_preserves_order_and_throttles(monkeypatch):
    import json
    import threading
    import time
    from urllib.parse import urlsplit

    from chemdb_agent import net

    monkeypatch.setattr(chebi, "REQUEST_INTERVAL_S", 0.05)
    net._next_slot.clear()

    hits = [
        {
            "_source": {
                "chebi_accession": "CHEBI:101",
                "name": "formate",
                "formula": "CHO2",
                "smiles": "O=C[O-]",
                "inchikey": "KEY-101",
                "stars": 3,
                "charge": -1,
                "default_structure": 9001,
            }
        },
        {
            "_source": {
                "chebi_accession": "CHEBI:102",
                "name": "generic class",
                "formula": None,
                "smiles": None,
                "inchikey": None,
                "stars": 3,
                "charge": None,
                "default_structure": None,
            }
        },
        {
            "_source": {
                "chebi_accession": "CHEBI:103",
                "name": "missing molfile",
                "formula": "CO",
                "smiles": "C=O",
                "inchikey": "KEY-103",
                "stars": 2,
                "charge": 0,
                "default_structure": 9003,
            }
        },
        {
            "_source": {
                "chebi_accession": "CHEBI:104",
                "name": "bad molfile",
                "formula": "CO",
                "smiles": "C=O",
                "inchikey": "KEY-104",
                "stars": 2,
                "charge": 0,
                "default_structure": 9004,
            }
        },
        {
            "_source": {
                "chebi_accession": "CHEBI:105",
                "name": "formaldehyde",
                "formula": "CH2O",
                "smiles": "C=O",
                "inchikey": "KEY-105",
                "stars": 3,
                "charge": None,
                "default_structure": 9005,
            }
        },
    ]

    lock = threading.Lock()
    requested_paths: list[str] = []
    request_timestamps: list[float] = []

    class FakeResp:
        def __init__(self, status_code: int, text: str):
            self.status_code = status_code
            self.text = text
            self.headers = {}

        def json(self):
            return json.loads(self.text)

    class FakeSession:
        def request(self, method, url, params=None, json=None, timeout=30):
            path = urlsplit(url).path
            now = time.monotonic()
            with lock:
                requested_paths.append(path)
                request_timestamps.append(now)
            if path.endswith("/es_search/"):
                return FakeResp(200, json_mod.dumps({"results": hits}))
            if path.endswith("/molfile/101/"):
                # Slower than 105 to prove original hit ordering is preserved under concurrent fetches.
                time.sleep(0.08)
                return FakeResp(200, _MINIMAL_MOLFILE)
            if path.endswith("/molfile/103/"):
                return FakeResp(404, "not found")
            if path.endswith("/molfile/104/"):
                return FakeResp(200, "NOT A VALID MOLFILE")
            if path.endswith("/molfile/105/"):
                return FakeResp(200, _MINIMAL_MOLFILE)
            raise AssertionError(f"Unexpected request path: {path}")

    json_mod = json
    fake_sess = FakeSession()
    monkeypatch.setattr(net, "session", lambda: fake_sess)

    recs = chebi.search_molecules("test", by="name", limit=5)

    assert not any("/compound/" in p for p in requested_paths)
    assert not any(p.endswith("/molfile/102/") for p in requested_paths)
    assert [r.record_id for r in recs] == ["chebi:101", "chebi:105"]

    r1, r2 = recs
    assert r1.charge == -1
    assert r1.extras["name"] == "formate"
    assert r1.extras["molecular_formula"] == "CHO2"
    assert r1.extras["smiles"] == "O=C[O-]"
    assert r1.extras["inchikey"] == "KEY-101"
    assert r1.extras["stars"] == 3
    assert r1.extras["heavy_atoms_only"] is True
    assert r1.extras["charge_basis"] == "ChEBI chemical_data.charge"

    assert r2.charge == 0
    assert r2.extras["name"] == "formaldehyde"
    assert r2.extras["charge_basis"] == "ChEBI 未给电荷，按中性记 0"

    request_timestamps.sort()
    gaps = [b - a for a, b in zip(request_timestamps, request_timestamps[1:])]
    assert all(g >= 0.04 for g in gaps), f"Expected >=0.04s spacing, got {gaps}"


def test_chebi_search_timeout_shuts_down_pool_cleanly(monkeypatch):
    import threading
    import time

    monkeypatch.setattr(chebi, "_source_timeout_s", lambda: 0.08)
    monkeypatch.setattr(chebi, "REQUEST_INTERVAL_S", 0.0)

    release = threading.Event()
    hits = [
        {
            "_source": {
                "chebi_accession": f"CHEBI:{200 + i}",
                "name": f"mol-{i}",
                "formula": "CO",
                "smiles": "C=O",
                "inchikey": f"KEY-{i}",
                "stars": 3,
                "charge": 0,
                "default_structure": 8000 + i,
            }
        }
        for i in range(6)
    ]

    def fake_get(path, params=None, *, as_json=True):
        if path == "/es_search/":
            return {"results": hits}
        release.wait(timeout=2.0)
        return _MINIMAL_MOLFILE

    monkeypatch.setattr(chebi, "_get", fake_get)

    t0 = time.monotonic()
    try:
        with pytest.raises(TimeoutError, match="CHEMDB_SOURCE_TIMEOUT"):
            chebi.search_molecules("slow", by="name", limit=6)
        assert time.monotonic() - t0 < 0.5
    finally:
        release.set()


def test_chebi_search_warms_server_cache_for_get_record(data_dir):
    import asyncio

    from chemdb_agent import server

    with chebi_vcr.use_cassette("chebi_search_caffeine.yaml"):
        res = asyncio.run(
            server.mcp.call_tool("search_molecules", {"query": "caffeine", "databases": ["chebi"], "limit": 2})
        ).structured_content
    assert res["status"] == "ok" and res["count"] == 2
    # Outside the cassette, get_record must be served from SQLite cache with zero network calls.
    got = asyncio.run(server.mcp.call_tool("get_record", {"record_id": "chebi:27732"})).structured_content
    assert got["status"] == "ok" and got["origin"] == "cache"
    extras = got["record"]["extras"]
    assert extras["name"] == "caffeine"
    assert extras["molecular_formula"] == "C8H10N4O2"
    assert extras["inchikey"] == "RYYVLZVUVIJVGH-UHFFFAOYSA-N"
    assert extras["stars"] == 3
    assert extras["charge_basis"] == "ChEBI chemical_data.charge"
    assert extras["heavy_atoms_only"] is True

