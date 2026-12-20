"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let S = null;          // 서버 상태
let clockOffset = 0;   // 서버시각 - 로컬시각
let tab = location.hash.slice(1) || localStorage.getItem("host-tab") || "board";
const sig = {};        // 섹션별 마지막 렌더 시그니처

async function post(path, body = {}, quiet) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (r.status === 401) { location.href = "/login"; throw new Error("login"); }
  const j = await r.json();
  if (!j.ok && quiet) throw new Error(j.error);
  if (!j.ok) { toast(j.error || "오류"); throw new Error(j.error); }
  await refresh();
  return j;
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), 2200);
}
const serverNow = () => Date.now() + clockOffset;
const fmtSec = (ms) => (ms / 1000).toFixed(2) + "초";
function fmtClock(sec) {
  sec = Math.max(0, Math.ceil(sec));
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}
function changed(key, value) {
  const v = JSON.stringify(value);
  if (sig[key] === v) return false;
  sig[key] = v;
  return true;
}

let stateTag = "";
async function refresh() {
  try {
    const r = await fetch("/api/state?role=host&v=" + stateTag, { cache: "no-store" });
    if (r.status === 401) { location.href = "/login"; return; }
    const j = await r.json();
    clockOffset = +r.headers.get("X-Server-Now") - Date.now();
    if (!j.same) { S = j; stateTag = r.headers.get("X-State-Tag") || ""; checkBuild(j.build); }
    render();
  } catch (e) { /* 서버 재시작 중 */ }
}

// ------------------------------------------------------------ 온보딩
function renderOnboardNames() {
  const n = +$("#ob-teams").value || 2;
  const box = $("#ob-names");
  const old = $$("input", box).map((i) => i.value);
  box.innerHTML = "";
  for (let i = 0; i < n; i++) {
    const inp = document.createElement("input");
    inp.type = "text";
    inp.placeholder = `${i + 1}팀`;
    inp.value = old[i] || "";
    box.appendChild(inp);
  }
}
$$("[data-step]").forEach((b) => b.addEventListener("click", () => {
  const inp = $("#ob-" + b.dataset.step);
  inp.value = Math.max(+inp.min, Math.min(+inp.max, (+inp.value || 0) + +b.dataset.d));
  if (b.dataset.step === "teams") renderOnboardNames();
}));
$("#ob-teams").addEventListener("input", renderOnboardNames);
$("#ob-start").addEventListener("click", () => post("/api/setup", {
  teams: +$("#ob-teams").value,
  rounds: +$("#ob-rounds").value,
  title: $("#ob-title").value,
  names: $$("#ob-names input").map((i) => i.value),
}));

// ------------------------------------------------------------ 탭
function setTab(t) {
  tab = t;
  localStorage.setItem("host-tab", t);
  $$(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  $$(".view").forEach((v) => v.classList.toggle("on", v.id === "v-" + t));
  Object.keys(sig).forEach((k) => delete sig[k]);
  if (t !== "board" && padTeam !== null) closePad();
  render();
}
$$(".tabs button").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
$("#round-prev").addEventListener("click", () => post("/api/round", { step: -1 }));
$("#round-next").addEventListener("click", () => post("/api/round", { step: 1 }));

// ------------------------------------------------------------ 렌더
function render() {
  if (!S) return;
  $("#onboard").classList.toggle("hidden", S.setup);
  $("#app").classList.toggle("hidden", !S.setup);
  if (!S.setup) {
    if (!$("#ob-names").children.length) renderOnboardNames();
    return;
  }
  $("#round-label").textContent = `R${S.round} / ${S.rounds}`;
  $("#brand").textContent = S.title || "점수판";
  document.title = S.title || "점수판";
  checkLead();
  revealWatch(S.game);
  if (tab === "board") renderBoard();
  if (tab === "g1") renderG1();
  if (tab === "g3" || tab === "g4") renderTyping(tab);
  if (tab === "loyalty") renderLoyalty();
  if (tab === "letters") renderLetters();
  if (tab === "lottery") renderLottery();
  if (tab === "settings") { renderSettings(); renderRosters(); }
}

// ------------------------------------------------------------ 스코어보드
function countUp(el, from, to, silent) {
  const t0 = performance.now(), dur = Math.min(900, 250 + Math.abs(to - from) * 8);
  (function step(now) {
    const k = Math.min(1, (now - t0) / dur);
    el.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  })(t0);
  if (to > from && !silent) FX.play("score");
}
// 1위가 바뀌면 화면 전체에 알림
let lastLeaders = null;
function checkLead() {
  const top = Math.max(...S.teams.map((t) => t.score));
  const anyScore = S.teams.some((t) => t.score !== 0);
  const leaders = anyScore ? S.teams.map((t, i) => (t.score === top ? i : -1)).filter((i) => i >= 0) : [];
  const key = leaders.join(",");
  if (lastLeaders !== null && key !== lastLeaders && leaders.length && leaders.length < S.teams.length) {
    if (leaders.length === 1) {
      const wasLeading = lastLeaders.split(",").includes(String(leaders[0]));
      const msg = !lastLeaders ? "1등 등극!" : wasLeading ? "단독 1등!" : "1등 탈환!";
      FX.banner(`<small>👑 NEW LEADER</small><b>${esc(S.teams[leaders[0]].name)}</b><strong>${msg}</strong>`, "lead", 3200);
      FX.play("flip");
      FX.confetti(140);
    } else {
      FX.banner(`<small>👑 접전</small><b>${leaders.map((i) => esc(S.teams[i].name)).join(" · ")}</b><strong>공동 1등!</strong>`, "lead", 3000);
      FX.play("overtake");
    }
  }
  lastLeaders = key;
}
// 무대: 1~3위는 시상대, 나머지는 줄. 모든 팀 카드는 한 겹에 떠 있고 자리만 바뀐다.
const SB = { els: {}, order: {}, shown: {}, moved: {} };
const GAP = 12;
function sortedTeams() {
  return S.teams.map((t, i) => ({ i, t })).sort((a, b) => b.t.score - a.t.score || a.i - b.i);
}
// 공동 1등이 두 팀이면 다음 팀은 3등
const placeOf = (score) => 1 + S.teams.filter((t) => t.score > score).length;
let boardMode = localStorage.getItem("board-mode") === "open" ? "open" : "hidden";
function setKind(el, kind) {
  if (el.dataset.kind === kind) return;
  el.classList.remove("pod", "p1", "p2", "p3", "line");
  el.classList.add(...kind.split(" "));
  el.dataset.kind = kind;
}
function layoutStage() {
  const stage = $("#stage");
  const W = stage.clientWidth;
  if (!W || !S) return;
  const n = S.teams.length;
  const H = Math.max(440, innerHeight - stage.getBoundingClientRect().top - 74);
  stage.style.height = H + "px";

  const list = sortedTeams();
  const top = list[0].t.score;
  const anyScore = S.teams.some((t) => t.score !== 0);
  const lo = Math.min(0, ...list.map((x) => x.t.score));
  const span = Math.max(1, top - lo);
  const reach = Math.max(...S.settings.buttons, ...S.settings.rank_points.slice(0, 1), 10); // 한 번에 뒤집을 수 있는 점수
  const now = Date.now();

  // 자리 계산
  const pc = Math.min(3, n), m = n - pc;
  const P = m === 0 ? H : m <= 3 ? H * 0.56 : m <= 7 ? H * 0.46 : m <= 16 ? H * 0.38 : H * 0.33;
  let cols = m > 6 ? 2 : 1;
  let rows = Math.ceil(m / cols) || 1;
  while (cols < 4 && m > 10 && (H - P - GAP) / rows < 46) { cols++; rows = Math.ceil(m / cols); }
  const rowH = Math.min(84, (H - P - GAP) / rows);
  const cardW = Math.min(400, (W - GAP * 2) / 3);
  const podX0 = (W - (cardW * 3 + GAP * 2)) / 2;
  const podSlot = [1, 0, 2]; // 2등-1등-3등 순서로 놓기 위한 x 칸
  const podH = [P, P * 0.84, P * 0.72];
  const colW = (W - GAP * (cols - 1)) / cols;

  list.forEach(({ i, t }, idx) => {
    let el = SB.els[i];
    if (!el || !el.isConnected) {
      el = document.createElement("div");
      el.className = "tcard";
      el.dataset.team = i;
      el.innerHTML = `<div class="fill"></div><div class="rk num"></div><div class="nm"><b></b><i class="mv"></i></div>
        <div class="sc num"></div><div class="gp"></div>`;
      stage.appendChild(el);
      SB.els[i] = el;
    }
    let x, y, w, h;
    if (idx < pc) {
      w = cardW; h = podH[idx];
      x = podX0 + podSlot[idx] * (cardW + GAP); y = P - h;
      setKind(el, `pod p${idx + 1}`);
    } else {
      const k = idx - pc, c = Math.floor(k / rows), r = k % rows;
      w = colW; h = rowH - 8;
      x = c * (colW + GAP); y = P + GAP + r * rowH;
      setKind(el, "line");
    }
    el.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;--h:${h}px;--tc:${teamColor(i)};z-index:${n - idx};--d:${(n - 1 - idx) * 90}ms`;

    // 순위 변동
    const prev = SB.order[i];
    if (prev !== undefined && idx !== prev) {
      SB.moved[i] = { d: prev - idx, until: now + 6000 };
      if (idx < prev) el.classList.add("up");
    }
    SB.order[i] = idx;
    const mv = SB.moved[i] && SB.moved[i].until > now ? SB.moved[i].d : 0;

    // 접전 표시
    const place = placeOf(t.score);
    const above = idx > 0 ? list[idx - 1].t.score : null;
    const below = idx < n - 1 ? list[idx + 1].t.score : null;
    const leader = anyScore && t.score === top;
    let tag = "", cls = "";
    if (!anyScore) tag = "";
    else if ((above !== null && above === t.score) || (below !== null && below === t.score)) { tag = "동점"; cls = "tie"; }
    else if (leader) {
      const margin = below === null ? Infinity : top - below;
      if (margin <= reach) { tag = `${margin}점 차 추격 중`; cls = "hot"; } else if (below !== null) tag = `${margin}점 앞섬`;
    } else {
      const gap = above - t.score;
      if (gap <= reach) { tag = `역전까지 ${gap}점`; cls = "hot"; } else tag = `위 팀과 ${gap}점`;
    }
    el.classList.toggle("lead", leader);
    el.classList.toggle("hot", cls === "hot");
    el.classList.toggle("tie", cls === "tie");
    el.classList.toggle("sel", padTeam === i);
    el.querySelector(".rk").textContent = anyScore ? place : "–";
    el.querySelector(".nm b").textContent = t.name;
    const mEl = el.querySelector(".mv");
    mEl.textContent = mv ? (mv > 0 ? "▲" : "▼") + Math.abs(mv) : "";
    mEl.className = "mv " + (mv > 0 ? "up" : "down");
    el.querySelector(".fill").style.width = anyScore ? ((t.score - lo) / span) * 100 + "%" : "0%";
    const sEl = el.querySelector(".sc");
    if (SB.shown[i] === undefined) sEl.textContent = t.score;
    else if (SB.shown[i] !== t.score) {
      countUp(sEl, SB.shown[i], t.score);
      el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump");
    }
    SB.shown[i] = t.score;
    el.querySelector(".gp").textContent = tag;
  });
}
$("#stage").addEventListener("click", (e) => {
  const c = e.target.closest(".tcard");
  if (c) openPad(+c.dataset.team);
});
$("#stage").addEventListener("animationend", (e) => e.target.classList.remove("up", "bump"));
setInterval(() => S && S.setup && tab === "board" && boardMode === "open" && layoutStage(), 1000); // 화살표 만료
window.addEventListener("resize", () => tab === "board" && S && (boardMode === "open" ? layoutStage() : fitTiles()));

function renderBoard() {
  const open = boardMode === "open";
  $("#stage").classList.toggle("hidden", !open);
  $("#tiles").classList.toggle("hidden", open);
  $("#mode-toggle").textContent = open ? "순위 숨기기" : "최종 순위 공개";
  $("#stage-eyebrow").textContent = open ? "FINAL RANKING" : "순위 비공개";
  $("#stage-title").textContent = open ? "최종 순위" : "누가 1등일까?";
  if (open) layoutStage(); else renderTiles();
  $("#stage-round").textContent = `${S.round} / ${S.rounds}`;
  if (padTeam !== null) paintPad();
  if (!changed("board", [S.teams, S.log.length])) return;
  const last = S.log[S.log.length - 1];
  $("#undo").disabled = !last;
  $("#undo-hint").textContent = last ? `마지막: ${S.teams[last.team].name} ${last.delta > 0 ? "+" : ""}${last.delta} (${last.note})` : "";
  $("#log").innerHTML = [...S.log].reverse().map((e) => {
    const d = new Date(e.t);
    return `<div><span class="muted num">${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}</span>
      <span class="muted">R${e.round}</span><span>${esc(S.teams[e.team].name)} · ${esc(e.note)}</span>
      <span class="${e.delta >= 0 ? "plus" : "neg"} num">${e.delta > 0 ? "+" : ""}${e.delta}</span></div>`;
  }).join("") || `<div class="muted">아직 기록이 없습니다.</div>`;
}

// 숨김 모드: 팀 번호 순 타일. 점수는 안 보이고, 점수를 받으면 +10 같은 숫자만 떠오른다.
const tileShown = {};
// 팀 수와 화면 크기에 맞춰 칸 수를 고른다: 가로로 긴 카드(약 2:1) + 빈 칸 최소. 마지막 줄은 가운데로.
function fitTiles() {
  const box = $("#tiles");
  const H = Math.max(300, innerHeight - box.getBoundingClientRect().top - 74);
  box.style.height = H + "px";
  const n = S ? S.teams.length : box.children.length, W = box.clientWidth, G = 12;
  if (!n || !W) return;
  let best = null;
  for (let cols = 1; cols <= Math.min(n, 8); cols++) {
    const rows = Math.ceil(n / cols);
    const w = (W - G * (cols - 1)) / cols, h = (H - G * (rows - 1)) / rows;
    if (w < 150) break;
    const empty = cols * rows - n; // 마지막 줄 빈 칸
    const score = Math.abs(Math.log((w / h) / 1.6)) * 0.6 + (empty / cols) * 1.2;
    if (!best || score < best.score) best = { cols, rows, score };
  }
  box.style.setProperty("--cols", best.cols);
  box.style.setProperty("--rows", best.rows);
  box.classList.toggle("tall", (H - G * (best.rows - 1)) / best.rows > 150);
}
function renderTiles() {
  const box = $("#tiles");
  if (box.children.length !== S.teams.length) box.innerHTML = "";
  S.teams.forEach((t, i) => {
    let el = box.children[i];
    if (!el) {
      el = document.createElement("div");
      el.className = "tile";
      el.dataset.team = i;
      el.innerHTML = `<span class="tn num">${i + 1}</span><b></b><span class="tq">?</span>`;
      el.style.setProperty("--tc", teamColor(i));
      box.appendChild(el);
    }
    el.querySelector("b").textContent = t.name;
    el.classList.toggle("sel", padTeam === i);
    const prev = tileShown[i];
    if (prev !== undefined && prev !== t.score) {
      const d = t.score - prev;
      const f = document.createElement("span");
      f.className = "float " + (d > 0 ? "plus" : "minus");
      f.textContent = (d > 0 ? "+" : "−") + Math.abs(d);
      el.appendChild(f);
      setTimeout(() => f.remove(), 1600);
      el.classList.remove("got"); void el.offsetWidth; el.classList.add("got");
      if (d > 0) FX.play("score");
    }
    tileShown[i] = t.score;
  });
  fitTiles();
}
$("#tiles").addEventListener("click", (e) => {
  const c = e.target.closest(".tile");
  if (c) openPad(+c.dataset.team);
});
$("#tiles").addEventListener("animationend", (e) => e.target.classList.remove("got"));

function setMode(m, entering) {
  boardMode = m;
  localStorage.setItem("board-mode", m);
  SB.order = {}; SB.moved = {};
  SB.shown = {}; // 다시 열 때 점수를 새로 그림 (숨겨진 동안의 변화는 카운트업 안 함)
  const stage = $("#stage");
  stage.classList.toggle("entering", !!entering);
  if (entering) setTimeout(() => stage.classList.remove("entering"), S.teams.length * 90 + 900);
  if (padTeam !== null) paintPad();
  renderBoard();
}
$("#mode-toggle").addEventListener("click", () => (boardMode === "open" ? setMode("hidden") : revealAll()));

// 새로 배포되면 옛 코드로 계속 돌지 않게 다시 불러온다
let build0 = null;
function checkBuild(b) {
  if (!b) return;
  if (build0 === null) build0 = b;
  else if (b !== build0) location.reload();
}

// ------------------------------------------------------------ 등수 공개 (두구두구)
let rv = null; // 진행 중인 공개 {stop, timer, done}
function anyScored() {
  if (S.teams.some((t) => t.score !== 0)) return true;
  toast("아직 점수가 없어요");
  return false;
}
function closeReveal() {
  if (!rv || !rv.done) return; // 두구두구 도중엔 안 닫힘 (건너뛰기는 가능)
  rv.stop();
  clearTimeout(rv.timer);
  rv = null;
  $("#reveal").classList.add("hidden");
}
const teamNames = () => S.teams.map((t, i) => ({ name: t.name, color: teamColor(i) }));
// 이름 룰렛을 돌리다가 점점 느려지며 멈춤. names: [{name, color}]
function rollNames(dur, onEnd, names = teamNames()) {
  const nameEl = $("#rv-name");
  const t0 = performance.now();
  let last = -1;
  rv.finish = () => {
    if (!rv || rv.finished) return;
    rv.finished = true;
    clearTimeout(rv.timer);
    $("#rv-skip").classList.add("hidden");
    onEnd();
  };
  $("#rv-skip").classList.remove("hidden");
  (function tick() {
    const p = (performance.now() - t0) / dur;
    if (p >= 1) return rv.finish();
    let i = 0;
    if (names.length > 1) do { i = Math.floor(Math.random() * names.length); } while (i === last);
    last = i;
    nameEl.textContent = names[i] ? names[i].name : "?";
    nameEl.style.setProperty("--tc", (names[i] && names[i].color) || "var(--gold)");
    nameEl.classList.remove("tick"); void nameEl.offsetWidth; nameEl.classList.add("tick");
    rv.timer = setTimeout(tick, 45 + 300 * Math.pow(p, 2.4));
  })();
}
// 건너뛰기: 드럼롤을 멈추고 결과를 바로 보여줌
function skipReveal() {
  if (!rv || rv.finished || !rv.finish) return;
  rv.stop();
  rv.finish();
}
function openReveal(question) {
  if (rv) { rv.stop(); clearTimeout(rv.timer); rv.finished = true; }
  $("#reveal").className = "reveal rolling";
  $("#rv-q").textContent = question;
  $("#rv-sub").innerHTML = "";
  $("#rv-actions").innerHTML = "";
  const DUR = 3600;
  rv = { stop: FX.drumroll(DUR / 1000), timer: null, done: false, finished: false, finish: null };
  return DUR;
}
function revealRank(spec) {
  if (!S || !anyScored()) return;
  const list = sortedTeams();
  const n = list.length;
  const isLast = spec === "last";
  const k = isLast ? n : +spec;
  if (!(k >= 1)) return;
  if (k > n) return toast(`${n}등까지만 있어요`);
  const pick = list[k - 1];
  const group = list.filter((x) => x.t.score === pick.t.score);
  const place = placeOf(pick.t.score);
  const dur = openReveal(`${isLast ? "꼴등" : k + "등"}은 과연...?`);
  rollNames(dur, () => {
    rv.done = true;
    $("#reveal").className = "reveal landed" + (isLast ? " last" : place === 1 ? " first" : "");
    const nameEl = $("#rv-name");
    nameEl.innerHTML = group.map((x) => `<span style="--tc:${teamColor(x.i)}">${esc(x.t.name)}</span>`).join("");
    nameEl.style.removeProperty("--tc");
    const tie = group.length > 1 ? "공동 " : "";
    $("#rv-sub").innerHTML = isLast
      ? `<b>${tie}꼴등</b> · ${pick.t.score}점`
      : `<b>${tie}${place}등</b> · ${pick.t.score}점`;
    if (isLast) FX.sad();
    else { FX.crash(); FX.confetti(place === 1 ? 260 : place <= 3 ? 140 : 80); }
    const nextK = isLast ? 0 : place - 1;
    $("#rv-actions").innerHTML = (nextK >= 1 ? `<button class="primary big" data-next="${nextK}">${nextK}등 공개 →</button>` : "")
      + `<button class="big" data-close>닫기</button>`;
  });
}
// 영타·장문 마감: 두구두구 → 1등부터 10등까지 차례로
function revealTop(g) {
  const top = g.ranking.slice(0, 10);
  if (!top.length) return;
  const first = ["g3", "g4", "chosung", "photo"].includes(g.type);
  const val = (r) => first ? fmtSec(r.elapsed)
    : g.type === "echo" ? `${r.score}명 일치` : g.type === "ox" ? `${r.score}명 생존` : `${r.score}명`;
  const names = top.map((r) => ({ name: S.teams[r.team].name, color: teamColor(r.team) }));
  const dur = openReveal(`${g.label} 순위는…?`);
  rollNames(dur, () => {
    rv.done = true;
    revealed.add(g.id);
    render();
    $("#reveal").className = "reveal landed board";
    $("#rv-q").textContent = `${g.label} 순위`;
    $("#rv-name").innerHTML = "";
    $("#rv-sub").innerHTML = `<ol class="rv-rank">${top.map((r, i) => `<li class="${r.rank === 1 ? "first" : ""}" style="--tc:${teamColor(r.team)};animation-delay:${i * 0.35}s">
      <span class="m">${medal(r.rank)}</span><b>${esc(S.teams[r.team].name)}</b><span class="who">${first ? esc(r.name) : ""}</span>
      <span class="num">${val(r)}</span><span class="pt">${r.points ? "+" + r.points : ""}</span></li>`).join("")}</ol>`;
    FX.crash();
    FX.confetti(260);
    top.slice(1).forEach((_, i) => setTimeout(() => rv && FX.play("place"), (i + 1) * 350));
    $("#rv-actions").innerHTML = `<button class="big" data-close>닫기</button>`;
  }, names);
}
function revealAll() {
  if (!S || !anyScored()) return;
  const dur = openReveal("최종 순위를 공개합니다");
  rollNames(dur, () => {
    rv.done = true;
    closeReveal();
    setMode("open", true);
    // 꼴등부터 차례로 들어오고 1등이 마지막에 등장
    setTimeout(() => {
      const top = sortedTeams()[0];
      FX.crash();
      FX.confetti(280);
      FX.banner(`<small>👑 최종 1등</small><b>${esc(top.t.name)}</b><strong>${top.t.score}점</strong>`, "win", 3800);
    }, (S.teams.length - 1) * 90 + 700);
  });
}
$("#v-board").addEventListener("click", (e) => {
  const b = e.target.closest("[data-reveal]");
  if (b) revealRank(b.dataset.reveal === "last" ? "last" : +b.dataset.reveal);
});
$("#reveal-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const k = Math.trunc(+$("#reveal-n").value);
  if (k >= 1) revealRank(k);
  $("#reveal-n").value = "";
  $("#reveal-n").blur();
});
$("#reveal").addEventListener("click", (e) => {
  if (e.target.closest("#rv-skip")) return skipReveal();
  const nx = e.target.closest("[data-next]");
  if (nx) return revealRank(+nx.dataset.next);
  const act = e.target.closest("[data-act]");
  if (act && rv && rv.actions && rv.actions[act.dataset.act]) return rv.actions[act.dataset.act]();
  if (e.target.closest("[data-close]") || e.target.id === "reveal") closeReveal();
});
document.addEventListener("keydown", (e) => {
  if (!rv) return;
  if (e.key === "Escape") closeReveal();
  if (e.key === " " && !rv.finished) { e.preventDefault(); skipReveal(); }
});

// 점수 패널 (오른쪽 서랍)
let padTeam = null;
function openPad(i) {
  padTeam = i;
  $("#pad").classList.remove("hidden");
  document.body.classList.add("pad-open");
  sig.pad = null;
  paintPad();
  renderBoard();
}
function closePad() {
  padTeam = null;
  $("#pad").classList.add("hidden");
  document.body.classList.remove("pad-open");
  if (S) renderBoard();
}
function paintPad() {
  const t = S.teams[padTeam];
  if (!t) return closePad();
  const secret = boardMode !== "open";
  $("#pad-name").textContent = t.name;
  $("#pad-place").textContent = secret ? `${padTeam + 1}번 팀` : `${padTeam + 1}번 팀 · 현재 ${placeOf(t.score)}위`;
  $("#pad-score").textContent = t.score;
  $("#pad-score").classList.toggle("secret", secret);
  $("#pad-score").title = secret ? "마우스를 올리면 보여요" : "";
  if (changed("pad", S.settings.buttons)) {
    $("#pad-plus").innerHTML = S.settings.buttons.map((v) => `<button data-d="${v}">+${v}</button>`).join("");
    $("#pad-minus").innerHTML = S.settings.buttons.map((v) => `<button data-d="${-v}">−${v}</button>`).join("");
  }
}
const give = (d) => d && post("/api/score", { team: padTeam, delta: d });
$("#pad").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-d]");
  if (b) give(+b.dataset.d);
  const nav = e.target.closest("[data-nav]");
  if (nav) openPad((padTeam + +nav.dataset.nav + S.teams.length) % S.teams.length);
});
$("#pad-form").addEventListener("submit", (e) => {
  e.preventDefault();
  give(Math.trunc(+$("#pad-custom").value));
  $("#pad-custom").value = "";
});
$("#pad-close").addEventListener("click", closePad);
document.addEventListener("keydown", (e) => {
  if (padTeam === null || rv || e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
  if (e.key === "Escape") closePad();
  if (e.key === "ArrowRight") openPad((padTeam + 1) % S.teams.length);
  if (e.key === "ArrowLeft") openPad((padTeam - 1 + S.teams.length) % S.teams.length);
});
$("#undo").addEventListener("click", () => post("/api/undo").then((j) => toast(`되돌림: ${S.teams[j.undone.team].name} ${j.undone.delta > 0 ? "+" : ""}${j.undone.delta}`)));
$("#toggle-log").addEventListener("click", (e) => {
  const hidden = $("#log").classList.toggle("hidden");
  e.target.textContent = hidden ? "기록 보기" : "기록 숨기기";
});

// ------------------------------------------------------------ 게임1: 단어 기억
let g1Covered = false;
let g1Peek = false;
function renderG1() {
  const g = S.g1;
  $("#g1-info").textContent = `남은 단어 ${S.remaining.words}개 · 한 번에 ${S.settings.g1_count}개`;
  $("#g1-hide").classList.toggle("hidden", !g);
  if (!changed("g1", g && g.started_at)) return;
  g1Covered = false;
  g1Peek = false;
  layoutWords();
}
function layoutWords() {
  const field = $("#g1-field");
  const g = S.g1;
  if (!g) return;
  field.innerHTML = "";
  const W = field.clientWidth, H = field.clientHeight;
  const placed = [];
  const pad = 10;
  // 큰 글씨부터 배치해야 빈틈이 잘 채워진다
  const items = g.words.map((w) => {
    const r = Math.random();
    const size = r < 0.12 ? 64 + Math.random() * 30 : r < 0.45 ? 38 + Math.random() * 22 : 20 + Math.random() * 16;
    return { w, size };
  }).sort((a, b) => b.size - a.size);
  const scale = Math.min(1, Math.sqrt((W * H) / (1400 * 760)));
  const weights = [400, 500, 700, 800, 900];
  for (const it of items) {
    const span = document.createElement("span");
    span.textContent = it.w;
    span.style.fontWeight = weights[Math.floor(Math.random() * weights.length)];
    if (Math.random() < 0.14) span.style.color = "var(--accent)";
    else if (Math.random() < 0.25) span.style.color = "var(--ink-2)";
    field.appendChild(span);
    let size = it.size * scale;
    let ok = false;
    for (let shrink = 0; shrink < 6 && !ok; shrink++) {
      span.style.fontSize = size + "px";
      const w = span.offsetWidth, h = span.offsetHeight;
      for (let tries = 0; tries < 250; tries++) {
        const x = pad + Math.random() * (W - w - pad * 2);
        const y = pad + Math.random() * (H - h - pad * 2);
        const box = { x: x - pad, y: y - pad, r: x + w + pad, b: y + h + pad };
        if (placed.every((p) => box.r < p.x || box.x > p.r || box.b < p.y || box.y > p.b)) {
          placed.push(box);
          span.style.left = x + "px";
          span.style.top = y + "px";
          span.style.transform = `rotate(${(Math.random() * 14 - 7).toFixed(1)}deg)`;
          ok = true;
          break;
        }
      }
      size *= 0.82;
    }
    if (!ok) { span.style.left = Math.random() * (W - 60) + "px"; span.style.top = Math.random() * (H - 30) + "px"; }
  }
  const cover = document.createElement("div");
  cover.className = "cover hidden";
  cover.innerHTML = `<div>시간 끝</div><div class="row"><button id="g1-peek">단어 다시 보기</button></div>`;
  field.appendChild(cover);
  $("#g1-peek").addEventListener("click", () => { g1Peek = true; cover.classList.add("hidden"); });
}
function tickG1() {
  const g = S && S.g1;
  const el = $("#g1-timer");
  if (!g) { el.textContent = fmtClock(S ? S.settings.g1_seconds : 60); el.classList.remove("low"); return; }
  const left = g.seconds - (serverNow() - g.started_at) / 1000;
  el.textContent = fmtClock(left);
  el.classList.toggle("low", left <= 10);
  const cover = $("#g1-field .cover");
  if (cover && left <= 0 && !g1Covered) {
    g1Covered = true;
    cover.classList.remove("hidden");
  }
}
$("#g1-start").addEventListener("click", () => post("/api/g1/start"));
$("#g1-hide").addEventListener("click", () => {
  const cover = $("#g1-field .cover");
  if (cover) { g1Covered = true; cover.classList.remove("hidden"); cover.firstChild.textContent = "가림"; }
});
let resizeT;
window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => tab === "g1" && layoutWords(), 250); });

// ------------------------------------------------------------ 게임3/4: 폰 입력
let showAnswer = false;
function renderTyping(type) {
  const g = S.game;
  const body = $(`#${type}-body`);
  const key = type + "-body";
  const label = type === "g3" ? "문장" : "장문";
  const left = type === "g3" ? S.remaining.phrases : S.remaining.passages;

  if (!g || g.type !== type) {
    if (!changed(key, ["idle", g && g.type, g && g.status, left])) return;
    if (g && g.status !== "applied") {
      body.innerHTML = `<div class="empty">다른 게임(${esc(g.label)})이 진행 중입니다.<br><br>
        <button id="close-other">그 게임 닫기</button></div>`;
      $("#close-other").onclick = () => confirm("진행 중인 게임을 닫을까요? 반영하지 않은 점수는 사라집니다.") && post("/api/game/close");
      return;
    }
    body.innerHTML = `<div class="empty idle-join">
      <div class="qr" data-cell="7"></div>
      <div>
        <p style="font-size:20px;font-weight:800;color:var(--ink);margin-top:0">폰 카메라로 QR을 찍어 접속하세요</p>
        <p>또는 주소 입력: <b class="join-url-inline"></b><br>팀과 이름을 고르고 기다리면 문제가 자동으로 뜹니다.</p>
        <p class="muted">남은 ${label} ${left}개</p>
        <button class="primary big" id="${type}-start">문제 시작</button>
      </div></div>`;
    $(".join-url-inline", body).textContent = joinUrl;
    paintQr();
    $(`#${type}-start`).onclick = () => { showAnswer = false; post("/api/game/start", { type }); };
    return;
  }

  if (changed(key, [g.id, g.status, g.ranking, g.subs.length, showAnswer, revealed.has(g.id)])) buildTyping(type, g, body);
  updateRace(type, g, body);
  raceEvents(g);
}
const revealed = new Set(); // 두구두구로 등수를 공개한 게임
const wasHidden = {};        // 진행 중 비공개였던 게임 (공개되는 순간 두구두구)
const revealStarted = new Set();
// 마감했어도 두구두구 전에는 보드를 감춘다
const boardHidden = (g) => g.rank_hidden || (g.status === "ended" && g.ranking.length > 0 && !revealed.has(g.id));
// 서버가 순위를 열면(마감·결과 공개) 어느 탭에 있든 두구두구 후 1~10등
function revealWatch(g) {
  if (!g) return;
  if (g.rank_hidden) { wasHidden[g.id] = true; return; }
  if (!wasHidden[g.id] || revealStarted.has(g.id) || g.status === "applied") return;
  revealStarted.add(g.id);
  if (g.ranking.length) revealTop(g);
  else revealed.add(g.id);
}
function buildTyping(type, g, body) {
  const running = g.status === "running";
  const waitReveal = g.status === "ended" && boardHidden(g);
  const promptHtml = type === "g3"
    ? `<div class="prompt qwerty" style="--len:${Math.max(12, g.prompt.length)}">${esc(g.prompt)}${showAnswer || !running ? `<span class="answer">정답: ${esc(g.answer)}</span>` : ""}</div>`
    : `<div class="prompt passage">${esc(g.prompt)}</div>`;
  const hide = boardHidden(g); // 영타·장문: 공개 전엔 정답 여부·시간을 감춰 등수를 숨긴다
  const feed = [...g.subs].reverse().map((s) => `<div>
      <span class="${hide ? "" : s.ok ? "o" : "x"}">${hide ? "제출" : s.ok ? "정답" : "오답"}</span>
      <span><b>${esc(S.teams[s.team].name)}</b> ${esc(s.name)}</span>
      <span class="txt">${running && !showAnswer ? "" : esc(s.text)}</span>
      <span class="num muted">${hide ? "" : fmtSec(s.t - g.started_at)}</span></div>`).join("");
  const controls = running
    ? `<button class="primary big" id="t-end">제출 마감</button>
       ${type === "g3" ? `<button id="t-ans">${showAnswer ? "정답 숨기기" : "정답 보기"}</button>` : ""}`
    : g.status === "ended"
      ? waitReveal
        ? `<button class="primary big" id="t-reveal">🥁 결과 공개</button>`
        : `<button class="primary big" id="t-apply">점수 반영</button>${g.ranking.length ? `<button id="t-reveal">등수 다시 공개</button>` : ""}<button id="t-close">반영 안 하고 닫기</button>`
      : `<span class="accent" style="font-weight:800">점수 반영 완료</span><button class="primary big" id="t-next">다음 문제</button><button id="t-close">닫기</button>`;

  const keep = raceEls[type] && raceEls[type].id === g.id ? raceEls[type].el : null;
  body.innerHTML = `${promptHtml}
    <div class="split ${S.teams.length > 10 ? "wide" : ""}">
      <div>
        ${hide
          ? `<h2>레이스 비공개 <span class="muted" style="font-weight:600;letter-spacing:0">${running ? "제출 마감하면 두구두구로 1~10등 공개" : "결과 공개를 누르면 두구두구"}</span></h2>
             <div class="race-hidden"><b>🔒</b><span>비공개</span></div>`
          : `<h2>레이스 결과 <span class="muted" style="font-weight:600;letter-spacing:0">팀별 첫 정답 · 순위는 서버 도착 순</span></h2>
             <div class="race-slot"></div>`}
        <div class="row" style="margin-top:16px">${controls}</div>
      </div>
      <div>
        <h2>제출 기록${hide ? "" : ` (${g.subs.length})`}</h2>
        <div class="feed">${hide ? `<div class="muted">결과 공개 전까지 비공개</div>` : feed || `<div class="muted">제출을 기다리는 중…</div>`}</div>
      </div>
    </div>`;
  let race = keep;
  if (!race) {
    race = document.createElement("div");
    race.className = "race";
    raceEls[type] = { id: g.id, el: race, order: {} };
  }
  const slot = $(".race-slot", body);
  if (slot) slot.replaceWith(race);
  const on = (id, fn) => { const b = $("#" + id, body); if (b) b.onclick = fn; };
  on("t-end", () => post("/api/game/end"));
  on("t-reveal", () => revealTop(g));
  on("t-ans", () => { showAnswer = !showAnswer; render(); });
  on("t-apply", () => {
    const summary = g.ranking.filter((r) => r.points).map((r) => `${r.rank}등 ${S.teams[r.team].name} +${r.points}`).join("\n");
    if (confirm(summary ? `아래대로 점수를 반영할까요?\n\n${summary}` : "정답자가 없습니다. 이대로 마칠까요?")) post("/api/game/apply");
  });
  on("t-close", () => (g.status === "applied" || confirm("점수를 반영하지 않고 닫을까요?")) && post("/api/game/close"));
  on("t-next", () => { showAnswer = false; post("/api/game/start", { type }); });
}
const raceEls = {};
let lastLeadBanner = 0;
function updateRace(type, g) {
  const R = raceEls[type];
  if (!R || R.id !== g.id || !g.race) return;
  const by = Object.fromEntries(g.race.map((r) => [r.team, r]));
  const fin = Object.fromEntries(g.ranking.map((r) => [r.team, r]));
  const lanes = S.teams.map((t, i) => ({ i, t, r: by[i] || { pct: 0, name: "", rank: null }, f: fin[i] }))
    .map((L) => ({ ...L, d: !!(L.f || L.r.done) }));
  lanes.sort((a, b) => (a.f ? a.f.rank : 1e9) - (b.f ? b.f.rank : 1e9) || b.r.pct - a.r.pct || a.i - b.i);
  const n = lanes.length;
  const cols = n > 20 ? 3 : n > 10 ? 2 : 1;
  const rows = Math.ceil(n / cols);
  const LANE_H = n > 20 ? 46 : n > 10 ? 52 : 62;
  R.el.style.height = rows * LANE_H + "px";
  R.el.classList.toggle("compact", cols > 1);
  R.el.style.setProperty("--lh", LANE_H - 6 + "px");
  const anyFinished = g.ranking.length > 0;
  lanes.forEach((L, idx) => {
    let el = R.el.querySelector(`[data-lane="${L.i}"]`);
    if (!el) {
      el = document.createElement("div");
      el.className = "lane";
      el.dataset.lane = L.i;
      el.innerHTML = `<div class="pos num"></div><div class="who"><b></b><span class="muted"></span></div>
        <div class="track"><div class="bar"></div></div><div class="stat num"></div>`;
      R.el.appendChild(el);
    }
    const prev = R.order[L.i];
    if (prev !== undefined && idx < prev && L.r.pct > 0 && !L.d) {
      el.classList.remove("up"); void el.offsetWidth; el.classList.add("up");
      if (idx === 0 && !anyFinished && g.status === "running" && Date.now() - lastLeadBanner > 1800) {
        lastLeadBanner = Date.now();
        FX.banner(`<b>${esc(L.t.name)}</b> 선두로!`, "small", 1300);
        FX.play("overtake");
      }
    }
    R.order[L.i] = idx;
    const c = Math.floor(idx / rows), r = idx % rows;
    el.style.width = `calc((100% - ${(cols - 1) * 10}px) / ${cols})`;
    el.style.left = `calc((100% - ${(cols - 1) * 10}px) / ${cols} * ${c} + ${c * 10}px)`;
    el.style.transform = `translateY(${r * LANE_H}px)`;
    el.style.setProperty("--tc", teamColor(L.i));
    el.classList.toggle("done", L.d);
    el.classList.toggle("first", !!L.f && L.f.rank === 1);
    el.querySelector(".pos").textContent = L.f ? medal(L.f.rank) : L.d ? "✓" : idx + 1;
    el.querySelector(".who b").textContent = L.t.name;
    el.querySelector(".who span").textContent = (L.f ? L.f.name : L.r.name) || "";
    el.querySelector(".bar").style.width = (L.d ? 100 : L.r.pct) + "%";
    el.querySelector(".stat").innerHTML = L.f
      ? `<span class="t">${fmtSec(L.f.elapsed)}</span><span class="sub">${L.f.rank > 1 ? `+${fmtSec(L.f.gap)} · ` : ""}<b>${L.f.points ? "+" + L.f.points + "점" : "0점"}</b></span>`
      : L.d ? `<span class="t">통과</span>` : `<span class="t">${L.r.pct}%</span>`;
  });
}
// 새 정답 팀이 생길 때마다 큰 배너
const seenFinish = {};
function raceEvents(g) {
  if (g.rank_hidden || wasHidden[g.id]) { seenFinish[g.id] = g.ranking.length; return; } // 비공개 게임은 revealWatch가 공개
  const prev = seenFinish[g.id];
  seenFinish[g.id] = g.ranking.length;
  if (prev === undefined) return;
  for (const r of g.ranking.slice(prev)) {
    const big = r.rank === 1;
    FX.banner(`<small>${medal(r.rank)} ${r.rank}등 통과</small><b>${esc(S.teams[r.team].name)}</b><span>${esc(r.name)} · ${fmtSec(r.elapsed)}${big ? "" : ` (+${fmtSec(r.gap)})`}</span>`, big ? "win" : "", big ? 3000 : 2000);
    FX.play(big ? "win" : "place");
    if (big) FX.confetti();
  }
}
// 문제 시작 전 3·2·1 카운트다운
let cd = { id: null, last: null };
function tickCountdown(g, body) {
  const ov = $("#countdown");
  const left = g && g.status === "running" ? (g.started_at - serverNow()) / 1000 : -9;
  body && body.classList.toggle("counting", left > 0);
  if (left > 0) {
    const n = Math.ceil(left);
    ov.classList.remove("hidden");
    if (cd.id !== g.id || cd.last !== n) {
      cd = { id: g.id, last: n };
      ov.innerHTML = `<span class="n">${n}</span>`;
      FX.play("tick");
    }
  } else if (cd.id === g.id && cd.last > 0 && left > -0.8) {
    if (cd.last !== 0) {
      cd.last = 0;
      ov.innerHTML = `<span class="n go">시작!</span>`;
      FX.play("go");
    }
  } else {
    ov.classList.add("hidden");
  }
}
function tickTyping() {
  for (const type of ["g3", "g4"]) {
    const el = $(`#${type}-timer`);
    const g = S && S.game;
    if (!g || g.type !== type) { el.textContent = ""; continue; }
    if (tab === type) tickCountdown(g, $(`#${type}-body`));
    if (g.status === "running") el.textContent = fmtClock((serverNow() - g.started_at) / 1000 - 0.999);
    else el.textContent = "마감";
  }
  const g = S && S.game;
  if (g && tab === "loyalty" && LOYALTY[g.type]) tickCountdown(g, $("#loyalty-body"));
  else if (!(g && g.type === tab)) $("#countdown").classList.add("hidden");
}

// ------------------------------------------------------------ 설정
function chip(value, suffix, removable) {
  return `<div class="chip"><input type="number" value="${value}"><span>${suffix}</span>${removable ? `<button type="button" class="rm">×</button>` : ""}</div>`;
}
function renderSettings() {
  $("#used-info").textContent = `남은 단어 ${S.remaining.words}개 · 영타 문장 ${S.remaining.phrases}개 · 장문 ${S.remaining.passages}개`;
  if (!changed("settings", [S.teams.map((t) => t.name), S.settings, S.rounds, S.title])) return;
  $("#set-title").value = S.title || "";
  $("#set-names").innerHTML = S.teams.map((t) => `<input type="text" value="${esc(t.name)}">`).join("");
  $("#set-rounds").value = S.rounds;
  $("#set-buttons").innerHTML = S.settings.buttons.map((v) => chip(v, "점", true)).join("");
  $("#set-ranks").innerHTML = S.settings.rank_points.map((v, i) => `<div class="chip"><span style="padding-left:10px">${i + 1}등</span><input type="number" value="${v}"><span>점</span><button type="button" class="rm">×</button></div>`).join("");
  $("#set-g1-sec").value = S.settings.g1_seconds;
  $("#set-g1-cnt").value = S.settings.g1_count;
  $("#set-list-sec").value = S.settings.list_seconds;
  $("#set-ox-sec").value = S.settings.ox_seconds;
}
function renderRosters() {
  $("#roster-info").textContent = `회원 ${S.rosters.members.length}명 · 미리 넣은 참석자 ${S.rosters.attendees.length}명 · 입장 체크인 ${S.stats.checkins}명 → 참석자 정답 명단 ${S.attendee_count}명`;
  $("#photo-list").innerHTML = S.photos.map((p) => `<div class="ph ${p.used ? "used" : ""}">
      <img src="/api/photo/${p.id}" alt=""><b>${esc(p.answer)}</b>${p.used ? `<span class="muted">출제함</span>` : ""}
      <button type="button" data-photo-del="${p.id}">삭제</button></div>`).join("") || `<span class="muted">아직 사진이 없어요.</span>`;
  if (!changed("rosters", [S.rosters, S.questions])) return;
  $("#set-members").value = S.rosters.members.join("\n");
  $("#set-attendees").value = S.rosters.attendees.join("\n");
  $("#set-echo").value = S.questions.echo.join("\n");
  $("#set-ox").value = S.questions.ox.map((q) => `${q.q} | ${q.a}`).join("\n");
  $("#set-phrases").value = (S.questions.phrases || []).map((x) => x.p ? `${x.a} | ${x.p}` : x.a).join("\n");
  phrasePreview(false);
}

// ---- 영타 문제: 한 줄 = "정답" 또는 "정답 | 보여줄 글자"
const Q_CHO = "rRseEfaqQtTdwWczxvg";
const Q_JUNG = ["k", "o", "i", "O", "j", "p", "u", "P", "h", "hk", "ho", "hl", "y", "n", "nj", "np", "nl", "b", "m", "ml", "l"];
const Q_JONG = ["", "r", "R", "rt", "s", "sw", "sg", "e", "f", "fr", "fa", "fq", "ft", "fx", "fv", "fg", "a", "q", "qt", "t", "T", "d", "w", "c", "z", "x", "v", "g"];
const Q_JAMO = Object.fromEntries("ㄱr ㄲR ㄳrt ㄴs ㄵsw ㄶsg ㄷe ㄸE ㄹf ㄺfr ㄻfa ㄼfq ㄽft ㄾfx ㄿfv ㅀfg ㅁa ㅂq ㅃQ ㅄqt ㅅt ㅆT ㅇd ㅈw ㅉW ㅊc ㅋz ㅌx ㅍv ㅎg ㅏk ㅐo ㅑi ㅒO ㅓj ㅔp ㅕu ㅖP ㅗh ㅘhk ㅙho ㅚhl ㅛy ㅜn ㅝnj ㅞnp ㅟnl ㅠb ㅡm ㅢml ㅣl".split(" ").map((t) => [t[0], t.slice(1)]));
function toQwerty(text) {
  let out = "";
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c >= 0xac00 && c <= 0xd7a3) { const i = c - 0xac00; out += Q_CHO[Math.floor(i / 588)] + Q_JUNG[Math.floor((i % 588) / 28)] + Q_JONG[i % 28]; }
    else out += Q_JAMO[ch] ?? ch;
  }
  return out;
}
function parsePhrases(text) {
  const seen = new Set(), out = [];
  for (const line of text.split("\n")) {
    const [a = "", p = ""] = line.split(/[|｜]/, 2).map((t) => t.trim());
    if (a && !seen.has(a)) { seen.add(a); out.push({ a, p }); }
  }
  return out;
}
function phrasePreview(dirty = true) {
  const items = parsePhrases($("#set-phrases").value);
  const used = new Set(S.used_phrases || []);
  $("#ph-count").textContent = `${items.length}개 · 안 쓴 문제 ${items.filter((x) => !used.has(x.a)).length}개`;
  $("#ph-dirty").textContent = dirty ? "저장하지 않은 변경이 있어요" : "";
  $("#ph-preview").innerHTML = items.map((x) => `<div class="ph-row ${used.has(x.a) ? "used" : ""}">
      <code>${esc(x.p || toQwerty(x.a))}</code><span>${esc(x.a)}${x.p ? ` <em>직접 입력</em>` : ""}</span>
      <button type="button" class="ghost" data-ph-start="${esc(x.a)}">${used.has(x.a) ? "다시 출제" : "출제"}</button></div>`).join("")
    || `<span class="muted">문제가 없어요.</span>`;
}
$("#set-phrases").addEventListener("input", () => phrasePreview(true));
$("#save-phrases").addEventListener("click", async () => {
  const j = await post("/api/rosters", { phrases: $("#set-phrases").value });
  toast(`영타 문제 ${j.phrases}개를 저장했어요`);
  sig.rosters = null;
});
$("#ph-preview").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-ph-start]");
  if (!b) return;
  if ($("#ph-dirty").textContent) return toast("먼저 영타 문제를 저장해 주세요");
  if (S.game && S.game.status !== "applied" && !confirm("진행 중인 게임을 닫고 이 문제로 시작할까요? 반영하지 않은 점수는 사라집니다.")) return;
  if (S.game) await post("/api/game/close", {}, true);
  await post("/api/game/start", { type: "g3", answer: b.dataset.phStart });
  setTab("g3");
});
document.addEventListener("click", (e) => {
  if (e.target.classList.contains("rm")) {
    const box = e.target.closest(".chips");
    e.target.closest(".chip").remove();
    if (box.id === "set-ranks") $$(".chip", box).forEach((c, i) => { c.firstElementChild.textContent = `${i + 1}등`; });
  }
});
$("#add-button").addEventListener("click", () => $("#set-buttons").insertAdjacentHTML("beforeend", chip(50, "점", true)));
$("#add-rank").addEventListener("click", () => {
  const n = $$("#set-ranks .chip").length + 1;
  $("#set-ranks").insertAdjacentHTML("beforeend", `<div class="chip"><span style="padding-left:10px">${n}등</span><input type="number" value="5"><span>점</span><button type="button" class="rm">×</button></div>`);
});
$("#save-settings").addEventListener("click", async () => {
  await post("/api/settings", {
    title: $("#set-title").value,
    names: $$("#set-names input").map((i) => i.value),
    rounds: +$("#set-rounds").value,
    buttons: $$("#set-buttons input").map((i) => +i.value).filter((v) => v > 0),
    rank_points: $$("#set-ranks input").map((i) => +i.value || 0),
    g1_seconds: +$("#set-g1-sec").value,
    g1_count: +$("#set-g1-cnt").value,
    list_seconds: +$("#set-list-sec").value,
    ox_seconds: +$("#set-ox-sec").value,
  });
  toast("저장했습니다");
});
$("#save-rosters").addEventListener("click", async () => {
  const j = await post("/api/rosters", {
    members: $("#set-members").value, attendees: $("#set-attendees").value,
    echo: $("#set-echo").value, ox: $("#set-ox").value,
  });
  const lines = $("#set-ox").value.split("\n").filter((l) => l.trim()).length;
  toast(lines > j.ox ? `저장했어요. OX 문제 ${lines - j.ox}줄은 형식이 달라 빠졌어요 (문제 | O)` : "명단과 문제를 저장했어요");
  sig.rosters = null;
});
$("#photo-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = $("#photo-file").files[0];
  const answer = $("#photo-answer").value.trim();
  if (!file || !answer) return toast("사진과 정답 이름을 넣어 주세요");
  const data = await shrinkImage(file);
  await post("/api/photo", { data, answer });
  $("#photo-file").value = ""; $("#photo-answer").value = "";
  toast("사진을 올렸어요");
});
// 큰 사진은 긴 변 1600px JPEG로 줄여서 올림
function shrinkImage(file) {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      ok(c.toDataURL("image/jpeg", 0.86));
    };
    img.onerror = () => bad(toast("이미지를 읽지 못했어요"));
    img.src = URL.createObjectURL(file);
  });
}
$("#photo-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-photo-del]");
  if (b && confirm("이 사진을 지울까요?")) post("/api/photo/delete", { id: +b.dataset.photoDel });
});
$$("[data-reset-used]").forEach((b) => b.addEventListener("click", () =>
  post("/api/used/reset", { kind: b.dataset.resetUsed }).then(() => toast("사용 기록을 비웠습니다"))));
$("#wipe-db").addEventListener("click", async () => {
  if (prompt("편지·체크인·추첨 기록을 모두 지웁니다. 계속하려면 '지우기'를 입력하세요.") !== "지우기") return;
  await post("/api/wipe", { confirm: "지우기" });
  if (typeof loadLetters === "function") loadLetters(true);
  toast("편지·체크인을 모두 지웠어요");
});
$("#test-reset").addEventListener("click", async () => {
  if (!confirm("테스트 기록을 지울까요?\n\n남는 것: 팀 이름, 편지, 명단·문제·사진, 설정\n지우는 것: 점수, 라운드, 점수 기록, 진행 중 게임, 사용한 문제, 입장 체크인, 추첨 기록")) return;
  const j = await post("/api/reset-test");
  if (j && j.ok !== false) toast("테스트 기록을 지웠어요");
});
$("#full-reset").addEventListener("click", () => {
  if (confirm("정말 전부 지울까요? 점수도 사라집니다.")) post("/api/reset");
});

// ------------------------------------------------------------ 접속 주소 + QR
let joinUrl = "";
let INFO = null; // {play, hello, public}
const shortUrl = (u) => u.replace(/^https?:\/\//, "");
function paintQr() {
  if (!INFO || typeof qrcode !== "function") return;
  $$(".qr").forEach((el) => {
    const url = INFO[el.dataset.target || "play"];
    if (el.dataset.url === url) return;
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: +el.dataset.cell || 4, margin: 2, scalable: true });
    el.dataset.url = url;
  });
}
async function loadInfo() {
  try {
    const j = await (await fetch("/api/info", { cache: "no-store" })).json();
    if (INFO && j.play === INFO.play) return;
    INFO = j;
    joinUrl = shortUrl(j.play);
    $$(".join-url, .join-url-inline").forEach((el) => (el.textContent = joinUrl));
    $$(".hello-url").forEach((el) => (el.textContent = shortUrl(j.hello)));
    $("#qr-note").textContent = j.public ? "아무 곳이나 누르면 닫힘" : "같은 와이파이에 연결해야 합니다 · 아무 곳이나 누르면 닫힘";
    setQrTab(qrTab);
  } catch (e) { /* 재시도 */ }
}
let qrTab = "hello";
function setQrTab(t) {
  qrTab = t;
  $$("[data-qr-tab]").forEach((b) => b.classList.toggle("on", b.dataset.qrTab === t));
  const big = $("#qr-big");
  big.dataset.target = t;
  big.dataset.url = "";
  $("#qr-title").textContent = t === "hello" ? "입장하면서 편지 남기기" : "폰으로 게임 참가";
  if (INFO) $("#qr-url").textContent = shortUrl(INFO[t]);
  paintQr();
}
function openQr(t) { $("#qr-overlay").classList.remove("hidden"); setQrTab(t || qrTab); }
function closeQr() { $("#qr-overlay").classList.add("hidden"); }
$("#qr-open").addEventListener("click", () => openQr());
$("#qr-overlay").addEventListener("click", (e) => {
  const b = e.target.closest("[data-qr-tab]");
  if (b) return setQrTab(b.dataset.qrTab);
  if (!e.target.closest("a")) closeQr();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeQr(); });
loadInfo();
setInterval(loadInfo, 5000); // 와이파이/핫스팟을 바꿔도 주소와 QR이 따라 바뀜

// ------------------------------------------------------------ 루프
FX.sky($("#sky"));
setTab(tab);
refresh();
setInterval(refresh, 400);
const muteBtn = $("#mute");
const paintMute = () => (muteBtn.textContent = FX.isMuted() ? "소리 꺼짐" : "소리 켜짐");
muteBtn.addEventListener("click", () => { FX.setMuted(!FX.isMuted()); paintMute(); if (!FX.isMuted()) FX.play("place"); });
paintMute();
setInterval(() => { if (S && S.setup) { tickG1(); tickTyping(); } }, 100);
