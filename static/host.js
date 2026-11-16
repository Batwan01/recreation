"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let S = null;          // 서버 상태
let clockOffset = 0;   // 서버시각 - 로컬시각
let tab = location.hash.slice(1) || localStorage.getItem("host-tab") || "board";
const sig = {};        // 섹션별 마지막 렌더 시그니처

async function post(path, body = {}) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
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

async function refresh() {
  try {
    const r = await fetch("/api/state?role=host", { cache: "no-store" });
    S = await r.json();
    clockOffset = S.server_now - Date.now();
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
  names: $$("#ob-names input").map((i) => i.value),
}));

// ------------------------------------------------------------ 탭
function setTab(t) {
  tab = t;
  localStorage.setItem("host-tab", t);
  $$(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  $$(".view").forEach((v) => v.classList.toggle("on", v.id === "v-" + t));
  Object.keys(sig).forEach((k) => delete sig[k]);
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
  if (tab === "board") renderBoard();
  if (tab === "g1") renderG1();
  if (tab === "g3" || tab === "g4") renderTyping(tab);
  if (tab === "settings") renderSettings();
}

// ------------------------------------------------------------ 스코어보드
const lastScores = {};
function renderBoard() {
  if (!changed("board", [S.teams, S.settings.buttons, S.log.length])) return;
  const sorted = [...new Set(S.teams.map((t) => t.score))].sort((a, b) => b - a);
  const top = sorted[0];
  const anyScore = S.teams.some((t) => t.score !== 0);
  $("#board").innerHTML = S.teams.map((t, i) => {
    const place = sorted.indexOf(t.score) + 1;
    const lead = anyScore && t.score === top;
    return `<div class="team ${lead ? "lead" : ""}">
      <div class="head"><span class="name">${esc(t.name)}</span><span class="place">${anyScore ? place + "위" : ""}</span></div>
      <div class="score num" data-i="${i}">${t.score}</div>
      <div class="btns">
        ${S.settings.buttons.map((v) => `<button data-team="${i}" data-d="${v}">+${v}</button>`).join("")}
        ${S.settings.buttons.map((v) => `<button class="minus" data-team="${i}" data-d="${-v}">−${v}</button>`).join("")}
      </div>
    </div>`;
  }).join("");
  $$("#board .score").forEach((el) => {
    const i = el.dataset.i;
    if (lastScores[i] !== undefined && lastScores[i] !== S.teams[i].score) el.classList.add("bump");
    lastScores[i] = S.teams[i].score;
  });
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
$("#board").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-team]");
  if (b) post("/api/score", { team: +b.dataset.team, delta: +b.dataset.d });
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
      body.innerHTML = `<div class="empty">다른 게임(${g.type === "g3" ? "영타 맞추기" : "장문 입력"})이 진행 중입니다.<br><br>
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

  if (!changed(key, [g.id, g.status, g.ranking, g.subs.length, showAnswer])) return;
  const running = g.status === "running";
  const promptHtml = type === "g3"
    ? `<div class="prompt qwerty">${esc(g.prompt)}${showAnswer || !running ? `<span class="answer">정답: ${esc(g.answer)}</span>` : ""}</div>`
    : `<div class="prompt passage">${esc(g.prompt)}</div>`;
  const rows = g.ranking.map((r) => `<tr>
      <td class="r num">${r.rank}</td>
      <td><b>${esc(S.teams[r.team].name)}</b> <span class="muted">${esc(r.name)}</span></td>
      <td class="num">${fmtSec(r.elapsed)}</td>
      <td class="num muted">${r.rank === 1 ? "—" : "+" + fmtSec(r.gap)}</td>
      <td class="pt num">${r.points ? "+" + r.points : "0"}</td></tr>`).join("");
  const feed = [...g.subs].reverse().map((s) => `<div>
      <span class="${s.ok ? "o" : "x"}">${s.ok ? "정답" : "오답"}</span>
      <span><b>${esc(S.teams[s.team].name)}</b> ${esc(s.name)}</span>
      <span class="txt">${running && !showAnswer ? "" : esc(s.text)}</span>
      <span class="num muted">${fmtSec(s.t - g.started_at)}</span></div>`).join("");
  const controls = running
    ? `<button class="primary big" id="t-end">제출 마감</button>
       ${type === "g3" ? `<button id="t-ans">${showAnswer ? "정답 숨기기" : "정답 보기"}</button>` : ""}`
    : g.status === "ended"
      ? `<button class="primary big" id="t-apply">점수 반영</button><button id="t-close">반영 안 하고 닫기</button>`
      : `<span class="accent" style="font-weight:800">점수 반영 완료</span><button class="primary big" id="t-next">다음 문제</button><button id="t-close">닫기</button>`;

  body.innerHTML = `${promptHtml}
    <div class="split">
      <div>
        <h2>순위 (서버 도착 순)</h2>
        <table class="rank"><thead><tr><th>#</th><th>팀 / 이름</th><th>걸린 시간</th><th>1등과 차이</th><th style="text-align:right">점수</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="5" class="muted">아직 정답자가 없습니다.</td></tr>`}</tbody></table>
        <div class="row" style="margin-top:16px">${controls}</div>
      </div>
      <div>
        <h2>제출 기록 (${g.subs.length})</h2>
        <div class="feed">${feed || `<div class="muted">제출을 기다리는 중…</div>`}</div>
      </div>
    </div>`;
  const on = (id, fn) => { const b = $("#" + id, body); if (b) b.onclick = fn; };
  on("t-end", () => post("/api/game/end"));
  on("t-ans", () => { showAnswer = !showAnswer; render(); });
  on("t-apply", () => {
    const summary = g.ranking.filter((r) => r.points).map((r) => `${r.rank}등 ${S.teams[r.team].name} +${r.points}`).join("\n");
    if (confirm(summary ? `아래대로 점수를 반영할까요?\n\n${summary}` : "정답자가 없습니다. 이대로 마칠까요?")) post("/api/game/apply");
  });
  on("t-close", () => (g.status === "applied" || confirm("점수를 반영하지 않고 닫을까요?")) && post("/api/game/close"));
  on("t-next", () => { showAnswer = false; post("/api/game/start", { type }); });
}
function tickTyping() {
  for (const type of ["g3", "g4"]) {
    const el = $(`#${type}-timer`);
    const g = S && S.game;
    if (!g || g.type !== type) { el.textContent = ""; continue; }
    if (g.status === "running") el.textContent = fmtClock((serverNow() - g.started_at) / 1000 - 0.999);
    else el.textContent = "마감";
  }
}

// ------------------------------------------------------------ 설정
function chip(value, suffix, removable) {
  return `<div class="chip"><input type="number" value="${value}"><span>${suffix}</span>${removable ? `<button type="button" class="rm">×</button>` : ""}</div>`;
}
function renderSettings() {
  $("#used-info").textContent = `남은 단어 ${S.remaining.words}개 · 영타 문장 ${S.remaining.phrases}개 · 장문 ${S.remaining.passages}개`;
  if (!changed("settings", [S.teams.map((t) => t.name), S.settings, S.rounds])) return;
  $("#set-names").innerHTML = S.teams.map((t) => `<input type="text" value="${esc(t.name)}">`).join("");
  $("#set-rounds").value = S.rounds;
  $("#set-buttons").innerHTML = S.settings.buttons.map((v) => chip(v, "점", true)).join("");
  $("#set-ranks").innerHTML = S.settings.rank_points.map((v, i) => `<div class="chip"><span style="padding-left:10px">${i + 1}등</span><input type="number" value="${v}"><span>점</span><button type="button" class="rm">×</button></div>`).join("");
  $("#set-g1-sec").value = S.settings.g1_seconds;
  $("#set-g1-cnt").value = S.settings.g1_count;
}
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
    names: $$("#set-names input").map((i) => i.value),
    rounds: +$("#set-rounds").value,
    buttons: $$("#set-buttons input").map((i) => +i.value).filter((v) => v > 0),
    rank_points: $$("#set-ranks input").map((i) => +i.value || 0),
    g1_seconds: +$("#set-g1-sec").value,
    g1_count: +$("#set-g1-cnt").value,
  });
  toast("저장했습니다");
});
$$("[data-reset-used]").forEach((b) => b.addEventListener("click", () =>
  post("/api/used/reset", { kind: b.dataset.resetUsed }).then(() => toast("사용 기록을 비웠습니다"))));
$("#full-reset").addEventListener("click", () => {
  if (confirm("정말 전부 지울까요? 점수도 사라집니다.")) post("/api/reset");
});

// ------------------------------------------------------------ 접속 주소 + QR
let joinUrl = "";
let joinFull = "";
function paintQr() {
  if (!joinFull || typeof qrcode !== "function") return;
  $$(".qr").forEach((el) => {
    if (el.dataset.url === joinFull) return;
    const qr = qrcode(0, "M");
    qr.addData(joinFull);
    qr.make();
    el.innerHTML = qr.createSvgTag({ cellSize: +el.dataset.cell || 4, margin: 2, scalable: true });
    el.dataset.url = joinFull;
  });
}
async function loadInfo() {
  try {
    const j = await (await fetch("/api/info", { cache: "no-store" })).json();
    if (j.url === joinFull) return;
    joinFull = j.url;
    joinUrl = j.url.replace(/^http:\/\//, "");
    $$(".join-url, .join-url-inline, #qr-url").forEach((el) => (el.textContent = joinUrl));
    paintQr();
  } catch (e) { /* 재시도 */ }
}
function openQr() { $("#qr-overlay").classList.remove("hidden"); paintQr(); }
function closeQr() { $("#qr-overlay").classList.add("hidden"); }
$("#qr-open").addEventListener("click", openQr);
$("#qr-overlay").addEventListener("click", closeQr);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeQr(); });
loadInfo();
setInterval(loadInfo, 5000); // 와이파이/핫스팟을 바꿔도 주소와 QR이 따라 바뀜

// ------------------------------------------------------------ 루프
setTab(tab);
refresh();
setInterval(refresh, 600);
setInterval(() => { if (S && S.setup) { tickG1(); tickTyping(); } }, 100);
