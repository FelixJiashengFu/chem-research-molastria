"""本地数据目录：下载的分片文件 + sqlite 元数据索引。

目录结构（都在数据目录下）::

    shards/<来源>/<数据集编号>-<数据集名>/<规格>/<起点>-<终点>.jsonl            每行一条 UnifiedRecord
    shards/<来源>/<数据集编号>-<数据集名>/<规格>/<起点>-<终点>.manifest.json    来源、许可、理论级别、校验和
    catalog.sqlite                                                              索引，只存元数据

分片里的每条记录保留自己的来源、理论级别、许可和获取时间。索引可以随时由 manifest 重建
（:func:`rebuild_index`），所以复制别人的 shards/ 目录过来也能直接用。
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections.abc import Iterable, Iterator
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from chemdb_agent import __version__
from chemdb_agent.schema import UnifiedRecord

SHARD_DIR = "shards"
_GET_MANY_CHUNK_SIZE = 500
_INDEX_BATCH_SIZE = 1000
_SCHEMA = """
CREATE TABLE IF NOT EXISTS shards (
  shard_id TEXT PRIMARY KEY, source TEXT, dataset TEXT, dataset_id TEXT, specification TEXT,
  path TEXT, n_records INTEGER, license TEXT, theory_keys TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS records (
  record_id TEXT PRIMARY KEY, shard_id TEXT, line INTEGER, byte_offset INTEGER, formula TEXT, elements TEXT,
  natoms INTEGER, has_energy INTEGER, theory_key TEXT
);
CREATE INDEX IF NOT EXISTS idx_records_shard_id ON records(shard_id);
CREATE INDEX IF NOT EXISTS idx_records_theory_key ON records(theory_key);
"""


def _slug(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "-", str(text)).strip("-.")[:80] or "x"


def _connect(root: Path) -> sqlite3.Connection:
    root.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(root / "catalog.sqlite", timeout=10)
    conn.executescript(_SCHEMA)
    cols = {row[1] for row in conn.execute("PRAGMA table_info(records)").fetchall()}
    if "byte_offset" not in cols:
        conn.execute("ALTER TABLE records ADD COLUMN byte_offset INTEGER")
        conn.commit()
    return conn


def _index(
    conn: sqlite3.Connection,
    manifest: dict[str, Any],
    records: Iterable[tuple[int, int | None, UnifiedRecord]],
) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO shards VALUES (?,?,?,?,?,?,?,?,?,?)",
        (
            manifest["shard_id"], manifest["source"], manifest["dataset"], str(manifest["dataset_id"]),
            manifest["specification"], Path(manifest["file"]).as_posix(), manifest["n_records"], manifest["license"],
            json.dumps(manifest["theory_keys"], ensure_ascii=False), manifest["created_at"],
        ),
    )
    conn.execute("DELETE FROM records WHERE shard_id = ?", (manifest["shard_id"],))
    insert_sql = (
        "INSERT OR REPLACE INTO records "
        "(record_id, shard_id, line, byte_offset, formula, elements, natoms, has_energy, theory_key) "
        "VALUES (?,?,?,?,?,?,?,?,?)"
    )
    rows: list[tuple[Any, ...]] = []
    for line_no, byte_offset, r in records:
        atoms = r._atoms_view()
        rows.append(
            (
                r.record_id,
                manifest["shard_id"],
                line_no,
                byte_offset,
                atoms.get_chemical_formula(),
                "," + ",".join(sorted(set(atoms.get_chemical_symbols()))) + ",",
                len(atoms),
                int(r.energy is not None),
                r.mix_key,
            )
        )
        if len(rows) >= _INDEX_BATCH_SIZE:
            conn.executemany(insert_sql, rows)
            rows.clear()
    if rows:
        conn.executemany(insert_sql, rows)


def write_shard(
    root: Path,
    *,
    source: str,
    dataset: str,
    dataset_id: str | int,
    specification: str,
    start: int,
    records: list[UnifiedRecord],
    license: str,
    level_of_theory: dict[str, Any],
    notes: list[str] | None = None,
) -> dict[str, Any]:
    """写一个分片（jsonl + manifest）并登记到索引；返回 manifest。"""
    if not records:
        raise ValueError("没有可写入的记录")
    rel_dir = Path(SHARD_DIR) / _slug(source) / f"{_slug(str(dataset_id))}-{_slug(dataset)}" / _slug(specification)
    stem = f"{start:07d}-{start + len(records) - 1:07d}"
    out_dir = root / rel_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    data_path = out_dir / f"{stem}.jsonl"
    tmp = data_path.with_suffix(".jsonl.tmp")
    hasher = hashlib.sha256()
    offsets: list[int] = []
    theory_keys: dict[str, int] = {}
    pos = 0
    try:
        with open(tmp, "wb") as f:
            for r in records:
                offsets.append(pos)
                line_bytes = (r.model_dump_json() + "\n").encode("utf-8")
                f.write(line_bytes)
                hasher.update(line_bytes)
                pos += len(line_bytes)
                theory_keys[r.mix_key] = theory_keys.get(r.mix_key, 0) + 1
        tmp.replace(data_path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    manifest = {
        "shard_id": f"{_slug(source)}/{_slug(str(dataset_id))}/{_slug(specification)}/{stem}",
        "source": source,
        "dataset": dataset,
        "dataset_id": dataset_id,
        "specification": specification,
        "start": start,
        "n_records": len(records),
        "file": str((rel_dir / data_path.name).as_posix()),
        "sha256": hasher.hexdigest(),
        "license": license,
        "level_of_theory": level_of_theory,
        "theory_keys": theory_keys,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "chemdb_agent": __version__,
        "notes": notes or [],
    }
    (out_dir / f"{stem}.manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    with closing(_connect(root)) as conn, conn:
        _index(conn, manifest, ((i, off, r) for i, (off, r) in enumerate(zip(offsets, records, strict=True))))
    return manifest


def _resolve_shard_path(root: Path, rel_file: str) -> Path:
    if not isinstance(rel_file, str) or not rel_file.strip():
        raise ValueError("分片路径不能为空")
    rel = Path(rel_file)
    if rel.is_absolute():
        raise ValueError(f"分片路径必须为相对路径：{rel_file!r}")
    shard_root = (root / SHARD_DIR).resolve()
    resolved = (root / rel).resolve()
    if resolved == shard_root or not resolved.is_relative_to(shard_root):
        raise ValueError(f"分片路径必须位于 {SHARD_DIR}/ 目录内：{rel_file!r}")
    return resolved


def _iter_shard_records(path: Path) -> Iterator[tuple[int, int, UnifiedRecord]]:
    with open(path, "rb") as f:
        line_no = 0
        while True:
            byte_offset = f.tell()
            raw = f.readline()
            if not raw:
                break
            if raw.strip():
                yield line_no, byte_offset, UnifiedRecord.model_validate_json(raw)
            line_no += 1


def _read_shard(root: Path, rel_file: str) -> list[UnifiedRecord]:
    path = _resolve_shard_path(root, rel_file)
    return [r for _, _, r in _iter_shard_records(path)]


def rebuild_index(root: Path) -> int:
    """按 shards/ 下的 manifest 重建索引；返回登记的分片数。"""
    shard_dir = root / SHARD_DIR
    shard_root = shard_dir.resolve()
    manifests = sorted(shard_dir.rglob("*.manifest.json")) if shard_dir.exists() else []
    validated: list[tuple[dict[str, Any], Path]] = []
    for mpath in manifests:
        resolved_manifest = mpath.resolve()
        if resolved_manifest == shard_root or not resolved_manifest.is_relative_to(shard_root):
            raise ValueError(f"分片清单路径必须位于 {SHARD_DIR}/ 目录内：{mpath.name!r}")
        manifest = json.loads(resolved_manifest.read_text(encoding="utf-8"))
        resolved_shard = _resolve_shard_path(root, manifest.get("file"))
        normalized_rel = (Path(SHARD_DIR) / resolved_shard.relative_to(shard_root)).as_posix()
        normalized_manifest = {**manifest, "file": normalized_rel}
        validated.append((normalized_manifest, resolved_shard))
    with closing(_connect(root)) as conn, conn:
        conn.execute("DELETE FROM shards")
        conn.execute("DELETE FROM records")
        for manifest, resolved_shard in validated:
            _index(conn, manifest, _iter_shard_records(resolved_shard))
    return len(validated)


def get(root: Path, record_id: str) -> UnifiedRecord | None:
    """按 record_id 从本地分片读一条记录；本地没有返回 None。"""
    if not (root / "catalog.sqlite").exists():
        return None
    with closing(_connect(root)) as conn:
        row = conn.execute(
            "SELECT s.path, r.line, r.byte_offset FROM records r JOIN shards s ON s.shard_id = r.shard_id WHERE r.record_id = ?",
            (record_id,),
        ).fetchone()
    if row is None:
        return None
    rel_path, line_no, byte_offset = row
    path = _resolve_shard_path(root, rel_path)
    if byte_offset is not None and byte_offset >= 0:
        with open(path, "rb") as f:
            f.seek(byte_offset)
            raw = f.readline()
            if raw:
                return UnifiedRecord.model_validate_json(raw)
        return None
    if line_no is None or line_no < 0:
        return None
    with open(path, "rb") as f:
        for i, raw in enumerate(f):
            if i == line_no:
                return UnifiedRecord.model_validate_json(raw)
    return None


def get_many(root: Path, record_ids: list[str]) -> dict[str, UnifiedRecord]:
    """按 record_id 批量从本地分片读记录：单次连 SQLite 分块查索引，按字节偏移跳转读取（旧库回退单遍行扫描）。"""
    if not record_ids or not (root / "catalog.sqlite").exists():
        return {}
    unique_ids = list(dict.fromkeys(record_ids))
    by_shard: dict[str, list[tuple[str, int | None, int | None]]] = {}
    with closing(_connect(root)) as conn:
        for offset in range(0, len(unique_ids), _GET_MANY_CHUNK_SIZE):
            chunk = unique_ids[offset : offset + _GET_MANY_CHUNK_SIZE]
            placeholders = ",".join("?" for _ in chunk)
            rows = conn.execute(
                f"SELECT r.record_id, s.path, r.line, r.byte_offset FROM records r JOIN shards s ON s.shard_id = r.shard_id WHERE r.record_id IN ({placeholders})",
                chunk,
            ).fetchall()
            for rid, rel_path, line_no, byte_offset in rows:
                by_shard.setdefault(rel_path, []).append((rid, line_no, byte_offset))
    if not by_shard:
        return {}
    out: dict[str, UnifiedRecord] = {}
    for rel_path, entries in by_shard.items():
        path = _resolve_shard_path(root, rel_path)
        offset_needed: dict[int, list[str]] = {}
        line_needed: dict[int, list[str]] = {}
        for rid, line_no, byte_offset in entries:
            if byte_offset is not None and byte_offset >= 0:
                offset_needed.setdefault(byte_offset, []).append(rid)
            elif line_no is not None and line_no >= 0:
                line_needed.setdefault(line_no, []).append(rid)
        if not offset_needed and not line_needed:
            continue
        with open(path, "rb") as f:
            if offset_needed:
                for byte_offset in sorted(offset_needed):
                    f.seek(byte_offset)
                    raw = f.readline()
                    if raw:
                        rec = UnifiedRecord.model_validate_json(raw)
                        for rid in offset_needed[byte_offset]:
                            out[rid] = rec
            if line_needed:
                if offset_needed:
                    f.seek(0)
                max_line = max(line_needed)
                for i, raw in enumerate(f):
                    rids = line_needed.get(i)
                    if rids is not None:
                        rec = UnifiedRecord.model_validate_json(raw)
                        for rid in rids:
                            out[rid] = rec
                    if i >= max_line:
                        break
    return out


def load_dataset(root: Path, dataset: str) -> list[UnifiedRecord]:
    """按数据集名称、数据集编号或 shard_id 取本地全部记录。"""
    with closing(_connect(root)) as conn:
        rows = conn.execute(
            "SELECT path FROM shards WHERE dataset = ? OR dataset_id = ? OR shard_id = ? ORDER BY shard_id",
            (dataset, dataset, dataset),
        ).fetchall()
    if not rows:
        raise KeyError(f"本地目录里没有数据集或分片 {dataset!r}；先用 fetch_dataset_shard 下载，或查 catalog_status")
    out: list[UnifiedRecord] = []
    for (path,) in rows:
        out.extend(_read_shard(root, path))
    return out


def search(root: Path, elements: list[str] | None = None, theory_key: str | None = None, limit: int = 20) -> dict[str, Any]:
    """在本地索引里按元素（全包含）和理论级别键筛，返回按数据集汇总的计数与样本编号。"""
    if not (root / "catalog.sqlite").exists():
        return {"n_records": 0, "datasets": []}
    sql = "SELECT s.dataset, s.dataset_id, s.source, r.theory_key, COUNT(*), MIN(r.record_id) FROM records r JOIN shards s ON s.shard_id = r.shard_id WHERE 1=1"
    args: list[Any] = []
    for el in elements or []:
        sql += " AND r.elements LIKE ?"
        args.append(f"%,{el},%")
    if theory_key:
        sql += " AND r.theory_key = ?"
        args.append(theory_key)
    sql += " GROUP BY s.dataset, s.dataset_id, s.source, r.theory_key ORDER BY COUNT(*) DESC LIMIT ?"
    args.append(limit)
    with closing(_connect(root)) as conn:
        rows = conn.execute(sql, args).fetchall()
    datasets = [
        {"dataset": d, "dataset_id": i, "source": s, "theory_key": k, "n_records": n, "sample_record_id": rid}
        for d, i, s, k, n, rid in rows
    ]
    return {"n_records": sum(d["n_records"] for d in datasets), "datasets": datasets}


def stats(root: Path) -> dict[str, Any]:
    """本地目录概况（catalog_status 用）。索引缺失但有分片时先重建。"""
    if not (root / "catalog.sqlite").exists() and (root / SHARD_DIR).exists():
        rebuild_index(root)
    if not (root / "catalog.sqlite").exists():
        return {"n_shards": 0, "n_records": 0, "shards": []}
    with closing(_connect(root)) as conn:
        rows = conn.execute(
            "SELECT shard_id, source, dataset, specification, n_records, license, path FROM shards ORDER BY shard_id"
        ).fetchall()
    shards = []
    for sid, src, ds, spec, n, lic, path in rows:
        p = _resolve_shard_path(root, path)
        shards.append({
            "shard_id": sid, "source": src, "dataset": ds, "specification": spec, "n_records": n,
            "license": lic, "size_bytes": p.stat().st_size if p.exists() else None,
        })
    return {"n_shards": len(shards), "n_records": sum(s["n_records"] for s in shards), "shards": shards}
