"""记录缓存：sqlite 文件，按键存 JSON，带过期时间。

缓存放在数据目录下的 ``cache.sqlite``。过期时间默认 7 天，环境变量
``CHEMDB_CACHE_TTL``（秒）可改，设为 0 即不读缓存。
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from typing import Any

DEFAULT_TTL_S = 7 * 24 * 3600
_GET_MANY_CHUNK_SIZE = 500


def ttl_s() -> float:
    try:
        return max(0.0, float(os.environ.get("CHEMDB_CACHE_TTL", DEFAULT_TTL_S)))
    except ValueError:
        return float(DEFAULT_TTL_S)


class Cache:
    def __init__(self, root: Path) -> None:
        self.path = Path(root) / "cache.sqlite"

    def _connect(self) -> sqlite3.Connection:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path, timeout=10)
        conn.execute("CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, created REAL NOT NULL)")
        return conn

    def get(self, key: str, ttl: float | None = None) -> Any | None:
        env_ttl = ttl_s()
        if env_ttl <= 0:
            return None
        effective_ttl = env_ttl if ttl is None else min(env_ttl, max(0.0, float(ttl)))
        if effective_ttl <= 0:
            return None
        with closing(self._connect()) as conn:
            row = conn.execute("SELECT value, created FROM cache WHERE key = ?", (key,)).fetchone()
        if row is None or time.time() - row[1] > effective_ttl:
            return None
        return json.loads(row[0])

    def put(self, key: str, value: Any) -> None:
        text = json.dumps(value, ensure_ascii=False)
        with closing(self._connect()) as conn, conn:
            conn.execute("INSERT OR REPLACE INTO cache (key, value, created) VALUES (?, ?, ?)", (key, text, time.time()))

    def get_many(self, keys: list[str], ttl: float | None = None) -> dict[str, Any]:
        if not keys:
            return {}
        env_ttl = ttl_s()
        if env_ttl <= 0:
            return {}
        effective_ttl = env_ttl if ttl is None else min(env_ttl, max(0.0, float(ttl)))
        if effective_ttl <= 0:
            return {}
        now = time.time()
        unique_keys = list(dict.fromkeys(keys))
        out: dict[str, Any] = {}
        with closing(self._connect()) as conn:
            for offset in range(0, len(unique_keys), _GET_MANY_CHUNK_SIZE):
                chunk = unique_keys[offset : offset + _GET_MANY_CHUNK_SIZE]
                placeholders = ",".join("?" for _ in chunk)
                rows = conn.execute(
                    f"SELECT key, value, created FROM cache WHERE key IN ({placeholders})",
                    chunk,
                ).fetchall()
                for k, v, created in rows:
                    if now - created <= effective_ttl:
                        out[k] = json.loads(v)
        return out

    def put_many(self, items: dict[str, Any]) -> None:
        if not items:
            return
        now = time.time()
        rows = [(k, json.dumps(v, ensure_ascii=False), now) for k, v in items.items()]
        with closing(self._connect()) as conn, conn:
            conn.executemany("INSERT OR REPLACE INTO cache (key, value, created) VALUES (?, ?, ?)", rows)

    def stats(self) -> dict[str, Any]:
        if not self.path.exists():
            return {"path": str(self.path), "entries": 0, "ttl_s": ttl_s()}
        with closing(self._connect()) as conn:
            n = conn.execute("SELECT COUNT(*) FROM cache").fetchone()[0]
        return {"path": str(self.path), "entries": n, "ttl_s": ttl_s()}
