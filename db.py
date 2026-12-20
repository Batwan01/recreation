"""입장 체크인 · 편지 · 추첨 기록 · 사진 퀴즈를 담는 SQLite 저장소 (표준 라이브러리만 사용).

모든 함수는 내부 락으로 직렬화되므로 여러 스레드에서 불러도 된다.
"""
import json
import sqlite3
import threading
import time

_lock = threading.Lock()
_conn = None

SCHEMA = """
CREATE TABLE IF NOT EXISTS checkins (
    device TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS letters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    device TEXT UNIQUE NOT NULL,
    author TEXT,              -- 익명이면 NULL (아예 저장하지 않음)
    anonymous INTEGER NOT NULL DEFAULT 0,
    to_name TEXT NOT NULL,
    body TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS draws (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    method TEXT NOT NULL,
    criteria TEXT,
    winners TEXT NOT NULL,    -- JSON 배열
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file TEXT NOT NULL,
    answer TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
"""


def _now():
    return int(time.time() * 1000)


def init(path):
    global _conn
    _conn = sqlite3.connect(path, check_same_thread=False)
    _conn.row_factory = sqlite3.Row
    _conn.execute("PRAGMA journal_mode=WAL")
    _conn.executescript(SCHEMA)
    _conn.commit()


def _q(sql, args=(), one=False, commit=False):
    with _lock:
        cur = _conn.execute(sql, args)
        if commit:
            _conn.commit()
            return cur.lastrowid
        rows = cur.fetchall()
    rows = [dict(r) for r in rows]
    return (rows[0] if rows else None) if one else rows


# ---------------------------------------------------------------- 체크인
def checkin(device, name):
    t = _now()
    _q(
        "INSERT INTO checkins(device, name, created_at, updated_at) VALUES(?,?,?,?) "
        "ON CONFLICT(device) DO UPDATE SET name=excluded.name, updated_at=excluded.updated_at",
        (device, name, t, t), commit=True,
    )


def checkin_names():
    return [r["name"] for r in _q("SELECT DISTINCT name FROM checkins ORDER BY created_at")]


def checkin_count():
    return _q("SELECT COUNT(DISTINCT name) AS n FROM checkins", one=True)["n"]


# ---------------------------------------------------------------- 편지
def letter_upsert(device, author, anonymous, to_name, body):
    t = _now()
    _q(
        "INSERT INTO letters(device, author, anonymous, to_name, body, created_at, updated_at) VALUES(?,?,?,?,?,?,?) "
        "ON CONFLICT(device) DO UPDATE SET author=excluded.author, anonymous=excluded.anonymous, "
        "to_name=excluded.to_name, body=excluded.body, updated_at=excluded.updated_at",
        (device, None if anonymous else author, 1 if anonymous else 0, to_name, body, t, t), commit=True,
    )
    return _q("SELECT id FROM letters WHERE device=?", (device,), one=True)["id"]


def letter_mine(device):
    r = _q("SELECT id, author, anonymous, to_name, body, updated_at FROM letters WHERE device=?", (device,), one=True)
    if r:
        r["anonymous"] = bool(r["anonymous"])
    return r


def _letter_out(r):
    return {
        "id": r["id"], "author": r["author"], "anonymous": bool(r["anonymous"]), "to": r["to_name"],
        "body": r["body"], "hidden": bool(r["hidden"]), "created_at": r["created_at"], "updated_at": r["updated_at"],
    }


def letters():
    return [_letter_out(r) for r in _q("SELECT * FROM letters ORDER BY created_at")]


def letter(letter_id):
    r = _q("SELECT * FROM letters WHERE id=?", (letter_id,), one=True)
    return _letter_out(r) if r else None


def letter_count():
    return _q("SELECT COUNT(*) AS n FROM letters WHERE hidden=0", one=True)["n"]


def letter_hide(letter_id, hidden):
    _q("UPDATE letters SET hidden=? WHERE id=?", (1 if hidden else 0, letter_id), commit=True)


# ---------------------------------------------------------------- 추첨 기록
def draw_add(method, criteria, winners):
    t = _now()
    i = _q("INSERT INTO draws(method, criteria, winners, created_at) VALUES(?,?,?,?)",
           (method, criteria, json.dumps(winners, ensure_ascii=False), t), commit=True)
    return {"id": i, "method": method, "criteria": criteria, "winners": winners, "created_at": t}


def draws():
    out = []
    for r in _q("SELECT * FROM draws ORDER BY created_at"):
        r["winners"] = json.loads(r["winners"])
        out.append(r)
    return out


def draw_delete(draw_id):
    _q("DELETE FROM draws WHERE id=?", (draw_id,), commit=True)


# ---------------------------------------------------------------- 사진 퀴즈
def photo_add(file, answer):
    return _q("INSERT INTO photos(file, answer, created_at) VALUES(?,?,?)", (file, answer, _now()), commit=True)


def photos():
    return _q("SELECT id, file, answer FROM photos ORDER BY id")


def photo(photo_id):
    return _q("SELECT id, file, answer FROM photos WHERE id=?", (photo_id,), one=True)


def photo_delete(photo_id):
    r = photo(photo_id)
    _q("DELETE FROM photos WHERE id=?", (photo_id,), commit=True)
    return r


def wipe_test():
    """테스트 기록 지우기: 체크인 · 추첨 기록만 (편지 · 사진은 남김)."""
    with _lock:
        _conn.executescript("DELETE FROM checkins; DELETE FROM draws;")
        _conn.commit()


def wipe():
    """체크인 · 편지 · 추첨 기록을 모두 지운다 (사진 퀴즈는 남김)."""
    with _lock:
        _conn.executescript("DELETE FROM checkins; DELETE FROM letters; DELETE FROM draws;")
        _conn.commit()
