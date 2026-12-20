"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const device = localStorage.getItem("device") || uid();
localStorage.setItem("device", device);

let S = null;
let tag = "";
let me = JSON.parse(localStorage.getItem("me") || "null"); // {team, name}
let pickTeam = me ? me.team : null;
let lastKey = "";
let result = null;        // 마지막 제출 결과 {gameId, ok, err, rank, elapsed, text}
let sending = false;
let clockOffset = 0;
const serverNow = () => Date.now() + clockOffset;
const counting = () => S && S.game && S.game.status === "running" && serverNow() < S.game.started_at;
const FIRST = { g3: 1, g4: 1, chosung: 1, photo: 1 };
const isList = (g) => g && (g.type === "list_members" || g.type === "list_attendees");
const myKey = () => me && `${me.team}:${me.name}`;
const answers = JSON.parse(sessionStorage.getItem("answers") || "{}"); // 이구동성·OX에서 낸 답 (게임id:문제 → 답)
const saveAnswer = (k, v) => { answers[k] = v; sessionStorage.setItem("answers", JSON.stringify(answers)); };
// 비공개 게임: 순위가 열리면 앞 화면에서 두구두구 하는 동안 폰도 두구두구 후 공개
const RACE = { g3: 1, g4: 1, chosung: 1, photo: 1, echo: 1, ox: 1, list_members: 1, list_attendees: 1 };
const HOLD_MS = 4200;
const sawHidden = {}, holdUntil = {};
function trackHold(g) {
  if (!g || !RACE[g.type]) return;
  if (g.rank_hidden) { sawHidden[g.id] = 1; return; }
  if (sawHidden[g.id] && !holdUntil[g.id]) {
    holdUntil[g.id] = Date.now() + HOLD_MS;
    if (g.ranking.length) FX.drumroll(HOLD_MS / 1000);
    setTimeout(() => {
      lastKey = ""; render(); finishEvents();
      if (g.ranking.length) FX.crash();
    }, HOLD_MS + 50);
  }
}
// 폰 두구두구: 팀 이름이 돌다가 점점 느려진다
function rollPhone(g) {
  const el = $("#pdrum");
  if (!el) return;
  const names = g.ranking.length ? g.ranking.slice(0, 10).map((r) => r.team) : S.teams.map((_, i) => i);
  const t0 = Date.now(), end = holdUntil[g.id];
  let last = -1;
  (function tick() {
    if (!$("#pdrum") || Date.now() >= end) return;
    let i = 0;
    if (names.length > 1) do { i = Math.floor(Math.random() * names.length); } while (i === last);
    last = i;
    el.textContent = S.teams[names[i]].name;
    el.style.setProperty("--tc", teamColor(names[i]));
    const p = (Date.now() - t0) / (end - t0);
    setTimeout(tick, 50 + 280 * Math.pow(p, 2.4));
  })();
}
const holding = (g) => !!(g && holdUntil[g.id] && Date.now() < holdUntil[g.id]);

async function refresh() {
  try {
    const r = await fetch("/api/state?v=" + tag, { cache: "no-store" });
    const j = await r.json();
    clockOffset = +r.headers.get("X-Server-Now") - Date.now();
    if (j.same) return tickAll();
    S = j;
    tag = r.headers.get("X-State-Tag") || "";
    if (j.build) { // 새로 배포되면 다시 불러온다 (쓰던 답은 입력 중이 아닐 때만)
      if (!refresh.build) refresh.build = j.build;
      else if (j.build !== refresh.build && !(document.activeElement && document.activeElement.id === "ans" && document.activeElement.value)) location.reload();
    }
    trackHold(S.game);
    if (me && (!S.setup || me.team >= S.teams.length)) { me = null; localStorage.removeItem("me"); }
    render();
    updateLive();
    finishEvents();
  } catch (e) { /* 재시도 */ }
}
async function post(path, data) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  return r.json();
}

function myRank() {
  const g = S.game;
  return g && me ? g.ranking.find((r) => r.team === me.team) : null;
}

function myPassed() {
  const g = S.game;
  if (!g || !me) return false;
  if (g.rank_hidden) return (g.passed || []).includes(me.team);
  return !!(g.race && g.race.some((r) => r.team === me.team && r.done));
}

function render() {
  const g = S.game;
  const rank = myRank();
  const passed = myPassed() || !!(g && result && result.gameId === g.id && result.correct);
  const phase = !S.setup ? "nosetup" : !me ? "join" : !g ? "wait" : counting() ? "count" : holding(g) ? "drum" : g.status;
  const extra = !g ? null
    : g.type === "ox" ? [g.qi, g.phase, g.alive.includes(myKey()), g.correct]
    : g.type === "echo" ? null
    : isList(g) ? null
    : [rank && rank.rank, passed, result && result.gameId === g.id && result.correct];
  const key = JSON.stringify([phase, me, g && g.id, extra, phase === "join" && S.teams.map((t) => t.name), g && !!g.prompt,
    g && g.status !== "running" && g.ranking]);
  $("#me").textContent = me ? `${S.teams[me.team].name} · ${me.name}` : "참가하기";
  $("#me").classList.toggle("has", !!me);
  if (me) $("#me").style.setProperty("--tc", teamColor(me.team));
  $("#change").classList.toggle("hidden", !me);
  if (key === lastKey) return;
  lastKey = key;
  const body = $("#body");

  if (phase === "nosetup") {
    body.innerHTML = `<div class="wait"><b>준비 중</b><span class="muted">진행자가 팀을 만들면 참가할 수 있어요.</span></div>`;
    return;
  }
  if (phase === "join") {
    body.innerHTML = `<h2>팀 고르기</h2>
      <div class="pick-team ${S.teams.length > 12 ? "many" : ""}">${S.teams.map((t, i) => `<button data-t="${i}" class="${pickTeam === i ? "on" : ""}" style="--tc:${teamColor(i)}">${esc(t.name)}</button>`).join("")}</div>
      <h2 style="margin-top:10px">이름</h2>
      <input type="text" id="name" maxlength="20" placeholder="이름" autocomplete="off">
      <button class="primary big" id="join">입장</button>`;
    body.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => {
      pickTeam = +b.dataset.t;
      body.querySelectorAll("[data-t]").forEach((x) => x.classList.toggle("on", x === b));
    }));
    $("#name").value = localStorage.getItem("lastName") || "";
    $("#join").onclick = () => {
      const name = $("#name").value.trim();
      if (pickTeam === null) return alert("팀을 골라주세요");
      if (!name) return alert("이름을 입력해주세요");
      me = { team: pickTeam, name };
      localStorage.setItem("me", JSON.stringify(me));
      localStorage.setItem("lastName", name);
      post("/api/checkin", { device, name }).catch(() => {}); // 오늘 참석자 명단에 들어감
      lastKey = "";
      render();
    };
    return;
  }
  if (phase === "count") {
    body.innerHTML = `<h2>곧 시작!</h2><div class="pcount num" id="pcount"></div><div id="live"></div>`;
    tickCount();
    return;
  }
  if (phase === "drum") {
    body.innerHTML = `<div class="wait"><b>두구두구…</b><span class="muted">이번 문제 순위는?</span>
      <div class="pdrum" id="pdrum"></div></div>`;
    rollPhone(g);
    return;
  }
  if (!g || g.status === "applied") {
    body.innerHTML = `<div class="wait"><b>대기 중</b><span class="muted">문제가 시작되면 자동으로 입력창이 열려요.</span></div>`;
    return;
  }
  if (g.status === "ended") {
    const what = FIRST[g.type] ? (rank ? `우리 팀 ${rank.rank}등 (${esc(rank.name)})` : "이번 문제는 순위에 못 들었어요.")
      : rank ? `우리 팀 ${rank.rank}등!` : "결과를 앞 화면에서 확인하세요.";
    body.innerHTML = `<div class="wait"><b>마감</b><span class="muted">${what}</span></div>
      ${g.type === "ox" && g.correct ? `<div class="result ${answers[g.id + ":" + g.qi] === g.correct ? "ok" : "no"}">마지막 문제 정답: ${g.correct}</div>` : ""}
      ${rankList(g, RACE[g.type] && sawHidden[g.id])}`;
    return;
  }
  if (g.type === "ox") return renderOx(g, body);
  if (g.type === "echo") return renderEcho(g, body);
  if (isList(g)) return renderList(g, body);

  // 팀별 첫 정답 게임 (영타·장문·초성·사진)
  if (rank) {
    body.innerHTML = `<div class="result ok">우리 팀 ${rank.rank}등!
      <small>${esc(rank.name)} · ${(rank.elapsed / 1000).toFixed(2)}초</small></div>
      ${g.race ? `<h2>실시간 레이스</h2>` : ""}<div id="live"></div>`;
    return;
  }
  if (passed) { // 정답이면 입력창을 닫는다
    body.innerHTML = `<div class="result ok big-ok">정답! 🎉
      <small>우리 팀 통과. 등수는 마감하면 두구두구로 공개돼요.</small></div>
      <div id="live"></div>`;
    return;
  }
  const oneLine = g.type !== "g4";
  const head = {
    g3: `<h2>이 글자를 한글로</h2><div class="pprompt">${g.prompt ? esc(g.prompt) : "…"}</div>`,
    g4: `<h2>앞 화면의 글을 똑같이 입력</h2><p class="muted" style="margin:0">띄어쓰기·문장부호까지 같아야 정답이에요. 붙여넣기는 안 돼요.</p>`,
    chosung: `<h2>이 초성의 한지회 회원은?</h2><div class="pprompt cho">${g.prompt ? esc(g.prompt) : "…"}</div>`,
    photo: `<h2>앞 화면 사진 속 사람은 누구?</h2><p class="muted" style="margin:0">이름을 써서 제출하세요. 틀려도 다시 낼 수 있어요.</p>`,
  }[g.type];
  body.innerHTML = `${head}
    ${oneLine ? `<input type="text" id="ans" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="${g.type === "g3" ? "한글로 입력" : "이름"}">`
      : `<textarea id="ans" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="여기에 입력"></textarea>`}
    <button class="primary big" id="send">제출</button>
    <div id="res"></div>
    <div id="live"></div>`;
  const ans = $("#ans");
  const draftKey = "draft-" + g.id;
  ans.value = sessionStorage.getItem(draftKey) || "";
  ans.addEventListener("input", () => { sessionStorage.setItem(draftKey, ans.value); if (g.race) queueProgress(); });
  noPaste(ans);
  if (oneLine) ans.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } });
  $("#send").onclick = send;
  if (result && result.gameId === g.id) showResult(result);
}
function noPaste(el) {
  el.addEventListener("paste", (e) => e.preventDefault());
  el.addEventListener("drop", (e) => e.preventDefault());
  el.addEventListener("beforeinput", (e) => { if (e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop") e.preventDefault(); });
}

// ---- 이름 많이 쓰기: 쓰는 동안 자동 저장, 시간이 끝나면 마지막으로 한 번 더 저장
function renderList(g, body) {
  const draftKey = "draft-" + g.id;
  body.innerHTML = `<h2>${g.type === "list_members" ? "아는 한지회 회원 이름을 모두!" : "오늘 온 사람 이름을 모두!"}</h2>
    <div class="list-top"><span class="pcount small num" id="ltime"></span><span id="lcount" class="muted"></span></div>
    <textarea id="ans" class="names" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
      placeholder="한 줄에 한 명씩 (쉼표로 구분해도 돼요)"></textarea>
    <p class="muted" style="margin:0">자동으로 저장돼요. 팀원이 쓴 이름은 합쳐서 셉니다.</p>`;
  const ans = $("#ans");
  ans.value = sessionStorage.getItem(draftKey) || "";
  const count = () => ($("#lcount").textContent = `${ans.value.split(/[\n,，、;]+/).filter((x) => x.trim()).length}명 썼어요`);
  count();
  ans.addEventListener("input", () => { sessionStorage.setItem(draftKey, ans.value); count(); queueProgress(1000); });
  noPaste(ans);
  tickList();
}
let listFinal = null;
function tickList() {
  const g = S && S.game;
  const el = $("#ltime");
  if (!el || !isList(g) || g.status !== "running") return;
  const left = (g.ends_at - serverNow()) / 1000;
  el.textContent = left > 0 ? Math.ceil(left) + "초" : "끝!";
  el.classList.toggle("low", left <= 10);
  const ans = $("#ans");
  if (left <= 0 && ans && listFinal !== g.id) {
    listFinal = g.id;
    ans.blur();
    ans.readOnly = true;
    setTimeout(() => post("/api/submit", { game_id: g.id, team: me.team, name: me.name, text: ans.value })
      .then((j) => { $("#lcount").textContent = j.ok ? `${j.saved}명 제출 완료!` : j.error; }), 50);
  }
}

// ---- 이구동성
function renderEcho(g, body) {
  const mine = answers[g.id];
  body.innerHTML = `<h2>이구동성! 팀원과 같은 답을</h2><div class="pprompt q">${esc(g.prompt || "")}</div>
    <input type="text" id="ans" maxlength="40" autocomplete="off" placeholder="내 답" value="${esc(mine || "")}">
    <button class="primary big" id="send">${mine ? "답 바꾸기" : "제출"}</button>
    <div id="res">${mine ? `<div class="result ok">제출함: <b>${esc(mine)}</b><small>마감 전까지 바꿀 수 있어요</small></div>` : ""}</div>`;
  const go = async () => {
    const ans = $("#ans");
    ans.blur();
    await new Promise((r) => setTimeout(r, 30));
    const text = ans.value.trim();
    if (!text) return;
    const j = await post("/api/submit", { game_id: g.id, team: me.team, name: me.name, text });
    if (!j.ok) return ($("#res").innerHTML = `<div class="result no">${esc(j.error)}</div>`);
    saveAnswer(g.id, text);
    lastKey = ""; render();
  };
  $("#send").onclick = go;
  $("#ans").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); go(); } });
}

// ---- OX 서바이벌
function renderOx(g, body) {
  const k = myKey();
  const alive = g.alive.includes(k);
  const joined = alive || g.qi > 0 || g.phase === "reveal";
  const mine = answers[g.id + ":" + g.qi];
  const outNow = g.phase === "reveal" && g.last_out.length && mine && !alive; // 이번 문제에서 막 탈락
  if (!alive && joined && !outNow) {
    body.innerHTML = `<div class="wait"><b>탈락 😢</b><span class="muted">다음 판을 노려요! 생존 ${g.alive.length}명</span></div>
      <div class="pprompt q">${esc(g.prompt)}</div>`;
    return;
  }
  if (g.phase === "reveal") {
    const right = alive; // 서버 기준 생존 여부
    body.innerHTML = `<div class="pprompt q">${esc(g.prompt)}</div>
      <div class="result ${right || g.all_wrong ? "ok" : "no"}">정답은 ${g.correct}!
        <small>${g.all_wrong ? "모두 틀려서 전원 생존!" : right ? `살아남았어요 · 생존 ${g.alive.length}명` : mine ? "탈락했어요 😢" : "답을 안 내서 탈락 😢"}</small></div>`;
    if (navigator.vibrate) navigator.vibrate(right ? 80 : [200, 80, 200]);
    return;
  }
  body.innerHTML = `<h2>Q${g.qi + 1}. <span class="pcount small num" id="oxtime"></span></h2><div class="pprompt q">${esc(g.prompt)}</div>
    <div class="ox-btns"><button data-ox="O" class="${mine === "O" ? "on" : ""}">O</button><button data-ox="X" class="${mine === "X" ? "on" : ""}">X</button></div>
    <div id="res">${mine ? `<div class="result ok">${mine} 선택 · 마감 전까지 바꿀 수 있어요</div>` : ""}</div>`;
  body.querySelectorAll("[data-ox]").forEach((b) => (b.onclick = async () => {
    const j = await post("/api/submit", { game_id: g.id, team: me.team, name: me.name, text: b.dataset.ox });
    if (!j.ok) return ($("#res").innerHTML = `<div class="result no">${esc(j.error)}</div>`);
    saveAnswer(g.id + ":" + g.qi, b.dataset.ox);
    if (navigator.vibrate) navigator.vibrate(30);
    lastKey = ""; render();
  }));
  tickOx();
}
function tickOx() {
  const g = S && S.game;
  const el = $("#oxtime");
  if (!el || !g || g.type !== "ox") return;
  const left = (g.deadline - serverNow()) / 1000;
  el.textContent = left > 0 ? Math.ceil(Math.min(left, g.seconds)) + "초" : "마감";
  el.classList.toggle("low", left <= 3);
}

// 입력 진행률을 서버로 (진행자 화면 레이스·명단 집계용). 0.5초마다, 바뀐 것만.
let progT = null, progLast = "";
function queueProgress(wait = 500) {
  if (progT) return;
  progT = setTimeout(() => {
    progT = null;
    const ans = $("#ans");
    if (!ans || !S.game || !me) return;
    const sig = S.game.id + "|" + ans.value;
    if (sig === progLast) return;
    progLast = sig;
    fetch("/api/progress", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ game_id: S.game.id, team: me.team, name: me.name, text: ans.value }),
    }).catch(() => {});
  }, wait);
}

function updateLive() {
  const box = $("#live");
  const g = S && S.game;
  if (!box || !g || !me) return;
  if (g.rank_hidden) {
    box.innerHTML = `<p class="muted" style="text-align:center;margin:12px 0 0">레이스 비공개 · 마감하면 두구두구로 공개</p>`;
    return;
  }
  if (!g.race) return;
  const by = Object.fromEntries(g.race.map((r) => [r.team, r]));
  const fin = Object.fromEntries(g.ranking.map((r) => [r.team, r]));
  const lanes = S.teams.map((t, i) => ({ i, t, pct: fin[i] ? 100 : (by[i] ? by[i].pct : 0), f: fin[i], d: !!(fin[i] || (by[i] && by[i].done)) }))
    .sort((a, b) => (a.f ? a.f.rank : 1e9) - (b.f ? b.f.rank : 1e9) || b.pct - a.pct || a.i - b.i);
  // 팀이 많으면 상위 5팀 + 우리 팀만
  const shown = lanes.map((L, idx) => ({ ...L, idx })).filter((L) => lanes.length <= 10 || L.idx < 5 || L.i === me.team);
  box.innerHTML = `<div class="mini-race">${shown.map(({ idx, ...L }) => `<div class="mr ${L.i === me.team ? "me" : ""} ${L.d ? "done" : ""}" style="--tc:${teamColor(L.i)}">
    <span>${L.f ? medal(L.f.rank) : L.d ? "✓" : idx + 1}</span><span class="t">${esc(L.t.name)}</span>
    <span class="tr"><i style="width:${L.pct}%"></i></span><span class="p">${L.d ? "통과" : L.pct + "%"}</span></div>`).join("")}</div>`;
}

const seenFinish = {};
function finishEvents() {
  const g = S.game;
  if (!g || !me || !FIRST[g.type] || holding(g)) return;
  const prev = seenFinish[g.id];
  seenFinish[g.id] = g.ranking.length;
  if (prev === undefined) return;
  // 비공개 게임: 마감 때 등수가 한꺼번에 공개되면 우리 팀 배너만
  const fresh = RACE[g.type] && prev === 0 ? g.ranking.filter((r) => r.team === me.team) : g.ranking.slice(prev);
  for (const r of fresh) {
    const mine = r.team === me.team;
    FX.banner(`<small>${medal(r.rank)} ${r.rank}등</small><b>${esc(S.teams[r.team].name)}</b><span>${mine ? "우리 팀이에요!" : esc(r.name) + " 통과"}</span>`, mine ? "win" : "", mine ? 2600 : 1500);
    if (mine) { FX.play("win"); FX.confetti(100); }
    else FX.play("place");
    if (navigator.vibrate) navigator.vibrate(mine ? [80, 60, 80, 60, 200] : 120);
  }
}

let cdLast = null;
function tickCount() {
  const el = $("#pcount");
  const g = S && S.game;
  if (!el || !g) return;
  const left = (g.started_at - serverNow()) / 1000;
  if (left <= 0) { if (!tickCount.busy) { tickCount.busy = true; lastKey = ""; tag = ""; refresh().finally(() => (tickCount.busy = false)); } return; }
  const n = Math.ceil(left);
  if (cdLast !== n) { cdLast = n; el.textContent = n; FX.play("tick"); if (navigator.vibrate) navigator.vibrate(40); }
}
function tickAll() { tickCount(); tickList(); tickOx(); }
setInterval(tickAll, 200);

function rankList(g, cascade = false) {
  if (!g.ranking.length) return "";
  const val = (r) => FIRST[g.type] ? `${(r.elapsed / 1000).toFixed(2)}초`
    : g.type === "echo" ? `${r.score}명 일치` : g.type === "ox" ? `${r.score}명 생존` : `${r.score}명`;
  return `<table class="rank ${cascade ? "cascade" : ""}"><tbody>${g.ranking.map((r, i) => `<tr class="${me && r.team === me.team ? "me" : ""}" style="animation-delay:${Math.min(i, 12) * 0.25}s"><td class="r num">${r.rank}</td>
    <td><b>${esc(S.teams[r.team].name)}</b> ${FIRST[g.type] ? `<span class="muted">${esc(r.name)}</span>` : ""}</td>
    <td class="num">${val(r)}</td></tr>`).join("")}</tbody></table>`;
}

async function send() {
  if (sending) return;
  const ans = $("#ans");
  ans.blur(); // 한글 조합 중인 마지막 글자 확정
  await new Promise((r) => setTimeout(r, 30));
  const text = ans.value;
  if (!text.trim()) return;
  sending = true;
  $("#send").disabled = true;
  const gameId = S.game.id;
  try {
    const j = await post("/api/submit", { game_id: gameId, team: me.team, name: me.name, text });
    if (!j.ok) { showResult({ error: j.error }); return; }
    result = { gameId, ...j, text };
    if (j.correct) {
      if (navigator.vibrate) navigator.vibrate([60, 40, 120]);
      lastKey = ""; render(); tag = ""; await refresh(); return; // 정답이면 입력창을 바로 닫는다
    }
    showResult(result);
  } catch (e) {
    showResult({ error: "전송 실패. 인터넷 연결을 확인하세요." });
  } finally {
    sending = false;
    const b = $("#send"); if (b) b.disabled = false;
  }
}

function showResult(r) {
  const box = $("#res");
  if (!box) return;
  if (r.error) { box.innerHTML = `<div class="result no">${esc(r.error)}</div>`; return; }
  let diff = "";
  if (r.err !== null && r.err !== undefined) {
    const t = r.text.trimEnd();
    diff = `<div class="diff">${esc(t.slice(0, r.err))}<mark>${esc(t.slice(r.err, r.err + 1) || " ")}</mark>${esc(t.slice(r.err + 1))}</div>
      <small>${r.err + 1}번째 글자부터 달라요.</small>`;
  }
  box.innerHTML = `<div class="result no big-no">오답! ❌<small>다시 고쳐서 제출하세요.</small>${diff}</div>`;
  box.firstChild.classList.remove("shake"); void box.firstChild.offsetWidth; box.firstChild.classList.add("shake");
  if (navigator.vibrate) navigator.vibrate([200, 80, 200]);
}

$("#change").onclick = () => {
  if (!confirm("팀/이름을 바꿀까요?")) return;
  me = null;
  localStorage.removeItem("me");
  lastKey = "";
  render();
};

refresh();
setInterval(refresh, 600);
