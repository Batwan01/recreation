#!/usr/bin/env python3
"""송년회 점수판 서버 (Python 표준 라이브러리만 사용, AI 추첨만 anthropic 패키지 선택).

로컬:  python3 server.py [포트]       → 진행자 http://localhost:8000
배포:  환경변수 PORT · DATA_DIR · PUBLIC_URL · HOST_PASSWORD (README 참고)
"""
import base64
import csv
import hashlib
import hmac
import io
import json
import os
import random
import re
import secrets
import socket
import sys
import threading
import time
import uuid
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import ai
import db

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
DATA = os.path.join(BASE, "data")  # 문제 데이터 (저장소에 포함)
DATA_DIR = os.environ.get("DATA_DIR") or BASE  # 실행 중 생기는 데이터 (배포 시 볼륨)
os.makedirs(DATA_DIR, exist_ok=True)
STATE_FILE = os.path.join(DATA_DIR, "state.json")
PHOTO_DIR = os.path.join(DATA_DIR, "photos")
os.makedirs(PHOTO_DIR, exist_ok=True)
PORT = int(os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else 8000))
PUBLIC_URL = (os.environ.get("PUBLIC_URL") or "").strip().rstrip("/")
if not PUBLIC_URL and os.environ.get("RAILWAY_PUBLIC_DOMAIN"):
    PUBLIC_URL = "https://" + os.environ["RAILWAY_PUBLIC_DOMAIN"]
HOST_PASSWORD = os.environ.get("HOST_PASSWORD", "")
_SECRET = (os.environ.get("SECRET") or "recreation:" + HOST_PASSWORD).encode()
HOST_TOKEN = hmac.new(_SECRET, b"host", hashlib.sha256).hexdigest()
BUILD = str(int(time.time()))  # 배포(재시작)마다 바뀐다. 열려 있는 화면이 새 코드로 다시 불러오게
DEFAULT_TITLE = "2026 한지회 송년회"
OLD_TITLES = {"2026 송년회"}

lock = threading.Lock()
db.init(os.path.join(DATA_DIR, "party.db"))


def load_json(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return json.load(f)


WORDS = list(dict.fromkeys(w.strip() for w in load_json("words.json") if 2 <= len(w.strip()) <= 4))
PHRASES = list(dict.fromkeys(p.strip() for p in load_json("phrases.json")))
PASSAGES = list(dict.fromkeys(p.strip() for p in load_json("passages.json")))

# ---------------------------------------------------------------- 한글 유틸
CHO = "rRseEfaqQtTdwWczxvg"
CHO_JAMO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
JUNG = ["k", "o", "i", "O", "j", "p", "u", "P", "h", "hk", "ho", "hl", "y", "n", "nj", "np", "nl", "b", "m", "ml", "l"]
JONG = ["", "r", "R", "rt", "s", "sw", "sg", "e", "f", "fr", "fa", "fq", "ft", "fx", "fv", "fg", "a", "q", "qt", "t", "T", "d", "w", "c", "z", "x", "v", "g"]
JAMO = {  # 낱자 (ㄱ, ㅏ 등)
    "ㄱ": "r", "ㄲ": "R", "ㄳ": "rt", "ㄴ": "s", "ㄵ": "sw", "ㄶ": "sg", "ㄷ": "e", "ㄸ": "E", "ㄹ": "f",
    "ㄺ": "fr", "ㄻ": "fa", "ㄼ": "fq", "ㄽ": "ft", "ㄾ": "fx", "ㄿ": "fv", "ㅀ": "fg", "ㅁ": "a", "ㅂ": "q",
    "ㅃ": "Q", "ㅄ": "qt", "ㅅ": "t", "ㅆ": "T", "ㅇ": "d", "ㅈ": "w", "ㅉ": "W", "ㅊ": "c", "ㅋ": "z",
    "ㅌ": "x", "ㅍ": "v", "ㅎ": "g", "ㅏ": "k", "ㅐ": "o", "ㅑ": "i", "ㅒ": "O", "ㅓ": "j", "ㅔ": "p",
    "ㅕ": "u", "ㅖ": "P", "ㅗ": "h", "ㅘ": "hk", "ㅙ": "ho", "ㅚ": "hl", "ㅛ": "y", "ㅜ": "n", "ㅝ": "nj",
    "ㅞ": "np", "ㅟ": "nl", "ㅠ": "b", "ㅡ": "m", "ㅢ": "ml", "ㅣ": "l",
}


def to_qwerty(text):
    out = []
    for ch in text:
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            idx = code - 0xAC00
            out.append(CHO[idx // 588] + JUNG[(idx % 588) // 28] + JONG[idx % 28])
        else:
            out.append(JAMO.get(ch, ch))
    return "".join(out)


def to_chosung(text):
    out = []
    for ch in text:
        code = ord(ch)
        if 0xAC00 <= code <= 0xD7A3:
            out.append(CHO_JAMO[(code - 0xAC00) // 588])
        elif not ch.isspace():
            out.append(ch)
    return "".join(out)


def norm_name(s):
    """비교용 이름: 공백·문장부호를 빼고 소문자로."""
    return re.sub(r"[^0-9A-Za-z가-힣]", "", str(s)).lower()


def split_items(text):
    return [x.strip() for x in re.split(r"[\n,，、;]+", str(text)) if x.strip()][:300]


def norm_space(s):
    return re.sub(r"\s+", " ", s).strip()


def clean_lines(v, limit=500, maxlen=60):
    if isinstance(v, str):
        v = v.splitlines()
    out = []
    for x in v:
        x = str(x).strip()[:maxlen]
        if x and x not in out:
            out.append(x)
    return out[:limit]


# ---------------------------------------------------------------- 상태
DEFAULT_SETTINGS = {
    "buttons": [10, 20, 30, 40], "rank_points": [40, 30, 20, 10],
    "g1_seconds": 60, "g1_count": 50, "list_seconds": 90, "ox_seconds": 10,
}


def default_state():
    return {
        "setup": False,
        "title": DEFAULT_TITLE,
        "teams": [],
        "rounds": 3,
        "round": 1,
        "settings": dict(DEFAULT_SETTINGS),
        "rosters": {"members": [], "attendees": []},
        "questions": {"echo": [], "ox": [], "phrases": [{"a": p, "p": ""} for p in PHRASES]},
        "log": [],
        "used_words": [],
        "used_phrases": [],
        "used_passages": [],
        "used_members": [],
        "used_photos": [],
        "g1": None,
        "game": None,
    }


def load_state():
    base = default_state()
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, encoding="utf-8") as f:
                s = json.load(f)
            base.update(s)
            base["settings"] = {**DEFAULT_SETTINGS, **s.get("settings", {})}
            base["rosters"] = {**default_state()["rosters"], **s.get("rosters", {})}
            base["questions"] = {**default_state()["questions"], **s.get("questions", {})}
            if base.get("title") in OLD_TITLES:
                base["title"] = DEFAULT_TITLE
        except Exception:
            pass
    return base


state = load_state()


def save():
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE_FILE)


def now_ms():
    return int(time.time() * 1000)


def add_score(team, delta, note):
    state["teams"][team]["score"] += delta
    state["log"].append({"t": now_ms(), "team": team, "delta": delta, "note": note, "round": state["round"]})


def phrase_list():
    """영타 문제: [{a: 정답 한글, p: 화면에 보여줄 글자(비면 자동 영타)}]"""
    return [x for x in state["questions"].get("phrases", []) if x.get("a")]


def phrase_prompt(x):
    return x.get("p") or to_qwerty(x["a"])


def parse_phrases(text):
    out, seen = [], set()
    for line in clean_lines(text, 500, 120):
        parts = [t.strip() for t in re.split(r"[|｜]", line, maxsplit=1)] + [""]
        a, p = parts[0][:60], parts[1][:80]
        if a and a not in seen:
            seen.add(a); out.append({"a": a, "p": p})
    return out


def pick(pool, used_key, n):
    used = set(state[used_key])
    left = [x for x in pool if x not in used]
    if len(left) < n:
        return None
    chosen = random.sample(left, n)
    state[used_key].extend(chosen)
    return chosen


def attendee_names():
    names = list(state["rosters"]["attendees"])
    for n in db.checkin_names():
        if n not in names:
            names.append(n)
    return names


# ---------------------------------------------------------------- 게임
COUNTDOWN_MS = 3000
FIRST_TYPES = {"g3", "g4", "chosung", "photo"}  # 팀별 첫 정답 순위
LIST_TYPES = {"list_members", "list_attendees"}  # 이름 많이 쓰기
LABELS = {
    "g3": "영타 맞추기", "g4": "장문 입력", "chosung": "초성 퀴즈", "photo": "사진 속 누구게",
    "list_members": "한지회 아는 만큼 쓰기", "list_attendees": "참석자 이름 쓰기", "echo": "이구동성", "ox": "OX 서바이벌",
}


def points_for(rank):
    pts = state["settings"]["rank_points"]
    return pts[rank - 1] if rank - 1 < len(pts) else 0


def rank_rows(rows):
    """score 내림차순·t 오름차순 정렬 후 공동 순위와 점수를 붙인다."""
    rows.sort(key=lambda r: (-r["score"], r["t"]))
    prev, rank = None, 0
    for i, r in enumerate(rows):
        if r["score"] != prev:
            rank, prev = i + 1, r["score"]
        r["rank"] = rank
        r["points"] = points_for(rank)
    return rows


def first_ranking(game):
    """팀당 첫 정답 1명, 서버 도착 시각 순."""
    seen, out = set(), []
    for s in sorted((s for s in game["subs"] if s["ok"]), key=lambda s: s["t"]):
        if s["team"] in seen:
            continue
        seen.add(s["team"])
        out.append(s)
    first = out[0]["t"] if out else 0
    return [
        {"rank": i + 1, "team": s["team"], "name": s["name"], "elapsed": s["t"] - game["started_at"],
         "gap": s["t"] - first, "points": points_for(i + 1)}
        for i, s in enumerate(out)
    ]


def list_scores(game):
    ok = set(game["answers"]) | set(game["accepted"])
    teams = {}
    for e in game["entries"].values():
        t = teams.setdefault(e["team"], {"matched": set(), "t": 0, "best": ("", -1)})
        m = set(e["norm"]) & ok
        t["matched"] |= m
        t["t"] = max(t["t"], e["t"])
        if len(m) > t["best"][1]:
            t["best"] = (e["name"], len(m))
    return teams


def list_ranking(game):
    rows = [
        {"team": team, "name": v["best"][0], "score": len(v["matched"]), "t": v["t"], "elapsed": v["t"] - game["started_at"]}
        for team, v in list_scores(game).items() if v["matched"]
    ]
    return rank_rows(rows)


def echo_groups(game, team):
    groups = {}
    for e in game["entries"].values():
        if e["team"] != team:
            continue
        g = groups.setdefault(e["norm"], {"answer": e["answer"], "names": [], "t": 0})
        g["names"].append(e["name"])
        g["t"] = max(g["t"], e["t"])
    return sorted(groups.values(), key=lambda g: (-len(g["names"]), g["t"]))


def echo_ranking(game):
    rows = []
    for team in {e["team"] for e in game["entries"].values()}:
        top = echo_groups(game, team)[0]
        rows.append({"team": team, "name": top["answer"], "score": len(top["names"]), "t": top["t"],
                     "elapsed": top["t"] - game["started_at"]})
    return rank_rows(rows)


def ox_ranking(game):
    teams = {}
    for p in game["alive"].values():
        teams[p["team"]] = teams.get(p["team"], 0) + 1
    return rank_rows([{"team": t, "name": "", "score": n, "t": 0, "elapsed": 0} for t, n in teams.items()])


def game_ranking(game):
    t = game["type"]
    if t in FIRST_TYPES:
        return first_ranking(game)
    if t in LIST_TYPES:
        return list_ranking(game)
    if t == "echo":
        return echo_ranking(game)
    if t == "ox":
        return ox_ranking(game)
    return []


def prefix_len(a, b):
    n = 0
    for x, y in zip(a, b):
        if x != y:
            break
        n += 1
    return n


# 진행 중엔 순위·진행 상황을 숨기고, 공개할 때 두구두구 (프로젝터로 진행자 화면을 띄우므로)
HIDE_TYPES = {"g3", "g4", "chosung", "photo", "echo", "ox"} | LIST_TYPES


def rank_hidden(game):
    if game["type"] not in HIDE_TYPES:
        return False
    return game["status"] == "running" or (game["status"] == "ended" and not game.get("revealed", True))


def end_game(g):
    """마감. 명단 게임은 오타·별명을 인정한 뒤 '결과 공개'로 따로 연다."""
    if g["type"] == "ox" and g["phase"] == "question":
        ox_reveal(g)
    g["status"] = "ended"
    g["revealed"] = g["type"] not in LIST_TYPES


def race(game):
    """영타·장문 실시간 진행률: 팀에서 가장 앞선 사람 기준. 정답 팀은 100%."""
    total = max(1, len(game["answer"]))
    done = {r["team"]: r for r in first_ranking(game)}
    best = {}
    for p in game.get("live", {}).values():
        if p["team"] not in best or p["n"] > best[p["team"]]["n"]:
            best[p["team"]] = p
    out = []
    for team in set(best) | set(done):
        if team in done:
            out.append({"team": team, "name": done[team]["name"], "pct": 100, "done": True,
                        "rank": done[team]["rank"]})
        else:
            b = best[team]
            out.append({"team": team, "name": b["name"], "pct": min(99, round(b["n"] * 100 / total)),
                        "done": False, "rank": None})
    return out


def ox_reveal(g):
    """정답 공개: 틀렸거나 답하지 않은 사람 탈락. 모두 틀리면 아무도 탈락하지 않는다."""
    if g["phase"] != "question":
        return
    correct = g["qs"][g["qi"]]["a"]
    out = [k for k in g["alive"] if g["answers"].get(k) != correct]
    if len(out) == len(g["alive"]):
        out = []
        g["all_wrong"] = True
    else:
        g["all_wrong"] = False
    for k in out:
        g["out"].append({**g["alive"].pop(k), "qi": g["qi"]})
    g["last_out"] = out
    g["phase"] = "reveal"


def new_game(typ, prompt, answer, **extra):
    t = now_ms()
    return {"id": t, "type": typ, "status": "running", "started_at": t + COUNTDOWN_MS,
            "prompt": prompt, "answer": answer, "subs": [], "live": {}, **extra}


def start_game(body):
    st = state
    typ = body.get("type")
    if typ == "g3":
        items = phrase_list()
        if not items:
            raise ApiError("설정에서 영타 문제를 먼저 넣어 주세요.")
        if body.get("answer"):  # 설정에서 고른 문제로 바로 출제
            x = next((i for i in items if i["a"] == body["answer"]), None)
            if not x:
                raise ApiError("그 문제를 찾지 못했어요.")
            if x["a"] not in st["used_phrases"]:
                st["used_phrases"].append(x["a"])
        else:
            chosen = pick([i["a"] for i in items], "used_phrases", 1)
            if chosen is None:
                raise ApiError("남은 문장이 없습니다. 설정에서 사용 기록을 초기화하세요.")
            x = next(i for i in items if i["a"] == chosen[0])
        return new_game("g3", phrase_prompt(x), x["a"])
    if typ == "g4":
        chosen = pick(PASSAGES, "used_passages", 1)
        if chosen is None:
            raise ApiError("남은 장문이 없습니다. 설정에서 사용 기록을 초기화하세요.")
        return new_game("g4", chosen[0], chosen[0])
    if typ == "chosung":
        members = [m for m in st["rosters"]["members"] if re.search("[가-힣]", m)]
        if not members:
            raise ApiError("설정에서 한지회 회원 명단을 먼저 넣어 주세요.")
        left = [m for m in members if m not in st["used_members"]] or members
        name = random.choice(left)
        st["used_members"].append(name)
        cho = to_chosung(name)
        answers = {norm_name(m): m for m in members if to_chosung(m) == cho}
        return new_game("chosung", cho, " / ".join(answers.values()), answers=answers)
    if typ == "photo":
        photos = db.photos()
        if not photos:
            raise ApiError("설정에서 사진을 먼저 올려 주세요.")
        if body.get("photo_id"):
            p = next((p for p in photos if p["id"] == int(body["photo_id"])), None)
            if not p:
                raise ApiError("없는 사진입니다.")
        else:
            left = [p for p in photos if p["id"] not in st["used_photos"]]
            if not left:
                raise ApiError("모든 사진을 썼어요. 설정에서 사진 사용 기록을 비우세요.")
            p = random.choice(left)
        st["used_photos"].append(p["id"])
        names = [x.strip() for x in p["answer"].split("/") if x.strip()]
        return new_game("photo", f"/api/photo/{p['id']}", " / ".join(names), answers={norm_name(x): x for x in names})
    if typ in LIST_TYPES:
        pool = st["rosters"]["members"] if typ == "list_members" else attendee_names()
        if not pool:
            raise ApiError("정답 명단이 비어 있어요. 설정에서 명단을 넣거나 입장 체크인을 받아 주세요.")
        secs = max(10, int(body.get("seconds") or st["settings"]["list_seconds"]))
        g = new_game(typ, LABELS[typ], f"{len(pool)}명", answers={norm_name(x): x for x in pool},
                     accepted={}, entries={}, seconds=secs)
        g["ends_at"] = g["started_at"] + secs * 1000
        return g
    if typ == "echo":
        q = str(body.get("question") or "").strip()[:100]
        if not q:
            pool = st["questions"]["echo"]
            if not pool:
                raise ApiError("질문을 입력하거나 설정에 이구동성 질문을 넣어 주세요.")
            q = random.choice(pool)
        return new_game("echo", q, "", entries={})
    if typ == "ox":
        qs = st["questions"]["ox"]
        if not qs:
            raise ApiError("설정에서 OX 문제를 먼저 넣어 주세요.")
        secs = st["settings"]["ox_seconds"]
        g = new_game("ox", qs[0]["q"], qs[0]["a"], qs=list(qs), qi=0, phase="question", answers={},
                     alive={}, out=[], last_out=[], all_wrong=False, seconds=secs)
        g["deadline"] = g["started_at"] + secs * 1000
        return g
    raise ApiError("알 수 없는 게임")


def public_game(g, role):
    host = role == "host"
    pg = {k: g[k] for k in ("id", "type", "status", "started_at", "prompt")}
    pg["label"] = LABELS.get(g["type"], "")
    pg["rank_hidden"] = rank_hidden(g)
    pg["ranking"] = [] if pg["rank_hidden"] else game_ranking(g)
    t = g["type"]
    if t in FIRST_TYPES and pg["rank_hidden"]:  # 통과한 팀만 (순서 없이). 폰이 우리 팀 통과를 알 때만 쓴다
        pg["passed"] = sorted({s["team"] for s in g["subs"] if s["ok"]})
    if t in ("g3", "g4"):
        pg["total"] = len(g["answer"])
        if not pg["rank_hidden"]:
            pg["race"] = race(g)
    if t in LIST_TYPES:
        pg.update(ends_at=g["ends_at"], seconds=g["seconds"], players=len(g["entries"]), pool=len(g["answers"]))
        if host:
            scores = list_scores(g)
            names = {**g["answers"], **g["accepted"]}
            pg["matched"] = {str(team): sorted(names[n] for n in v["matched"]) for team, v in scores.items()}
            ok = set(g["answers"]) | set(g["accepted"])
            miss = {}
            for e in g["entries"].values():
                for raw, n in zip(e["items"], e["norm"]):
                    if n and n not in ok:
                        m = miss.setdefault(n, {"norm": n, "text": raw, "count": 0, "teams": set()})
                        m["count"] += 1
                        m["teams"].add(e["team"])
            pg["unmatched"] = sorted(
                ({**m, "teams": sorted(m["teams"])} for m in miss.values()), key=lambda m: -m["count"])[:60]
            pg["accepted"] = list(g["accepted"].values())
    if t == "echo":
        pg["players"] = len(g["entries"])
        if host and g["status"] != "running":
            teams = sorted({e["team"] for e in g["entries"].values()})
            pg["groups"] = {str(team): echo_groups(g, team) for team in teams}
    if t == "ox":
        q = g["qs"][g["qi"]]
        alive_by_team = {}
        for p in g["alive"].values():
            alive_by_team[str(p["team"])] = alive_by_team.get(str(p["team"]), 0) + 1
        pg.update(qi=g["qi"], qtotal=len(g["qs"]), phase=g["phase"], deadline=g["deadline"], seconds=g["seconds"],
                  alive=list(g["alive"]), alive_by_team=alive_by_team, answered=len(g["answers"]),
                  out_count=len(g["out"]), last_out=[f"{k.split(':', 1)[1]}" for k in g["last_out"]],
                  all_wrong=g["all_wrong"])
        pg["prompt"] = q["q"]
        if g["phase"] == "reveal" or g["status"] != "running":
            pg["correct"] = q["a"]
            if not host:
                pg["counts"] = {"O": sum(1 for a in g["answers"].values() if a == "O"),
                                "X": sum(1 for a in g["answers"].values() if a == "X")}
        if host:
            pg["counts"] = {"O": sum(1 for a in g["answers"].values() if a == "O"),
                            "X": sum(1 for a in g["answers"].values() if a == "X")}
    if host:
        pg["answer"] = g["answer"]
        pg["subs"] = g["subs"][-40:]
    else:
        if t in ("g4", "photo") or now_ms() < g["started_at"]:
            pg["prompt"] = None  # 장문·사진은 프로젝터에서만, 카운트다운 중엔 아무도
    return pg


def public_state(role):
    host = role == "host"
    s = {k: v for k, v in state.items() if k not in ("game", "rosters", "questions")}
    if state["game"]:
        s["game"] = public_game(state["game"], role)
    s["stats"] = {"checkins": db.checkin_count(), "letters": db.letter_count()}
    if host:
        s["remaining"] = {
            "words": len(WORDS) - len(set(state["used_words"]) & set(WORDS)),
            "phrases": len({x["a"] for x in phrase_list()} - set(state["used_phrases"])),
            "passages": len(PASSAGES) - len(set(state["used_passages"]) & set(PASSAGES)),
        }
        s["rosters"] = state["rosters"]
        s["questions"] = state["questions"]
        s["photos"] = [{**p, "used": p["id"] in state["used_photos"]} for p in db.photos()]
        s["attendee_count"] = len(attendee_names())
        s["ai"] = ai.available()[0]
    else:
        for k in ("log", "used_words", "used_phrases", "used_passages", "used_members", "used_photos", "g1"):
            s.pop(k, None)
    s["server_now"] = now_ms()
    s["build"] = BUILD
    return s


# 상태 응답 캐시: 폰 70대가 0.6초마다 물어도 바뀐 게 없으면 만들어 둔 바이트를 그대로 보낸다.
VER = [0]   # 상태가 바뀔 때마다 증가
LIVE = [0]  # 입력 진행률처럼 자주 바뀌는 값 (0.25초에 한 번만 다시 만든다)
_cache = {}
_tag = [0]


def cached_state(role):
    now = time.time()
    c = _cache.get(role)
    if c and c["ver"] == VER[0] and now < c["exp"] and (c["live"] == LIVE[0] or now - c["at"] < 0.25):
        return c
    data = json.dumps(public_state(role), ensure_ascii=False).encode("utf-8")
    exp = float("inf")
    g = state["game"]
    if g and g["status"] == "running" and now_ms() < g["started_at"]:
        exp = g["started_at"] / 1000  # 카운트다운이 끝나면 문제를 공개해야 하므로 다시 만든다
    _tag[0] += 1
    c = {"ver": VER[0], "live": LIVE[0], "at": now, "exp": exp, "data": data, "tag": str(_tag[0])}
    _cache[role] = c
    return c


# ---------------------------------------------------------------- 편지 · 추첨
def eligible_letters(exclude_won):
    won = set()
    if exclude_won:
        for d in db.draws():
            won |= {norm_name(w["author"]) for w in d["winners"]}
    by_author = {}
    for l in db.letters():
        if l["hidden"] or l["anonymous"] or not l["author"]:
            continue
        key = norm_name(l["author"])
        if key and key not in won:
            by_author[key] = l  # 같은 이름이면 나중 편지 하나만
    return list(by_author.values())


def winner_of(l, reason=""):
    return {"letter_id": l["id"], "author": l["author"], "to": l["to"], "body": l["body"], "reason": reason}


# ---------------------------------------------------------------- API
class ApiError(Exception):
    pass


def team_of(body):
    team = int(body["team"])
    if not 0 <= team < len(state["teams"]):
        raise ApiError("팀 번호 오류")
    return team, str(body.get("name", "")).strip()[:20] or "이름없음"


def api(path, body):
    """진행자 · 참가자 POST API. 전역 lock 안에서 불린다. (반환값, 상태 변경 여부)"""
    st = state
    # ---- 참가자 (공개)
    if path == "/api/checkin":
        name = str(body.get("name", "")).strip()[:20]
        device = str(body.get("device", "")).strip()[:64]
        if not name or not device:
            raise ApiError("이름을 입력해 주세요.")
        db.checkin(device, name)
        return {}, False
    if path == "/api/letter":
        device = str(body.get("device", "")).strip()[:64]
        text = str(body.get("body", "")).strip()[:2000]
        anonymous = bool(body.get("anonymous"))
        author = str(body.get("author", "")).strip()[:20]
        to = str(body.get("to", "")).strip()[:30] or "한지회에게"
        if not device:
            raise ApiError("기기 정보가 없어요. 새로고침해 주세요.")
        if len(text) < 2:
            raise ApiError("편지 내용을 써 주세요.")
        if not anonymous and not author:
            raise ApiError("이름을 써 주세요.")
        if author:
            db.checkin(device, author)
        return {"id": db.letter_upsert(device, author, anonymous, to, text)}, False
    if path == "/api/progress":
        return game_progress(body), False
    if path == "/api/submit":
        return game_submit(body), True

    # ---- 진행자
    if path == "/api/setup":
        n = max(2, min(30, int(body.get("teams", 4))))
        names = body.get("names") or []
        keep = {k: st[k] for k in ("rosters", "questions")}  # 명단·문제는 초기화해도 남긴다
        st.update(default_state())
        st.update(keep)
        st["setup"] = True
        st["rounds"] = max(1, int(body.get("rounds", 3)))
        st["title"] = str(body.get("title") or "").strip()[:30] or DEFAULT_TITLE
        st["teams"] = [
            {"name": (names[i].strip() if i < len(names) and names[i].strip() else f"{i + 1}팀"), "score": 0}
            for i in range(n)
        ]
        return {}, True
    if path == "/api/reset-test":  # 테스트 기록 지우기: 팀 이름·편지·명단·문제·설정만 남긴다
        keep = {k: st[k] for k in ("setup", "title", "rounds", "settings", "rosters", "questions")}
        teams = [{"name": t["name"], "score": 0} for t in st["teams"]]
        st.clear()
        st.update(default_state())
        st.update(keep)
        st["teams"] = teams
        db.wipe_test()
        return {}, True
    if path == "/api/reset":
        keep = {k: st[k] for k in ("rosters", "questions")}
        st.clear()
        st.update(default_state())
        st.update(keep)
        return {}, True
    if path == "/api/rosters":  # 팀 설정 전에도 넣을 수 있게
        if "members" in body:
            st["rosters"]["members"] = clean_lines(body["members"])
        if "attendees" in body:
            st["rosters"]["attendees"] = clean_lines(body["attendees"])
        if "echo" in body:
            st["questions"]["echo"] = clean_lines(body["echo"], 200, 100)
        if "ox" in body:
            qs = []
            for line in clean_lines(body["ox"], 200, 200):
                m = re.match(r"(.+?)\s*[|｜]\s*([OoXx○×])\s*$", line)
                if m:
                    qs.append({"q": m.group(1).strip(), "a": "O" if m.group(2) in "Oo○" else "X"})
            st["questions"]["ox"] = qs
        if "phrases" in body:
            st["questions"]["phrases"] = parse_phrases(body["phrases"])
        return {"ox": len(st["questions"]["ox"]), "phrases": len(st["questions"]["phrases"])}, True
    if not st["setup"]:
        raise ApiError("먼저 팀과 라운드를 설정하세요.")

    if path == "/api/settings":
        s = st["settings"]
        if "buttons" in body:
            s["buttons"] = [int(x) for x in body["buttons"] if int(x) > 0][:8] or [10]
        if "rank_points" in body:
            s["rank_points"] = [int(x) for x in body["rank_points"]][:30]
        for k, lo, hi in (("g1_seconds", 5, 600), ("g1_count", 5, 80), ("list_seconds", 10, 600), ("ox_seconds", 3, 120)):
            if k in body:
                s[k] = max(lo, min(hi, int(body[k])))
        if "names" in body:
            for i, name in enumerate(body["names"][: len(st["teams"])]):
                if name.strip():
                    st["teams"][i]["name"] = name.strip()
        if "rounds" in body:
            st["rounds"] = max(1, int(body["rounds"]))
        if "title" in body and str(body["title"]).strip():
            st["title"] = str(body["title"]).strip()[:30]
        return {}, True
    if path == "/api/score":
        team = int(body["team"])
        if not 0 <= team < len(st["teams"]):
            raise ApiError("팀 번호 오류")
        add_score(team, int(body["delta"]), body.get("note", "수동"))
        return {}, True
    if path == "/api/undo":
        if not st["log"]:
            raise ApiError("되돌릴 기록이 없습니다.")
        e = st["log"].pop()
        st["teams"][e["team"]]["score"] -= e["delta"]
        return {"undone": e}, True
    if path == "/api/round":
        st["round"] = max(1, min(st["rounds"], st["round"] + int(body.get("step", 1))))
        return {}, True

    # 게임1: 진행자 화면 전용
    if path == "/api/g1/start":
        words = pick(WORDS, "used_words", st["settings"]["g1_count"])
        if words is None:
            raise ApiError("남은 단어가 부족합니다. 설정에서 사용 기록을 초기화하세요.")
        st["g1"] = {"words": words, "started_at": now_ms(), "seconds": st["settings"]["g1_seconds"]}
        return {}, True
    if path == "/api/g1/clear":
        st["g1"] = None
        return {}, True
    if path == "/api/used/reset":
        kind = body.get("kind")
        kinds = ("words", "phrases", "passages", "members", "photos")
        for k in (kinds if kind == "all" else [kind] if kind in kinds else []):
            st["used_" + k] = []
        return {}, True

    # 폰 제출 게임 공통
    if path == "/api/game/start":
        st["game"] = start_game(body)
        return {}, True
    if path == "/api/game/end":
        g = st["game"]
        if g and g["status"] == "running":
            end_game(g)
        return {}, True
    if path == "/api/game/reveal":  # 명단 게임: 오타 인정을 마치고 결과 공개
        g = st["game"]
        if g and g["status"] == "ended":
            g["revealed"] = True
        return {}, True
    if path == "/api/game/apply":
        g = st["game"]
        if not g or g["status"] == "applied":
            raise ApiError("반영할 결과가 없습니다.")
        if g["status"] == "running":
            end_game(g)
        g["revealed"] = True
        label = LABELS.get(g["type"], "게임")
        for r in game_ranking(g):
            if r["points"]:
                who = f" ({r['name']})" if g["type"] in FIRST_TYPES and r.get("name") else ""
                add_score(r["team"], r["points"], f"{label} {r['rank']}등{who}")
        g["status"] = "applied"
        return {}, True
    if path == "/api/game/close":
        st["game"] = None
        return {}, True
    if path == "/api/game/accept":  # 명단 게임: 오타·별명 인정 / 취소
        g = st["game"]
        if not g or g["type"] not in LIST_TYPES:
            raise ApiError("명단 게임이 아닙니다.")
        n = norm_name(body.get("norm", ""))
        if body.get("undo"):
            g["accepted"].pop(n, None)
        elif n:
            g["accepted"][n] = str(body.get("text") or n)[:30]
        return {}, True
    if path == "/api/ox/reveal":
        g = st["game"]
        if not g or g["type"] != "ox" or g["status"] != "running":
            raise ApiError("진행 중인 OX 게임이 없습니다.")
        ox_reveal(g)
        return {"out": len(g["last_out"])}, True
    if path == "/api/ox/next":
        g = st["game"]
        if not g or g["type"] != "ox" or g["status"] != "running":
            raise ApiError("진행 중인 OX 게임이 없습니다.")
        if g["phase"] == "question":
            ox_reveal(g)
        if g["qi"] + 1 >= len(g["qs"]) or len(g["alive"]) <= 1:
            end_game(g)
            return {"ended": True}, True
        g["qi"] += 1
        g.update(phase="question", answers={}, last_out=[], all_wrong=False,
                 prompt=g["qs"][g["qi"]]["q"], answer=g["qs"][g["qi"]]["a"],
                 deadline=now_ms() + 1500 + g["seconds"] * 1000)
        return {}, True

    # 편지 관리
    if path == "/api/wipe":  # 편지·체크인·추첨 기록 전부 삭제
        if body.get("confirm") != "지우기":
            raise ApiError("확인 문구가 필요해요.")
        db.wipe()
        return {}, False
    if path == "/api/letter/hide":
        db.letter_hide(int(body["id"]), bool(body.get("hidden", True)))
        return {}, False
    if path == "/api/draw":
        n = max(1, min(50, int(body.get("n", 1))))
        method = body.get("method")
        exclude = bool(body.get("exclude_won", True))
        if method == "random":
            pool = eligible_letters(exclude)
            if not pool:
                raise ApiError("추첨할 편지가 없어요. (익명·숨김 편지와 이미 당첨된 사람은 제외)")
            chosen = secrets.SystemRandom().sample(pool, min(n, len(pool)))
            return {"draw": db.draw_add("random", "", [winner_of(l) for l in chosen])}, False
        if method == "manual":
            ids = [int(x) for x in body.get("ids", [])][:50]
            winners = []
            for i in ids:
                l = db.letter(i)
                if l and not l["anonymous"] and not l["hidden"] and l["author"]:
                    winners.append(winner_of(l))
            if not winners:
                raise ApiError("고른 편지가 없어요.")
            return {"draw": db.draw_add("manual", "", winners)}, False
        raise ApiError("알 수 없는 추첨 방식")
    if path == "/api/draw/delete":
        db.draw_delete(int(body["id"]))
        return {}, False
    if path == "/api/photo":
        m = re.match(r"data:image/(png|jpe?g|webp|gif);base64,(.+)", str(body.get("data", "")), re.S)
        answer = str(body.get("answer", "")).strip()[:60]
        if not m or not answer:
            raise ApiError("사진과 정답 이름이 필요해요.")
        raw = base64.b64decode(m.group(2))
        if len(raw) > 8 * 1024 * 1024:
            raise ApiError("사진이 너무 커요 (8MB 이하).")
        fname = f"{uuid.uuid4().hex}.{m.group(1).replace('jpeg', 'jpg')}"
        with open(os.path.join(PHOTO_DIR, fname), "wb") as f:
            f.write(raw)
        return {"id": db.photo_add(fname, answer)}, True
    if path == "/api/photo/delete":
        r = db.photo_delete(int(body["id"]))
        if r:
            try:
                os.remove(os.path.join(PHOTO_DIR, r["file"]))
            except OSError:
                pass
        return {}, True
    raise ApiError("없는 API")


def game_progress(body):
    """입력 중간 저장: 영타·장문은 진행률, 명단 게임은 쓴 이름 목록."""
    g = state["game"]
    if not g or g["status"] != "running" or int(body.get("game_id", 0)) != g["id"]:
        return {}
    team, name = team_of(body)
    text = str(body.get("text", ""))[:4000]
    if g["type"] in ("g3", "g4"):
        n = prefix_len(g["answer"], text.lstrip() if g["type"] == "g3" else text)
        g["live"][f"{team}:{name}"] = {"team": team, "name": name, "n": n}
        LIVE[0] += 1
    elif g["type"] in LIST_TYPES and now_ms() <= g["ends_at"] + 2000:
        store_list_entry(g, team, name, text)
        LIVE[0] += 1
    return {}


def store_list_entry(g, team, name, text):
    items = split_items(text)
    g["entries"][f"{team}:{name}"] = {"team": team, "name": name, "items": items,
                                      "norm": [norm_name(x) for x in items], "t": now_ms()}
    return len(items)


def game_submit(body):
    t = now_ms()  # 서버 도착 시각 기준으로 순위 결정
    g = state["game"]
    if not g or g["status"] != "running":
        raise ApiError("지금은 제출할 수 없습니다.")
    if t < g["started_at"]:
        raise ApiError("아직 시작 전이에요!")
    if int(body.get("game_id", 0)) != g["id"]:
        raise ApiError("문제가 바뀌었습니다. 화면을 새로고침하세요.")
    team, name = team_of(body)
    key = f"{team}:{name}"
    text = str(body.get("text", ""))
    typ = g["type"]

    if typ in LIST_TYPES:
        if t > g["ends_at"] + 2000:
            raise ApiError("시간이 끝났어요.")
        return {"saved": store_list_entry(g, team, name, text[:4000])}
    if typ == "echo":
        ans = text.strip()[:40]
        if not norm_name(ans):
            raise ApiError("답을 써 주세요.")
        g["entries"][key] = {"team": team, "name": name, "answer": ans, "norm": norm_name(ans), "t": t}
        return {"saved": True}
    if typ == "ox":
        choice = text.strip().upper()[:1]
        if choice not in ("O", "X"):
            raise ApiError("O 또는 X를 골라 주세요.")
        if g["phase"] != "question" or t > g["deadline"] + 500:
            raise ApiError("이번 문제는 마감됐어요.")
        if key not in g["alive"]:
            if g["qi"] == 0 and not any(o["team"] == team and o["name"] == name for o in g["out"]):
                g["alive"][key] = {"team": team, "name": name}  # 첫 문제에서 참가
            else:
                raise ApiError("이미 탈락했어요. 다음 판을 노려요!")
        g["answers"][key] = choice
        return {"saved": True}

    # 팀별 첫 정답 게임
    err = None
    if typ == "g3":
        ok = norm_space(text) == norm_space(g["answer"])
    elif typ == "g4":
        a, b = g["answer"].rstrip(), text.rstrip()
        ok = a == b
        if not ok:
            err = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
    else:  # chosung, photo
        ok = norm_name(text) in g["answers"]
    g["subs"].append({"team": team, "name": name, "text": text[:2000], "ok": ok, "t": t, "err": err})
    if rank_hidden(g):
        return {"correct": ok, "err": err, "rank": None, "hidden": True, "elapsed": t - g["started_at"]}
    rank = next((r["rank"] for r in first_ranking(g) if r["team"] == team), None)
    return {"correct": ok, "err": err, "rank": rank, "elapsed": t - g["started_at"]}


def draw_ai(body):
    """AI 추첨: Claude 호출 동안 전역 lock을 잡지 않는다 (다른 요청이 멈추지 않게)."""
    n = max(1, min(20, int(body.get("n", 1))))
    criteria = str(body.get("criteria") or "").strip()[:200] or "가장 진심이 담기고 감동적인 편지"
    with lock:
        pool = eligible_letters(bool(body.get("exclude_won", True)))
    if not pool:
        raise ApiError("추첨할 편지가 없어요. (익명·숨김 편지와 이미 당첨된 사람은 제외)")
    if len(pool) <= n:
        picks = [{"letter_id": l["id"], "reason": "편지를 쓴 모두가 당첨!"} for l in pool]
    else:
        try:
            picks = ai.pick_letters([{"id": l["id"], "to": l["to"], "body": l["body"]} for l in pool], n, criteria)
        except ai.AiError as e:
            raise ApiError(str(e))
    by_id = {l["id"]: l for l in pool}
    winners, seen = [], set()
    for p in picks:
        lid = p.get("letter_id")
        if lid in by_id and lid not in seen:
            seen.add(lid)
            winners.append(winner_of(by_id[lid], str(p.get("reason", ""))[:120]))
        if len(winners) >= n:
            break
    if not winners:
        raise ApiError("AI가 편지를 고르지 못했어요. 다시 시도해 주세요.")
    with lock:
        return {"draw": db.draw_add("ai", criteria, winners)}


# ---------------------------------------------------------------- HTTP
PUBLIC_POST = {"/api/submit", "/api/progress", "/api/checkin", "/api/letter", "/api/login"}
HOST_PAGES = {"/", "/host.html", "/print", "/print.html"}


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # keep-alive: 폰들이 매번 연결을 새로 맺지 않게
    timeout = 30
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
    }

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=STATIC, **kw)

    def log_message(self, fmt, *args):
        pass

    def is_host(self):
        if not HOST_PASSWORD:
            return True
        m = re.search(r"(?:^|;\s*)host=([0-9a-f]+)", self.headers.get("Cookie", ""))
        return bool(m) and hmac.compare_digest(m.group(1), HOST_TOKEN)

    def send_bytes(self, code, data, ctype, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, code, obj, extra=None):
        self.send_bytes(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", extra)

    def redirect(self, to):
        self.send_response(302)
        self.send_header("Location", to)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def base_url(self):
        return PUBLIC_URL or f"http://{lan_ip()}:{PORT}"

    def do_GET(self):
        p = urlparse(self.path)
        q = parse_qs(p.query or "")
        path = p.path
        if path == "/api/state":
            role = "host" if q.get("role") == ["host"] else "play"
            if role == "host" and not self.is_host():
                return self.send_json(401, {"ok": False, "error": "로그인이 필요해요."})
            with lock:
                c = cached_state(role)
            now = str(now_ms())
            if q.get("v") == [c["tag"]]:
                return self.send_json(200, {"same": True}, {"X-Server-Now": now, "X-State-Tag": c["tag"]})
            return self.send_bytes(200, c["data"], "application/json; charset=utf-8",
                                   {"X-Server-Now": now, "X-State-Tag": c["tag"]})
        if path == "/api/info":
            base = self.base_url()
            return self.send_json(200, {"url": base + "/play", "play": base + "/play", "hello": base + "/hello",
                                        "public": bool(PUBLIC_URL)})
        if path == "/api/letter/mine":
            device = (q.get("device") or [""])[0][:64]
            return self.send_json(200, {"ok": True, "letter": db.letter_mine(device) if device else None})
        if path.startswith("/api/"):
            if not self.is_host():
                return self.send_json(401, {"ok": False, "error": "로그인이 필요해요."})
            if path == "/api/letters":
                return self.send_json(200, {"ok": True, "letters": db.letters(), "draws": db.draws(),
                                            "checkins": db.checkin_names(), "ai": ai.available()})
            if path == "/api/letters.csv":
                buf = io.StringIO()
                w = csv.writer(buf)
                w.writerow(["번호", "작성 시각", "받는 사람", "보낸 사람", "익명", "숨김", "내용"])
                for l in db.letters():
                    w.writerow([l["id"], time.strftime("%Y-%m-%d %H:%M", time.localtime(l["created_at"] / 1000)),
                                l["to"], l["author"] or "익명", "O" if l["anonymous"] else "", "O" if l["hidden"] else "",
                                l["body"]])
                return self.send_bytes(200, ("﻿" + buf.getvalue()).encode("utf-8"), "text/csv; charset=utf-8",
                                       {"Content-Disposition": "attachment; filename=letters.csv"})
            m = re.match(r"/api/photo/(\d+)$", path)
            if m:
                r = db.photo(int(m.group(1)))
                fp = os.path.join(PHOTO_DIR, r["file"]) if r else ""
                if not r or not os.path.exists(fp):
                    return self.send_json(404, {"ok": False})
                ext = r["file"].rsplit(".", 1)[-1]
                with open(fp, "rb") as f:
                    data = f.read()
                return self.send_bytes(200, data, "image/" + ("jpeg" if ext == "jpg" else ext))
            return self.send_json(404, {"ok": False, "error": "없는 API"})
        if path in HOST_PAGES and not self.is_host():
            return self.redirect("/login")
        if path in ("/", ""):
            self.path = "/host.html"
        elif path in ("/play", "/play/"):
            self.path = "/play.html"
        elif path in ("/hello", "/hello/"):
            self.path = "/hello.html"
        elif path in ("/print", "/print/"):
            self.path = "/print.html"
        elif path in ("/login", "/login/"):
            self.path = "/login.html"
        super().do_GET()

    def do_HEAD(self):
        self.do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 12 * 1024 * 1024:
                raise ApiError("요청이 너무 커요.")
            body = json.loads(self.rfile.read(n) or b"{}")
            if path == "/api/login":
                if not HOST_PASSWORD:
                    return self.send_json(200, {"ok": True})
                if not hmac.compare_digest(str(body.get("password", "")).encode(), HOST_PASSWORD.encode()):
                    time.sleep(0.5)
                    raise ApiError("비밀번호가 달라요.")
                secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
                return self.send_json(200, {"ok": True}, {
                    "Set-Cookie": f"host={HOST_TOKEN}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax{secure}"})
            if path not in PUBLIC_POST and not self.is_host():
                return self.send_json(401, {"ok": False, "error": "진행자 로그인이 필요해요."})
            if path == "/api/draw" and body.get("method") == "ai":
                return self.send_json(200, {"ok": True, **draw_ai(body)})
            with lock:
                res, changed = api(path, body)
                if changed:
                    save()
                if path != "/api/progress":
                    VER[0] += 1
            self.send_json(200, {"ok": True, **res})
        except ApiError as e:
            self.send_json(400, {"ok": False, "error": str(e)})
        except (ValueError, KeyError, TypeError) as e:
            self.send_json(400, {"ok": False, "error": f"잘못된 요청: {e}"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256  # 동시에 몰리는 연결을 받아 둘 대기열


_lan = {"ip": None, "at": 0}


def lan_ip():
    """폰이 접속할 와이파이/유선 IP (5초 캐시). VPN(점대점 터널) 주소는 제외한다."""
    if _lan["ip"] and time.time() - _lan["at"] < 5:
        return _lan["ip"]
    ip = "127.0.0.1"
    try:
        import subprocess
        out = subprocess.run(["ifconfig"], capture_output=True, text=True, timeout=2).stdout
        cands = []
        for line in out.splitlines():
            m = re.match(r"\s*inet (\d+\.\d+\.\d+\.\d+) ", line)
            if not m or "-->" in line or m.group(1).startswith(("127.", "169.254.")):
                continue
            cands.append(m.group(1))
        ip = next((c for prefix in ("192.168.", "172.", "10.") for c in cands if c.startswith(prefix)),
                  cands[0] if cands else None)
        if not ip:
            raise OSError
    except Exception:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("10.255.255.255", 1))  # 실제 전송 없음, 라우팅용 IP만 확인
            ip = s.getsockname()[0]
            s.close()
        except Exception:
            ip = "127.0.0.1"
    _lan.update(ip=ip, at=time.time())
    return ip


if __name__ == "__main__":
    srv = Server(("0.0.0.0", PORT), Handler)
    print(f"단어 {len(WORDS)}개 / 영타 문장 {len(PHRASES)}개 / 장문 {len(PASSAGES)}개 로드")
    print(f"데이터 저장 위치: {DATA_DIR}")
    if PUBLIC_URL:
        print(f"공개 주소   : {PUBLIC_URL}  (진행자 비밀번호 {'설정됨' if HOST_PASSWORD else '없음 — HOST_PASSWORD를 꼭 설정하세요'})")
    else:
        print(f"진행자 화면 : http://localhost:{PORT}")
        print(f"참가자 접속 : http://{lan_ip()}:{PORT}/play")
        print(f"입장 편지   : http://{lan_ip()}:{PORT}/hello")
    print("종료: Ctrl+C")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
