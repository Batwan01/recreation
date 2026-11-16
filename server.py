#!/usr/bin/env python3
"""레크레이션 스코어보드 로컬 서버 (Python 표준 라이브러리만 사용).

실행: python3 server.py [포트]
진행자: http://localhost:8000
참가자: http://<노트북IP>:8000/play  (같은 와이파이)
"""
import json
import os
import random
import re
import socket
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
DATA = os.path.join(BASE, "data")
STATE_FILE = os.path.join(BASE, "state.json")
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

lock = threading.Lock()


def load_json(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return json.load(f)


WORDS = list(dict.fromkeys(w.strip() for w in load_json("words.json") if 2 <= len(w.strip()) <= 4))
PHRASES = list(dict.fromkeys(p.strip() for p in load_json("phrases.json")))
PASSAGES = list(dict.fromkeys(p.strip() for p in load_json("passages.json")))

# ---------------------------------------------------------------- 한글 → 두벌식 영타
CHO = "rRseEfaqQtTdwWczxvg"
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


# ---------------------------------------------------------------- 상태
def default_state():
    return {
        "setup": False,
        "teams": [],
        "rounds": 3,
        "round": 1,
        "settings": {"buttons": [10, 20, 30, 40], "rank_points": [40, 30, 20, 10], "g1_seconds": 60, "g1_count": 50},
        "log": [],
        "used_words": [],
        "used_phrases": [],
        "used_passages": [],
        "g1": None,
        "game": None,
    }


def load_state():
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, encoding="utf-8") as f:
                s = json.load(f)
            base = default_state()
            base.update(s)
            return base
        except Exception:
            pass
    return default_state()


state = load_state()


def save():
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, STATE_FILE)


def now_ms():
    return int(time.time() * 1000)


def norm_space(s):
    return re.sub(r"\s+", " ", s).strip()


def ranking(game):
    """팀당 첫 정답 1명, 서버 도착 시각 순."""
    seen, out = set(), []
    for s in sorted((s for s in game["subs"] if s["ok"]), key=lambda s: s["t"]):
        if s["team"] in seen:
            continue
        seen.add(s["team"])
        out.append(s)
    pts = state["settings"]["rank_points"]
    first = out[0]["t"] if out else 0
    return [
        {
            "rank": i + 1,
            "team": s["team"],
            "name": s["name"],
            "elapsed": s["t"] - game["started_at"],
            "gap": s["t"] - first,
            "points": pts[i] if i < len(pts) else 0,
        }
        for i, s in enumerate(out)
    ]


def add_score(team, delta, note):
    state["teams"][team]["score"] += delta
    state["log"].append({"t": now_ms(), "team": team, "delta": delta, "note": note, "round": state["round"]})


def pick(pool, used_key, n):
    used = set(state[used_key])
    left = [x for x in pool if x not in used]
    if len(left) < n:
        return None
    chosen = random.sample(left, n)
    state[used_key].extend(chosen)
    return chosen


def public_state(role):
    s = dict(state)
    g = state["game"]
    if g:
        pg = {k: g[k] for k in ("id", "type", "status", "started_at", "prompt")}
        pg["ranking"] = ranking(g)
        if role == "host":
            pg["answer"] = g["answer"]
            pg["subs"] = g["subs"][-40:]
        elif g["type"] == "g4":
            pg["prompt"] = None  # 장문은 진행자 화면에서만
        s["game"] = pg
    s["remaining"] = {
        "words": len(WORDS) - len(set(state["used_words"]) & set(WORDS)),
        "phrases": len(PHRASES) - len(set(state["used_phrases"]) & set(PHRASES)),
        "passages": len(PASSAGES) - len(set(state["used_passages"]) & set(PASSAGES)),
    }
    if role != "host":
        for k in ("log", "used_words", "used_phrases", "used_passages", "g1"):
            s.pop(k, None)
    s["server_now"] = now_ms()
    return s


# ---------------------------------------------------------------- API
class ApiError(Exception):
    pass


def api(path, body):
    st = state
    if path == "/api/setup":
        n = max(2, min(20, int(body.get("teams", 4))))
        names = body.get("names") or []
        st.update(default_state())
        st["setup"] = True
        st["rounds"] = max(1, int(body.get("rounds", 3)))
        st["teams"] = [
            {"name": (names[i].strip() if i < len(names) and names[i].strip() else f"{i + 1}팀"), "score": 0}
            for i in range(n)
        ]
        return {}
    if path == "/api/reset":
        st.clear()
        st.update(default_state())
        return {}
    if not st["setup"]:
        raise ApiError("먼저 팀과 라운드를 설정하세요.")

    if path == "/api/settings":
        s = st["settings"]
        if "buttons" in body:
            s["buttons"] = [int(x) for x in body["buttons"] if int(x) > 0][:8] or [10]
        if "rank_points" in body:
            s["rank_points"] = [int(x) for x in body["rank_points"]][:20]
        if "g1_seconds" in body:
            s["g1_seconds"] = max(5, int(body["g1_seconds"]))
        if "g1_count" in body:
            s["g1_count"] = max(5, min(80, int(body["g1_count"])))
        if "names" in body:
            for i, name in enumerate(body["names"][: len(st["teams"])]):
                if name.strip():
                    st["teams"][i]["name"] = name.strip()
        if "rounds" in body:
            st["rounds"] = max(1, int(body["rounds"]))
        return {}
    if path == "/api/score":
        team = int(body["team"])
        if not 0 <= team < len(st["teams"]):
            raise ApiError("팀 번호 오류")
        add_score(team, int(body["delta"]), body.get("note", "수동"))
        return {}
    if path == "/api/undo":
        if not st["log"]:
            raise ApiError("되돌릴 기록이 없습니다.")
        e = st["log"].pop()
        st["teams"][e["team"]]["score"] -= e["delta"]
        return {"undone": e}
    if path == "/api/round":
        st["round"] = max(1, min(st["rounds"], st["round"] + int(body.get("step", 1))))
        return {}

    # 게임1: 진행자 화면 전용
    if path == "/api/g1/start":
        words = pick(WORDS, "used_words", st["settings"]["g1_count"])
        if words is None:
            raise ApiError("남은 단어가 부족합니다. 설정에서 사용 기록을 초기화하세요.")
        st["g1"] = {"words": words, "started_at": now_ms(), "seconds": st["settings"]["g1_seconds"]}
        return {}
    if path == "/api/g1/clear":
        st["g1"] = None
        return {}
    if path == "/api/used/reset":
        kind = body.get("kind")
        if kind in ("words", "phrases", "passages"):
            st["used_" + kind] = []
        return {}

    # 게임3 / 게임4: 폰 제출
    if path == "/api/game/start":
        typ = body.get("type")
        if typ == "g3":
            chosen = pick(PHRASES, "used_phrases", 1)
            if chosen is None:
                raise ApiError("남은 문장이 없습니다. 설정에서 사용 기록을 초기화하세요.")
            answer, prompt = chosen[0], to_qwerty(chosen[0])
        elif typ == "g4":
            chosen = pick(PASSAGES, "used_passages", 1)
            if chosen is None:
                raise ApiError("남은 장문이 없습니다. 설정에서 사용 기록을 초기화하세요.")
            answer = prompt = chosen[0]
        else:
            raise ApiError("알 수 없는 게임")
        st["game"] = {
            "id": now_ms(), "type": typ, "status": "running", "started_at": now_ms(),
            "prompt": prompt, "answer": answer, "subs": [],
        }
        return {}
    if path == "/api/game/end":
        if st["game"] and st["game"]["status"] == "running":
            st["game"]["status"] = "ended"
        return {}
    if path == "/api/game/apply":
        g = st["game"]
        if not g or g["status"] == "applied":
            raise ApiError("반영할 결과가 없습니다.")
        label = "영타 맞추기" if g["type"] == "g3" else "장문 입력"
        for r in ranking(g):
            if r["points"]:
                add_score(r["team"], r["points"], f"{label} {r['rank']}등 ({r['name']})")
        g["status"] = "applied"
        return {}
    if path == "/api/game/close":
        st["game"] = None
        return {}
    if path == "/api/submit":
        t = now_ms()  # 서버 도착 시각 기준으로 순위 결정
        g = st["game"]
        if not g or g["status"] != "running":
            raise ApiError("지금은 제출할 수 없습니다.")
        if int(body.get("game_id", 0)) != g["id"]:
            raise ApiError("문제가 바뀌었습니다. 화면을 새로고침하세요.")
        team = int(body["team"])
        if not 0 <= team < len(st["teams"]):
            raise ApiError("팀 번호 오류")
        name = str(body.get("name", "")).strip()[:20] or "이름없음"
        text = str(body.get("text", ""))
        if g["type"] == "g3":
            ok = norm_space(text) == norm_space(g["answer"])
            err = None
        else:
            a, b = g["answer"].rstrip(), text.rstrip()
            ok = a == b
            err = None
            if not ok:
                err = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
        g["subs"].append({"team": team, "name": name, "text": text[:2000], "ok": ok, "t": t, "err": err})
        rank = next((r["rank"] for r in ranking(g) if r["team"] == team), None)
        return {"correct": ok, "err": err, "rank": rank, "elapsed": t - g["started_at"]}
    raise ApiError("없는 API")


class Handler(SimpleHTTPRequestHandler):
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

    def send_json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        p = urlparse(self.path)
        if p.path == "/api/state":
            role = "host" if "role=host" in (p.query or "") else "play"
            with lock:
                self.send_json(200, public_state(role))
            return
        if p.path == "/api/info":
            self.send_json(200, {"url": f"http://{lan_ip()}:{PORT}/play"})
            return
        if p.path in ("/", ""):
            self.path = "/host.html"
        elif p.path in ("/play", "/play/"):
            self.path = "/play.html"
        super().do_GET()

    def do_POST(self):
        p = urlparse(self.path)
        try:
            n = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(n) or b"{}")
            with lock:
                res = api(p.path, body)
                save()
            self.send_json(200, {"ok": True, **res})
        except ApiError as e:
            self.send_json(400, {"ok": False, "error": str(e)})
        except (ValueError, KeyError, TypeError) as e:
            self.send_json(400, {"ok": False, "error": f"잘못된 요청: {e}"})


def lan_ip():
    """폰이 접속할 와이파이/유선 IP. VPN(점대점 터널) 주소는 제외한다."""
    try:
        import subprocess
        out = subprocess.run(["ifconfig"], capture_output=True, text=True, timeout=2).stdout
        cands = []
        for line in out.splitlines():
            m = re.match(r"\s*inet (\d+\.\d+\.\d+\.\d+) ", line)
            if not m or "-->" in line or m.group(1).startswith(("127.", "169.254.")):
                continue
            cands.append(m.group(1))
        # 공유기에서 흔한 대역 우선
        for prefix in ("192.168.", "172.", "10."):
            for ip in cands:
                if ip.startswith(prefix):
                    return ip
        if cands:
            return cands[0]
    except Exception:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # 실제 전송 없음, 라우팅용 IP만 확인
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


if __name__ == "__main__":
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"단어 {len(WORDS)}개 / 영타 문장 {len(PHRASES)}개 / 장문 {len(PASSAGES)}개 로드")
    print(f"진행자 화면 : http://localhost:{PORT}")
    print(f"참가자 접속 : http://{lan_ip()}:{PORT}/play")
    print("종료: Ctrl+C")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
