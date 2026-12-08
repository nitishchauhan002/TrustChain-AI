"""Append-only, hash-chained ledger. Every decision and every outcome is a block.
Editing any past block breaks every hash after it, which verify() detects."""
import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from . import db

GENESIS = "0" * 64


def canon(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str)


def _hash(prev: str, entry_type: str, decision_id: str, payload: str, created_at: str) -> str:
    return hashlib.sha256("|".join([prev, entry_type, decision_id, payload, created_at]).encode()).hexdigest()


def append_tx(c: sqlite3.Connection, entry_type: str, decision_id: str, payload: dict) -> dict:
    body = canon(payload)
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    row = c.execute("SELECT hash FROM ledger ORDER BY seq DESC LIMIT 1").fetchone()
    prev = row["hash"] if row else GENESIS
    h = _hash(prev, entry_type, decision_id, body, now)
    cur = c.execute(
        "INSERT INTO ledger(entry_type,decision_id,payload,prev_hash,hash,created_at) VALUES(?,?,?,?,?,?)",
        (entry_type, decision_id, body, prev, h, now),
    )
    return {"seq": cur.lastrowid, "hash": h, "prev_hash": prev, "created_at": now}


def append(entry_type: str, decision_id: str, payload: dict) -> dict:
    with db.transaction() as c:
        return append_tx(c, entry_type, decision_id, payload)


def verify() -> dict:
    with db.conn() as c:
        rows = c.execute("SELECT * FROM ledger ORDER BY seq").fetchall()
    prev = GENESIS
    for r in rows:
        if r["prev_hash"] != prev or _hash(prev, r["entry_type"], r["decision_id"], r["payload"], r["created_at"]) != r["hash"]:
            return {"valid": False, "length": len(rows), "broken_at": r["seq"], "head": prev}
        prev = r["hash"]
    return {"valid": True, "length": len(rows), "broken_at": None, "head": prev}


def _row(r) -> dict:
    return {
        "seq": r["seq"],
        "type": r["entry_type"],
        "decision_id": r["decision_id"],
        "hash": r["hash"],
        "prev_hash": r["prev_hash"],
        "created_at": r["created_at"],
        "payload": json.loads(r["payload"]),
    }


def get_entry_tx(c: sqlite3.Connection, decision_id: str, entry_type: str):
    r = c.execute(
        "SELECT * FROM ledger WHERE decision_id=? AND entry_type=? ORDER BY seq LIMIT 1",
        (decision_id, entry_type),
    ).fetchone()
    return _row(r) if r else None


def get_entry(decision_id: str, entry_type: str):
    with db.conn() as c:
        return get_entry_tx(c, decision_id, entry_type)


def entries(entry_type: str | None = None) -> list[dict]:
    q, args = "SELECT * FROM ledger", ()
    if entry_type:
        q, args = q + " WHERE entry_type=?", (entry_type,)
    with db.conn() as c:
        return [_row(r) for r in c.execute(q + " ORDER BY seq", args).fetchall()]


def page(limit: int = 100, offset: int = 0) -> list[dict]:
    with db.conn() as c:
        rows = c.execute(
            "SELECT seq,entry_type,decision_id,hash,prev_hash,created_at,payload FROM ledger "
            "ORDER BY seq DESC LIMIT ? OFFSET ?",
            (limit, offset),
        ).fetchall()
    out = []
    for r in rows:
        p = json.loads(r["payload"])
        if r["entry_type"] == "DECISION":
            summary = f'{p["decision"]} · confidence {p["confidence"]["final"]:.0%}'
            actor = p.get("decided_by", "system")
            details = {
                "applicant_name": p.get("applicant", {}).get("applicant_name"),
                "decision": p.get("decision"),
                "decision_reason": p.get("decision_reason"),
                "p_repay": p.get("prediction", {}).get("p_repay"),
                "confidence": p.get("confidence", {}).get("final"),
                "param_version": p.get("param_version"),
                "policy_version": p.get("policy_version"),
                "source_kind": p.get("source_kind", "live"),
            }
        else:
            summary = f'{p["actual"]} · {"correct" if p.get("correct") else "wrong" if p.get("correct") is False else "referred"}'
            actor = p.get("recorded_by", "system")
            details = {
                "actual": p.get("actual"),
                "predicted_p": p.get("predicted_p"),
                "correct": p.get("correct"),
                "error_type": p.get("attribution", {}).get("error_type"),
                "param_version_before": p.get("learning", {}).get("param_version_before"),
                "param_version_after": p.get("learning", {}).get("param_version_after"),
                "source_kind": p.get("source_kind", "live"),
            }
        out.append({
            "seq": r["seq"],
            "type": r["entry_type"],
            "decision_id": r["decision_id"],
            "hash": r["hash"],
            "prev_hash": r["prev_hash"],
            "created_at": r["created_at"],
            "actor": actor,
            "source_kind": p.get("source_kind", "live"),
            "summary": summary,
            "details": details,
        })
    return out
