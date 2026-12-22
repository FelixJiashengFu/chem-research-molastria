"""Exercise training labels and local-only checks through both Python and MCP."""
import asyncio
import json

import ase.db
import pytest
from ase import Atoms
from ase.io import read
from fastmcp.exceptions import ToolError

from chemdb_agent import export, server
from chemdb_agent.schema import EnergyType, LevelOfTheory, Source, UnifiedRecord


def example(index=1, *, kind=EnergyType.TOTAL, energy=-2., method="PBE", reverse=False, shift=0.):
    atoms = Atoms("LiF", positions=[[0., 0., 0.], [1.7 + shift, 0., 0.]], cell=[5., 5., 5.], pbc=True)
    return UnifiedRecord.from_atoms(
        atoms[::-1] if reverse else atoms, record_id=f"fixture:{index}",
        level_of_theory=LevelOfTheory(method=method), energy=energy, energy_type=kind,
        source=Source(database="fixture"), license="CC-BY-4.0",
    )


def call(**kwargs):
    return asyncio.run(server.mcp.call_tool("audit_training_set", kwargs)).structured_content


def test_audit_is_local_bounded_and_keeps_distinct_sources(data_dir, monkeypatch):
    def never(*args):
        pytest.fail("audit must not contact any database")
    monkeypatch.setattr(server, "_fetch_record", never)
    records = [example(), example(2, reverse=True), example(3, shift=.1, method="PBEsol"),
               example(4, kind=None, energy=None, shift=.2)]
    server._remember(records)
    report = call(record_ids=[r.record_id for r in records] + ["fixture:1", "missing:1"], sample_limit=1)
    assert report["status"] == "blocked" and not report["default_export_ready"]
    assert report["n_records"] == 4 and report["n_missing"] == 1
    assert report["missing_examples"] == ["missing:1"]
    assert report["n_without_energy"] == 1 and report["without_energy_examples"] == ["fixture:4"]
    assert report["n_groups"] == 2 and len(report["groups"]) == 1
    assert report["groups"][0]["n"] == 2
    assert report["n_repeated_geometries"] == 1 and report["repeated_geometries"] == [{"n": 2, "examples": ["fixture:1"]}]
    assert not (data_dir / "exports").exists()
    assert call(record_ids=["fixture:1"])["status"] == "ok"
    assert call(record_ids=["fixture:1", "fixture:2"])["status"] == "review"
    assert call(record_ids=["missing:2"])["n_records"] == 0
    with pytest.raises(ToolError, match="二选一"):
        call(dataset="a", record_ids=["fixture:1"])


def test_grouping_never_combines_different_target_semantics():
    a = example()
    b = example(2, kind=EnergyType.FORMATION_PER_ATOM)
    c = example(3, method="unknown")
    report = export.audit_training_set([a, b, c])
    assert len(report["groups"]) == 3
    assert report["n_unknown_method"] == 1
    assert {g["energy_unit"] for g in report["groups"]} == {"eV/atom", "eV"}
    assert report["n_repeated_geometries"] == 1
    assert report["status"] == "blocked"


@pytest.mark.parametrize("fmt, file", [("extxyz", "labels.extxyz"), ("ase_db", "labels.db")])
def test_formation_energy_is_not_total_energy(tmp_path, fmt, file):
    r = example(kind=EnergyType.FORMATION_PER_ATOM, energy=-1.23)
    path = tmp_path / file
    out = export.export_training_set([r], path, fmt)
    field = "formation_energy_per_atom"
    assert out["energy_fields"] == {field: "eV/atom"}
    m = json.loads((tmp_path / (file + ".manifest.json")).read_text())
    assert "energy" not in m["units"]
    assert m["records"][0]["energy_unit"] == "eV/atom"
    assert m["records"][0]["energy_field"] == field
    if fmt == "extxyz":
        a = read(path)
        assert a.info[field] == pytest.approx(-1.23)
        assert not a.calc or "energy" not in a.calc.results
    else:
        row = ase.db.connect(path).get(id=1)
        assert row.get("energy") is None
        assert row.get(field) == pytest.approx(-1.23)


@pytest.mark.parametrize("invalid", [float("nan"), float("inf"), -float("inf")])
def test_nonfinite_labels_rejected(invalid):
    with pytest.raises(ValueError):
        example(energy=invalid)


def test_export_pair_staging_and_rollback(tmp_path, monkeypatch):
    from pathlib import Path
    dest = tmp_path / "run.extxyz"
    meta = tmp_path / "run.extxyz.manifest.json"
    unrelated = tmp_path / "run.extxyz.tmp"
    unrelated.write_text("keep this", encoding="utf-8")
    export.export_training_set([example()], dest)
    before = (dest.read_bytes(), meta.read_bytes())
    replace = Path.replace

    def fail_manifest(self, other):
        if other == meta and self.name == meta.name:
            raise OSError("cannot publish manifest")
        return replace(self, other)

    monkeypatch.setattr(Path, "replace", fail_manifest)
    with pytest.raises(OSError, match="cannot publish manifest"):
        export.export_training_set([example(2)], dest, overwrite=True)
    assert (dest.read_bytes(), meta.read_bytes()) == before
    assert unrelated.read_text() == "keep this"
    assert not list(tmp_path.glob(".chemdb-export-*"))


def test_export_does_not_overwrite_symlinked_manifest(tmp_path):
    dest = tmp_path / "run.extxyz"
    meta = tmp_path / "run.extxyz.manifest.json"
    other = tmp_path / "notes"
    other.write_text("keep this", encoding="utf-8")
    try:
        meta.symlink_to(other)
    except OSError:
        pytest.skip("symlink creation unavailable")
    with pytest.raises(export.ExportError, match="普通文件"):
        export.export_training_set([example()], dest, overwrite=True)
    assert other.read_text() == "keep this" and not dest.exists()
