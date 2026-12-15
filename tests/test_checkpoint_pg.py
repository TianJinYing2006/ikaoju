"""需求 35 R3：PG checkpoint 契约（真 PG；CI infra lane；本地无 DSN 自动跳过）。

覆盖：PostgresSaver 建表/落盘/跨「进程」恢复（部分执行 → stream(None) 续跑不重放已完成节点）。
"""
from __future__ import annotations

import operator
import os
import uuid
from typing import Annotated, TypedDict

import pytest

DSN = os.getenv("DR_TEST_DATABASE_URL", "").strip()


@pytest.mark.skipif(not DSN, reason="DR_TEST_DATABASE_URL 未设置（需要真实 PostgreSQL）")
def test_checkpointer_setup_roundtrip_and_resume():
    from langgraph.graph import END, START, StateGraph

    from web.backend.checkpoint import get_pg_checkpointer

    saver = get_pg_checkpointer(DSN)
    assert saver is not None

    class _S(TypedDict, total=False):
        steps: Annotated[list, operator.add]  # 归约通道：最终值可证明「未重放已完成节点」

    def n1(state):  # noqa: ARG001
        return {"steps": ["n1"]}

    def n2(state):  # noqa: ARG001
        return {"steps": ["n2"]}

    def n3(state):  # noqa: ARG001
        return {"steps": ["n3"]}

    builder = StateGraph(_S)
    builder.add_node("n1", n1)
    builder.add_node("n2", n2)
    builder.add_node("n3", n3)
    builder.add_edge(START, "n1")
    builder.add_edge("n1", "n2")
    builder.add_edge("n2", "n3")
    builder.add_edge("n3", END)
    app = builder.compile(checkpointer=saver)

    thread_id = f"cp-contract-{uuid.uuid4().hex[:8]}"
    cfg = {"configurable": {"thread_id": thread_id}}
    try:
        # 部分执行：首帧=初始态，第二帧=n1 完成（checkpoint 已在节点边界落盘）
        stream = app.stream({"steps": []}, cfg, stream_mode="values")
        frames = []
        frames.append(next(stream))          # 初始态
        frames.append(next(stream))          # n1 完成
        stream.close()                        # 模拟进程被杀（不再消费）
        assert frames[-1]["steps"] == ["n1"]

        # 新「进程」恢复：stream(None) 从 checkpoint 续跑
        resumed = [chunk for chunk in app.stream(None, cfg, stream_mode="values")]
        assert resumed, "恢复流不得为空"
        # 首帧 = 恢复点 checkpoint 状态（graph.iter_run 的 skip_leading 依据）
        assert resumed[0]["steps"] == ["n1"]
        assert resumed[-1]["steps"] == ["n1", "n2", "n3"]  # 无重复、全完成
    finally:
        try:
            saver.delete_thread(thread_id)
        except Exception:  # noqa: BLE001 —— 清理失败不影响断言
            pass


# #406：由 checkpoint-postgres 3.2.0 / checkpoint 4.3.1 的默认序列化器生成。
# 固定旧字节，不能使用新依赖同时生成输入和预期值。
_LEGACY_BLOB = bytes.fromhex(
    "82a5737465707391a6e58e9fe69687a865766964656e63659382a26964a26631"
    "a573636f7265cb3fe4000000000000c0c3"
)
_LEGACY_VALUE = {"steps": ["原文"], "evidence": [{"id": "f1", "score": 0.625}, None, True]}


def test_legacy_checkpoint_channel_readback():
    from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer

    assert JsonPlusSerializer().loads_typed(("msgpack", _LEGACY_BLOB)) == _LEGACY_VALUE


@pytest.mark.skipif(not DSN, reason="DR_TEST_DATABASE_URL 未设置（需要真实 PostgreSQL）")
def test_legacy_postgres_checkpoint_readback():
    """旧表的内联 JSONB 和 msgpack 通道须能合并回同一条状态。"""
    import psycopg
    from psycopg.types.json import Jsonb

    from web.backend.checkpoint import get_pg_checkpointer

    saver = get_pg_checkpointer(DSN)
    assert saver is not None
    tid = f"legacy-{uuid.uuid4().hex}"
    checkpoint = {
        "v": 4, "id": "cp-1", "ts": "2026-12-01T00:00:00+00:00",
        "channel_values": {"topic": "文献校勘"}, "channel_versions": {"state": "1", "topic": "1"},
        "versions_seen": {},
    }
    try:
        with psycopg.connect(DSN) as conn:
            conn.execute(
                "INSERT INTO checkpoints(thread_id, checkpoint_id, checkpoint, metadata) "
                "VALUES (%s, %s, %s, %s)",
                (tid, checkpoint["id"], Jsonb(checkpoint), Jsonb({"step": 1, "source": "loop"})),
            )
            conn.execute(
                "INSERT INTO checkpoint_blobs(thread_id, channel, version, type, blob) "
                "VALUES (%s, 'state', '1', 'msgpack', %s)", (tid, _LEGACY_BLOB),
            )
        saved = saver.get_tuple({"configurable": {"thread_id": tid, "checkpoint_ns": ""}})
        assert saved is not None
        assert saved.checkpoint["channel_values"] == {"topic": "文献校勘", "state": _LEGACY_VALUE}
        assert saved.metadata["step"] == 1
    finally:
        saver.delete_thread(tid)


@pytest.mark.skipif(not DSN, reason="DR_TEST_DATABASE_URL 未设置（需要真实 PostgreSQL）")
def test_sum_llm_tokens_ledger_reconciliation():
    """账本汇总契约（RunStore.sum_llm_tokens）：kind=llm、含 attempt、max(total, in+out)。"""
    from web.backend.store import RunStore

    store = RunStore(DSN)
    run_id = f"ledger-sum-{uuid.uuid4().hex[:8]}"
    try:
        with store._connect() as conn, conn.cursor() as cur:
            cur.execute("INSERT INTO runs (run_id, topic) VALUES (%s, %s)", (run_id, "t"))
            cur.execute(
                "INSERT INTO usage_ledger (run_id, attempt, kind, provider, model, role, "
                "input_tokens, output_tokens, total_tokens) VALUES "
                "(%s, 1, 'llm', 'dashscope', 'qwen-plus', 'planner', 10, 20, 30), "
                "(%s, 1, 'llm', 'dashscope', 'qwen-plus', 'writer', 5, 5, 0), "
                "(%s, 2, 'llm', 'dashscope', 'qwen-plus', 'validator', 1, 2, 3), "
                "(%s, 1, 'search', 'bocha', '', 'web', 0, 0, 7)",
                (run_id, run_id, run_id, run_id),
            )
        assert store.sum_llm_tokens(run_id) == 30 + 10 + 3  # search 不计；total=0 时用 in+out
    finally:
        with store._connect() as conn, conn.cursor() as cur:
            cur.execute("DELETE FROM usage_ledger WHERE run_id = %s", (run_id,))
            cur.execute("DELETE FROM runs WHERE run_id = %s", (run_id,))
        store.close()
