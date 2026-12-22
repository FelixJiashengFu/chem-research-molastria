"""MP + PubChem 适配器测试。首次运行联网录制 cassette，之后离线回放。

录制 MP cassette 需要 MP_API_KEY（放 .env）；回放不需要。
"""

import os

import vcr

from chemdb_agent.adapters import materials_project as mp
from chemdb_agent.adapters import pubchem

CASSETTE_DIR = "tests/cassettes"

mp_vcr = vcr.VCR(
    cassette_library_dir=CASSETTE_DIR,
    record_mode="once",
    filter_headers=["x-api-key", "X-API-KEY", "authorization"],
    filter_query_parameters=["api_key", "API_KEY", "token"],
)

pubchem_vcr = vcr.VCR(cassette_library_dir=CASSETTE_DIR, record_mode="once")

# 回放不需要真 key（请求头不参与匹配），但适配器没有 key 就不联网，所以回放时给一个 32 位占位串
API_KEY = os.environ.get("MP_API_KEY") or "0" * 32


def test_mp_get_record():
    with mp_vcr.use_cassette("mp_get_mp149.yaml"):
        rec = mp.get_record("mp-149", api_key=API_KEY)
    assert rec.record_id == "mp:mp-149"
    assert rec.is_periodic
    assert rec.extras["formula_pretty"] == "Si"
    assert rec.energy == 0.0  # 单质形成能
    assert rec.energy_type.value == "formation_per_atom"
    assert rec.energy_correction == "MP compatibility"
    assert rec.level_of_theory.method in ("PBE", "R2SCAN", "unknown")
    assert rec.mix_key  # 可产键


def test_mp_get_record_with_prefix():
    with mp_vcr.use_cassette("mp_get_mp149.yaml"):
        rec = mp.get_record("mp:mp-149", api_key=API_KEY)
    assert rec.record_id == "mp:mp-149"


def test_mp_search_formula_limit():
    with mp_vcr.use_cassette("mp_search_si.yaml"):
        recs = mp.search_structures(formula="Si", limit=3, api_key=API_KEY)
    assert 1 <= len(recs) <= 3
    assert all(r.record_id.startswith("mp:mp-") for r in recs)
    assert all(r.energy_type.value == "formation_per_atom" for r in recs)


def test_mp_search_chemsys_filter():
    with mp_vcr.use_cassette("mp_search_limno.yaml"):
        recs = mp.search_structures(chemsys="Li-Mn-O", energy_above_hull_max=0.025,
                                   limit=5, api_key=API_KEY)
    assert len(recs) >= 1
    assert all(r.extras["energy_above_hull"] <= 0.025 + 1e-9 for r in recs)


def test_mp_search_requires_query():
    try:
        mp.search_structures(api_key=API_KEY)
    except ValueError as e:
        assert "formula" in str(e)
    else:
        raise AssertionError("expected ValueError")


def test_mp_unknown_id():
    with mp_vcr.use_cassette("mp_get_unknown.yaml"):
        try:
            mp.get_record("mp-999999999", api_key=API_KEY)
        except KeyError as e:
            assert "mp-999999999" in str(e)
        else:
            raise AssertionError("expected KeyError")


def test_pubchem_search_name():
    with pubchem_vcr.use_cassette("pubchem_caffeine.yaml"):
        recs = pubchem.search_molecules("caffeine", by="name", limit=3)
    assert len(recs) >= 1
    rec = recs[0]
    assert rec.record_id == "pubchem:2519"
    assert rec.extras["molecular_formula"] == "C8H10N4O2"
    assert rec.charge == 0 and rec.multiplicity == 1
    assert rec.energy is None  # PubChem 不给能量
    assert not rec.is_periodic


def test_pubchem_search_smiles():
    with pubchem_vcr.use_cassette("pubchem_ethanol.yaml"):
        recs = pubchem.search_molecules("CCO", by="smiles")
    assert recs[0].extras["molecular_formula"] == "C2H6O"


def test_pubchem_search_inchikey():
    with pubchem_vcr.use_cassette("pubchem_aspirin_key.yaml"):
        recs = pubchem.search_molecules("BSYNRYMUTXBXSQ-UHFFFAOYSA-N", by="inchikey")
    assert recs[0].record_id == "pubchem:2244"


def test_pubchem_get_record():
    with pubchem_vcr.use_cassette("pubchem_2244.yaml"):
        rec = pubchem.get_record("2244")
    assert rec.extras["molecular_formula"] == "C9H8O4"


def test_pubchem_not_found():
    with pubchem_vcr.use_cassette("pubchem_notfound.yaml"):
        try:
            pubchem.search_molecules("zzzz-not-a-real-molecule-xyz", by="name")
        except ValueError as e:
            assert "找不到" in str(e)
        else:
            raise AssertionError("expected ValueError")


def test_pubchem_bad_namespace():
    try:
        pubchem.search_molecules("CCO", by="formula")
    except ValueError as e:
        assert "name、smiles、inchikey" in str(e)
    else:
        raise AssertionError("expected ValueError")


def test_mp_without_key_is_a_clear_error_not_a_crash(monkeypatch, tmp_path):
    from chemdb_agent.net import MissingKeyError

    monkeypatch.delenv("MP_API_KEY", raising=False)
    monkeypatch.delenv("PMG_MAPI_KEY", raising=False)
    monkeypatch.delenv("MAPI_KEY", raising=False)
    monkeypatch.setenv("PMG_CONFIG_FILE", str(tmp_path / "missing.yaml"))
    try:
        mp.get_record("mp-149")
    except MissingKeyError as e:
        assert "MP_API_KEY" in str(e) and "optimade-mp" in str(e)
    else:
        raise AssertionError("expected MissingKeyError")
    try:
        mp.search_structures(formula="Si")
    except MissingKeyError:
        pass
    else:
        raise AssertionError("expected MissingKeyError")


def test_pubchem_search_batches_properties_once_for_multiple_compounds(monkeypatch):
    from types import SimpleNamespace

    import pubchempy as pcp

    from chemdb_agent import net

    monkeypatch.setattr(pubchem, "_MIN_INTERVAL_S", 0.0)
    net._next_slot.clear()

    def make_compound(cid: int, formula: str):
        return SimpleNamespace(
            cid=cid,
            atoms=[
                SimpleNamespace(element="C", x=0.0, y=0.0, z=0.0),
                SimpleNamespace(element="O", x=1.2, y=0.0, z=0.0),
            ],
            coordinate_type="3d",
            charge=0,
            molecular_formula=formula,
            iupac_name=f"fallback-{cid}",
            smiles="C=O",
            inchikey=f"FALLBACK-{cid}",
        )

    all_compounds = [make_compound(101 + i, f"C{i + 1}O") for i in range(5)]
    prop_calls = []

    monkeypatch.setattr(pcp, "get_compounds", lambda q, ns, record_type="2d": all_compounds)

    def fake_get_properties(fields, identifier, namespace="cid"):
        prop_calls.append((list(fields), identifier, namespace))
        # Return out-of-order rows and omit CID 102 to verify CID indexing and fallback without extra calls.
        return [
            {
                "CID": 103,
                "MolecularFormula": "C3O",
                "Charge": -1,
                "IUPACName": "name-103",
                "InChIKey": "KEY-103",
                "ConnectivitySMILES": "CCC=O",
            },
            {
                "CID": 101,
                "MolecularFormula": "CO",
                "Charge": 1,
                "IUPACName": "name-101",
                "InChIKey": "KEY-101",
                "ConnectivitySMILES": "C=O",
            },
        ]

    monkeypatch.setattr(pcp, "get_properties", fake_get_properties)

    recs = pubchem.search_molecules("test", by="name", limit=3)
    assert len(prop_calls) == 1
    assert prop_calls[0][1] == [101, 102, 103]
    assert prop_calls[0][2] == "cid"
    assert [r.record_id for r in recs] == ["pubchem:101", "pubchem:102", "pubchem:103"]
    assert recs[0].charge == 1 and recs[0].extras["iupac_name"] == "name-101" and recs[0].extras["inchikey"] == "KEY-101"
    assert recs[1].charge == 0 and recs[1].extras["iupac_name"] == "fallback-102" and recs[1].extras["molecular_formula"] == "C2O"
    assert recs[2].charge == -1 and recs[2].extras["smiles"] == "CCC=O"


def test_pubchem_throttle_is_thread_safe(monkeypatch):
    import threading
    import time

    from chemdb_agent import net

    monkeypatch.setattr(pubchem, "_MIN_INTERVAL_S", 0.05)
    net._next_slot.clear()

    timestamps: list[float] = []
    lock = threading.Lock()
    barrier = threading.Barrier(4)

    def worker():
        barrier.wait()
        pubchem._throttle()
        with lock:
            timestamps.append(time.monotonic())

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    timestamps.sort()
    assert len(timestamps) == 4
    gaps = [b - a for a, b in zip(timestamps, timestamps[1:])]
    assert all(g >= 0.04 for g in gaps), f"Expected >=0.04s spacing, got {gaps}"



def test_mp_real_structure_and_task_mapping():
    import pytest

    with mp_vcr.use_cassette("mp_get_mp149.yaml"):
        rec = mp.get_record("mp-aaaaaaft", api_key=API_KEY)
    a = rec.atoms
    assert rec.record_id == "mp:mp-149"
    assert a.get_chemical_symbols() == ["Si", "Si"]
    assert a.get_volume() == pytest.approx(40.32952685, abs=1e-6)
    assert list(a.positions[0]) == pytest.approx([3.8891685, 2.7500585, 6.7362365], abs=1e-7)
    assert rec.energy_unit == "eV/atom" and rec.raw_units["energy"] == "eV/atom"
    with mp_vcr.use_cassette("mp_search_si.yaml"):
        recs = mp.search_structures(formula="Si2", limit=3, api_key=API_KEY)
    assert [r.level_of_theory.method for r in recs] == ["R2SCAN", "PBE", "R2SCAN"]
    with mp_vcr.use_cassette("mp_search_limno.yaml"):
        compounds = mp.search_structures(chemsys="Li-Mn-O", energy_above_hull_max=.025, limit=5, api_key=API_KEY)
    assert [r.level_of_theory.method for r in compounds] == ["PBE+U", "PBE+U", "PBE+U", "R2SCAN", "R2SCAN"]


def test_mp_refuses_invalid_geometry_or_aliases():
    import pytest

    for bad in ("", "mp-", "mp-1,mp-2", "mp-ab3", "mp-1/2", "mvc-1"):
        with pytest.raises(ValueError):
            mp._id(bad)
    lattice = {"matrix": [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}
    for site in ({"species": [{"element": "O", "occu": .5}], "abc": [0, 0, 0]},
                 {"species": [{"element": "O"}], "abc": [0, float("nan"), 0]},
                 {"species": [{"element": "Xx"}], "abc": [0, 0, 0]}):
        with pytest.raises(ValueError):
            mp._atoms({"lattice": lattice, "sites": [site]})
    assert mp._task_id({"origins": [{"name": "structure", "task_id": 10}, {"name": "energy", "task_id": 90}]}) == "90"


def test_mp_credentials_scoped_and_redacted(monkeypatch, tmp_path):
    import pytest
    import requests
    from chemdb_agent import net

    config = tmp_path / ".pmgrc.yaml"
    config.write_text("PMG_MAPI_KEY: fake-config-value\n", encoding="utf-8")
    for key in ("MP_API_KEY", "PMG_MAPI_KEY", "MAPI_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("PMG_CONFIG_FILE", str(config))
    assert mp.configured_key() == "fake-config-value"
    monkeypatch.setenv("MP_API_KEY", "env-only")
    assert mp.configured_key() == "env-only"
    assert mp.configured_key("request-only") == "request-only"

    calls = []
    def fake(method, url, **opts):
        calls.append((url, opts))
        response = requests.Response()
        response.status_code = 302
        response._content = b'{"detail":"request-only"}'
        return response

    monkeypatch.setattr(net.session(), "request", fake)
    with pytest.raises(net.SourceError, match="HTTP 302") as exc:
        mp.get_record("mp-149", api_key="request-only")
    assert "request-only" not in str(exc.value)
    assert len(calls) == 1 and calls[0][0] == "https://api.materialsproject.org/materials/summary/"
    assert calls[0][1]["headers"] == {"X-API-KEY": "request-only"}
    assert calls[0][1]["allow_redirects"] is False
    assert "X-API-KEY" not in net.session().headers
