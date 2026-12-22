"""外部 MP 官方 MCP 服务器可选冒烟测试（不是本项目的运行依赖）。

不断言真实查询结果（需要 MP_API_KEY 与联网），只验证：
1. mp-api 版本 ≥ 0.46.0（自带 MCP 服务器的版本）；
2. MCP 模块可导入、能列出工具。
联网的真实查询放到每周一次的手动冒烟测试。
"""

import asyncio
import importlib
import importlib.util

from importlib.metadata import version

import pytest


external_sdk = pytest.mark.skipif(importlib.util.find_spec("mp_api") is None, reason="外部 mp-api MCP 未安装")


def _parse(ver: str) -> tuple:
    parts = []
    for x in ver.split("."):
        digits = "".join(ch for ch in x if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    return tuple(parts)


@external_sdk
def test_mp_api_version():
    ver = version("mp-api")
    assert _parse(ver) >= (0, 46), f"mp-api {ver} < 0.46.0，自带 MCP 服务器不可用"


@external_sdk
def test_mp_mcp_lists_tools():
    """MP MCP 服务器能启动并列出工具（不需要 API key）。"""
    mcp_mod = importlib.import_module("mp_api.mcp.server")
    mcp = getattr(mcp_mod, "mcp", None)
    assert mcp is not None, "mp_api.mcp.server 里找不到 mcp 服务器对象"
    tools = asyncio.run(mcp.list_tools())
    names = sorted(t.name for t in tools)
    assert len(names) > 0, "MP MCP 服务器没有注册任何工具"
    print("MP MCP tools:", names)


def test_agent_mp_summary_and_audit_over_mcp(data_dir, monkeypatch):
    """Replay the actual MP endpoints through this package's MCP tools, without the external SDK."""
    from conftest import make_vcr
    from chemdb_agent import server

    monkeypatch.setenv("MP_API_KEY", "0" * 32)

    async def query():
        result = await server.mcp.call_tool("get_record", {"record_id": "mp:mp-149"})
        report = await server.mcp.call_tool("audit_training_set", {"record_ids": ["mp:mp-149"]})
        return result.structured_content, report.structured_content

    with make_vcr().use_cassette("mp_get_mp149.yaml"):
        result, report = asyncio.run(query())
    assert result["record"]["extras"]["mp_task_id"] == "aaaeguxu"
    assert result["record"]["level_of_theory"]["method"] == "R2SCAN"
    assert result["summary"]["energy_unit"] == "eV/atom"
    assert result["summary"]["energy_ev_per_atom"] == 0 and result["summary"]["energy_ev"] is None
    assert report["n_records"] == 1 and report["status"] == "review"
    assert report["groups"][0]["energy_field"] == "formation_energy_per_atom"
