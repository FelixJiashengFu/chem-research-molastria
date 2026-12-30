"""Materials Project 官方 REST 接口。只读取 summary 与 tasks，结构直接转换为 ASE。

保留 MP 的兼容性校正形成能（每原子），不与未经校正的总能量混用。
优先追踪能量来源的任务，缺少来源时明确标记 unknown。
"""

from __future__ import annotations

import math
import os
import re
from pathlib import Path
from typing import Any

import yaml
from ase import Atoms
from ase.data import atomic_numbers

from chemdb_agent import net
from chemdb_agent.net import MissingKeyError, SourceError
from chemdb_agent.schema import EnergyType, LevelOfTheory, Source, UnifiedRecord

MP_LICENSE = "MP-ToU (cite Materials Project)"
MP_CUTOFF_EV = 520.0
MP_PSEUDO = "PAW_PBE_54"
_API = "https://api.materialsproject.org/materials"
_SOURCE = "Materials Project"
_RUN_TYPES = {"GGA": "PBE", "GGA+U": "PBE+U", "SCAN": "SCAN", "R2SCAN": "R2SCAN", "HSE": "HSE06"}
_FIELDS = (
    "material_id,formula_pretty,structure,formation_energy_per_atom,energy_per_atom,"
    "energy_above_hull,band_gap,theoretical,total_magnetization,origins"
)
MISSING_KEY_MESSAGE = (
    "需要 MP_API_KEY。到 https://next-gen.materialsproject.org/api 免费注册后申请，"
    "写进项目目录的 .env 或环境变量，再重启 MCP 服务器；不想注册时可用 optimade-mp（只有结构，没有能量）。"
)


def configured_key(api_key: str | None = None) -> str | None:
    """兼容原有环境变量和 pymatgen 设置，无需加载其客户端或把密钥写进全局会话。"""
    for value in (api_key, os.getenv("MP_API_KEY"), os.getenv("PMG_MAPI_KEY"), os.getenv("MAPI_KEY")):
        if value and value.strip():
            return value.strip()
    config = os.getenv("PMG_CONFIG_FILE")
    paths = [Path(config)] if config else [Path.home() / ".config/.pmgrc.yaml", Path.home() / ".pmgrc.yaml"]
    for path in paths:
        try:
            if not path.is_file() or path.stat().st_size > 65536:
                continue
            settings = yaml.safe_load(path.read_text(encoding="utf-8"))
        except (OSError, ValueError, yaml.YAMLError):
            return None
        key = settings.get("PMG_MAPI_KEY") if isinstance(settings, dict) else None
        return (key.strip() or None) if isinstance(key, str) else None
    return None


def _id(value: str | int) -> str:
    """Normalize MP's AlphaID and legacy numeric aliases, following emmet-core 0.88.1."""
    text = str(value).removeprefix("mp-")
    if not re.fullmatch(r"[0-9]{1,16}|[a-z]{1,16}", text):
        raise ValueError("无效的 Materials Project 编号")
    if text.isdigit():
        number = int(text)
    else:
        number = 0
        for c in text:
            number = number * 26 + ord(c) - ord("a")
    # Last numeric identifier in MP's legacy namespace (emmet.core.mpid.AlphaID).
    if number <= 3_347_529:
        return str(number)
    if not text.isdigit():
        return text
    letters = ""
    while number:
        number, digit = divmod(number, 26)
        letters = chr(ord("a") + digit) + letters
    return letters


def _query(route: str, key: str, **params: Any) -> list[dict[str, Any]]:
    data = net.request(
        _SOURCE, f"{_API}/{route}/", params={k: v for k, v in params.items() if v is not None},
        private_headers={"X-API-KEY": key},
    )
    rows = data.get("data") if isinstance(data, dict) else None
    if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
        raise SourceError(_SOURCE, "接口未返回有效的记录列表")
    return rows


def _task_id(doc: dict) -> str | None:
    origins = doc.get("origins") or []
    for name in ("energy", "structure"):
        for origin in origins:
            if isinstance(origin, dict) and origin.get("name") == name and origin.get("task_id") is not None:
                return str(origin["task_id"])
    return None


def _run_types(key: str, task_ids: list[str]) -> dict[str, str]:
    if not task_ids:
        return {}
    # MP databases can return both forms of a task ID, and can return rows in any order.
    aliases = dict.fromkeys([_id(t) for t in task_ids] + task_ids)
    try:
        tasks = _query("tasks", key, _fields="task_id,run_type", _limit=1000, task_ids=",".join(aliases))
    except SourceError:
        return {}
    return {_id(t["task_id"]): str(t["run_type"]) for t in tasks if t.get("task_id") is not None and t.get("run_type")}


def _vector(values: Any) -> list[float]:
    if not isinstance(values, list) or len(values) != 3 or not all(
        type(v) in (int, float) and math.isfinite(v) for v in values
    ):
        raise ValueError("坐标或晶格向量无效")
    return values


def _atoms(structure: dict) -> Atoms:
    """Use fractional coordinates with lattice vectors in Å. Never invent species on disordered sites."""
    lattice = structure["lattice"]
    matrix = lattice["matrix"]
    if len(matrix) != 3:
        raise ValueError("晶格必须包含三个向量")
    pbc = lattice.get("pbc", [True] * 3)
    if not isinstance(pbc, list) or len(pbc) != 3 or not all(isinstance(x, bool) for x in pbc) or not any(pbc):
        raise ValueError("周期边界无效")
    symbols, positions = [], []
    for site in structure["sites"]:
        species = site["species"]
        if len(species) != 1 or species[0].get("occu", 1) != 1:
            raise ValueError("含无序或部分占据位点，不能直接转换为训练结构")
        symbol = species[0]["element"]
        if not atomic_numbers.get(symbol):
            raise ValueError("未知元素")
        symbols.append(symbol)
        positions.append(_vector(site["abc"]))
    atoms = Atoms(symbols, scaled_positions=positions, cell=[_vector(v) for v in matrix], pbc=pbc)
    if not symbols or not math.isfinite(atoms.get_volume()) or atoms.get_volume() <= 0:
        raise ValueError("晶体结构为空或晶格退化")
    return atoms


def _to_record(doc: dict, run_type: str | None) -> UnifiedRecord:
    method = _RUN_TYPES.get((run_type or "").upper(), "unknown")
    mid = "mp-" + _id(doc["material_id"])
    energy = doc.get("formation_energy_per_atom")
    if energy is not None and (type(energy) not in (int, float) or not math.isfinite(energy)):
        raise ValueError("形成能不是有效数值")
    extras = {
        "formula_pretty": doc.get("formula_pretty"),
        "energy_per_atom_mp": doc.get("energy_per_atom"),
        "energy_above_hull": doc.get("energy_above_hull"),
        "band_gap": doc.get("band_gap"),
        "theoretical": doc.get("theoretical"),
        "total_magnetization": doc.get("total_magnetization"),
        "mp_task_id": _task_id(doc),
        "mp_run_type": run_type,
    }
    return UnifiedRecord.from_atoms(
        _atoms(doc["structure"]),
        record_id=f"mp:{mid}",
        energy=energy,
        energy_type=EnergyType.FORMATION_PER_ATOM if energy is not None else None,
        energy_correction="MP compatibility" if energy is not None else None,
        level_of_theory=LevelOfTheory(
            method=method, cutoff_ev=MP_CUTOFF_EV, pseudopotential=MP_PSEUDO, spin="spin-polarized", program="VASP",
        ),
        source=Source(database="materials_project", url=f"https://next-gen.materialsproject.org/materials/{mid}"),
        license=MP_LICENSE,
        raw_units={"energy": "eV/atom", "length": "Angstrom"},
        extras=extras,
    )


def _records(api_key: str | None, limit: int, **filters: Any) -> list[UnifiedRecord]:
    key = configured_key(api_key)
    if not key:
        raise MissingKeyError(_SOURCE, MISSING_KEY_MESSAGE)
    docs = _query("summary", key, _fields=_FIELDS, _limit=limit, **filters)[:limit]
    try:
        tasks = [_task_id(doc) for doc in docs]
        methods = _run_types(key, [tid for tid in tasks if tid])
        return [_to_record(doc, methods.get(_id(tid)) if tid else None) for doc, tid in zip(docs, tasks)]
    except (KeyError, TypeError, ValueError, AttributeError, IndexError, OverflowError) as exc:
        raise SourceError(_SOURCE, "晶体记录不完整、无序或含无效数值，未进行推断") from exc


def search_structures(
    formula: str | None = None,
    chemsys: str | None = None,
    elements: list[str] | None = None,
    energy_above_hull_max: float | None = None,
    band_gap_min: float | None = None,
    band_gap_max: float | None = None,
    limit: int = 50,
    api_key: str | None = None,
) -> list[UnifiedRecord]:
    """按化学式、体系或元素查 MP，返回统一记录（默认最多 50 条）。"""
    if not (formula or chemsys or elements):
        raise ValueError("请至少给出 formula、chemsys、elements 中的一个")
    if not 1 <= limit <= 1000:
        raise ValueError("limit 应在 1 到 1000 之间")
    from chemdb_agent.adapters.optimade import formula_of_atoms, normalize_elements, normalize_formula

    target = normalize_formula(formula) if formula else None
    parts = normalize_elements(elements) if elements else []
    records = _records(
        api_key, limit, formula=target, chemsys=chemsys, elements=",".join(parts) if parts else None,
        nelements_min=len(parts) or None, nelements_max=len(parts) or None,
        energy_above_hull_max=energy_above_hull_max, band_gap_min=band_gap_min, band_gap_max=band_gap_max,
    )
    if target is None and not parts:
        return records
    target_elements = set(parts)
    filtered: list[UnifiedRecord] = []
    for r in records:
        atoms = r._atoms_view()
        if (target is None or formula_of_atoms(atoms) == target) and (
            not target_elements or set(atoms.get_chemical_symbols()) == target_elements
        ):
            filtered.append(r)
    return filtered


def get_record(material_id: str, api_key: str | None = None) -> UnifiedRecord:
    """按 MP 编号查询；兼容 mp:mp-149、mp-149 及其字母形式。"""
    mid = material_id.removeprefix("mp:")
    canonical = "mp-" + _id(mid)
    records = _records(api_key, 1000, material_ids=canonical)
    for record in records:
        if record.record_id == f"mp:{canonical}":
            return record
    raise KeyError(f"MP 里找不到 {mid}")
