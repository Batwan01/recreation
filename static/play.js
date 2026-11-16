"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let S = null;
let me = JSON.parse(localStorage.getItem("me") || "null"); // {team, name}
let pickTeam = me ? me.team : null;
let lastKey = "";
let result = null;        // 마지막 제출 결과 {gameId, ok, err, rank, elapsed, text}
let sending = false;

async function refresh() {
  try {
    S = await (await fetch("/api/state", { cache: "no-store" })).json();
    if (me && (!S.setup || me.team >= S.teams.length)) { me = null; localStorage.removeItem("me"); }
    render();
  } catch (e) { /* 재시도 */ }
}

function myRank() {
  const g = S.game;
  return g && me ? g.ranking.find((r) => r.team === me.team) : null;
}

function render() {
  const g = S.game;
  const rank = myRank();
  const phase = !S.setup ? "nosetup" : !me ? "join" : !g ? "wait" : g.status;
  const key = JSON.stringify([phase, me, g && g.id, rank && rank.rank, result && result.gameId === (g && g.id) && result.correct,
    phase === "join" && S.teams.map((t) => t.name), g && g.status !== "running" && g.ranking]);
  $("#me").textContent = me ? `${S.teams[me.team].name} · ${me.name}` : "참가하기";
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
      <div class="pick-team">${S.teams.map((t, i) => `<button data-t="${i}" class="${pickTeam === i ? "on" : ""}">${esc(t.name)}</button>`).join("")}</div>
      <h2 style="margin-top:10px">이름</h2>
      <input type="text" id="name" maxlength="20" placeholder="이름 또는 별명" autocomplete="off">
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
      lastKey = "";
      render();
    };
    return;
  }
  if (!g || g.status === "applied") {
    body.innerHTML = `<div class="wait"><b>대기 중</b><span class="muted">문제가 시작되면 자동으로 입력창이 열려요.</span></div>`;
    return;
  }
  if (g.status === "ended") {
    body.innerHTML = `<div class="wait"><b>마감</b><span class="muted">${rank ? `우리 팀 ${rank.rank}등 (${esc(rank.name)})` : "이번 문제는 순위에 못 들었어요."}</span></div>
      ${rankList(g)}`;
    return;
  }

  // running
  if (rank) {
    body.innerHTML = `<div class="result ok">우리 팀 ${rank.rank}등!
      <small>${esc(rank.name)} · ${(rank.elapsed / 1000).toFixed(2)}초</small></div>
      <div class="wait"><span class="muted">다른 팀을 기다리는 중…</span></div>`;
    return;
  }
  const g3 = g.type === "g3";
  body.innerHTML = `${g3
      ? `<h2>이 글자를 한글로</h2><div class="pprompt">${esc(g.prompt)}</div>`
      : `<h2>앞 화면의 글을 똑같이 입력</h2><p class="muted" style="margin:0">띄어쓰기·문장부호까지 같아야 정답이에요. 붙여넣기는 안 돼요.</p>`}
    ${g3 ? `<input type="text" id="ans" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="한글로 입력">`
         : `<textarea id="ans" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="여기에 입력"></textarea>`}
    <button class="primary big" id="send">제출</button>
    <div id="res"></div>`;
  const ans = $("#ans");
  const draftKey = "draft-" + g.id;
  ans.value = sessionStorage.getItem(draftKey) || "";
  ans.addEventListener("input", () => sessionStorage.setItem(draftKey, ans.value));
  ans.addEventListener("paste", (e) => e.preventDefault());
  ans.addEventListener("drop", (e) => e.preventDefault());
  ans.addEventListener("beforeinput", (e) => { if (e.inputType === "insertFromPaste" || e.inputType === "insertFromDrop") e.preventDefault(); });
  if (g3) ans.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); send(); } });
  $("#send").onclick = send;
  if (result && result.gameId === g.id) showResult(result);
}

function rankList(g) {
  if (!g.ranking.length) return "";
  return `<table class="rank"><tbody>${g.ranking.map((r) => `<tr><td class="r num">${r.rank}</td>
    <td><b>${esc(S.teams[r.team].name)}</b> <span class="muted">${esc(r.name)}</span></td>
    <td class="num">${(r.elapsed / 1000).toFixed(2)}초</td></tr>`).join("")}</tbody></table>`;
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
    const r = await fetch("/api/submit", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ game_id: gameId, team: me.team, name: me.name, text }),
    });
    const j = await r.json();
    if (!j.ok) { showResult({ error: j.error }); return; }
    result = { gameId, ...j, text };
    if (j.correct && j.rank) { lastKey = ""; await refresh(); return; }
    showResult(result);
  } catch (e) {
    showResult({ error: "전송 실패. 와이파이를 확인하세요." });
  } finally {
    sending = false;
    const b = $("#send"); if (b) b.disabled = false;
  }
}

function showResult(r) {
  const box = $("#res");
  if (!box) return;
  if (r.error) { box.innerHTML = `<div class="result no">${esc(r.error)}</div>`; return; }
  if (r.correct) { box.innerHTML = `<div class="result ok">정답! <small>우리 팀은 이미 순위에 있어요.</small></div>`; return; }
  let diff = "";
  if (r.err !== null && r.err !== undefined) {
    const t = r.text.trimEnd();
    diff = `<div class="diff">${esc(t.slice(0, r.err))}<mark>${esc(t.slice(r.err, r.err + 1) || " ")}</mark>${esc(t.slice(r.err + 1))}</div>
      <small>${r.err + 1}번째 글자부터 달라요.</small>`;
  }
  box.innerHTML = `<div class="result no">틀렸어요. 다시 제출하세요.${diff}</div>`;
}

$("#change").onclick = () => {
  if (!confirm("팀/이름을 바꿀까요?")) return;
  me = null;
  localStorage.removeItem("me");
  lastKey = "";
  render();
};

refresh();
setInterval(refresh, 700);
