"use strict";
// 입장 체크인 + 편지 쓰기 (기기당 편지 1통, 다시 고칠 수 있음)
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const device = localStorage.getItem("device") || uid();
localStorage.setItem("device", device);

let name = localStorage.getItem("lastName") || "";
let letter = null;
const body = $("#body");

async function api(path, data) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error || "오류가 났어요");
  return j;
}

function stepName() {
  body.innerHTML = `<p class="lead">어서 오세요! 이름을 알려 주세요.</p>
    <input type="text" id="name" maxlength="20" placeholder="이름" autocomplete="name" value="${esc(name)}">
    <button class="primary big" id="go">입장하기</button>
    <div id="err"></div>`;
  const go = async () => {
    const v = $("#name").value.trim();
    if (!v) return ($("#err").innerHTML = `<div class="result no">이름을 써 주세요</div>`);
    $("#go").disabled = true;
    try {
      await api("/api/checkin", { device, name: v });
      name = v;
      localStorage.setItem("lastName", v);
      letter ? stepDone() : localStorage.getItem("skipLetter") ? stepSkipped() : stepWrite();
    } catch (e) {
      $("#err").innerHTML = `<div class="result no">${esc(e.message)}</div>`;
      $("#go").disabled = false;
    }
  };
  $("#go").onclick = go;
  $("#name").addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && go());
}

function stepWrite() {
  const l = letter || { to: "한지회에게", body: "", anonymous: false };
  body.innerHTML = `<p class="lead"><b>${esc(name)}</b>님, 반가워요!<br>한지회에 편지 한 통 남겨 주세요 ✉️</p>
    <div class="paper">
      <label>받는 사람</label>
      <input type="text" id="to" maxlength="30" value="${esc(l.to)}" placeholder="한지회에게">
      <label>내용</label>
      <textarea id="text" maxlength="2000" rows="8" placeholder="한 해 고마웠던 일, 하고 싶었던 말…">${esc(l.body)}</textarea>
      <label class="check"><input type="checkbox" id="anon" ${l.anonymous ? "checked" : ""}> 익명으로 보내기</label>
      <p class="muted" id="anon-note">이름과 함께 보낸 편지는 오늘 <b>경품 추첨</b>에 들어가요 🎁</p>
    </div>
    <button class="primary big" id="send">${letter ? "고쳐서 보내기" : "편지 보내기"}</button>
    <div id="err"></div>
    ${letter ? "" : `<button class="skip-letter" id="skip">편지 없이 입장하기</button>`}
    <button class="ghost" id="rename">이름 바꾸기</button>`;
  const note = () => ($("#anon-note").innerHTML = $("#anon").checked
    ? "익명 편지는 <b>추첨에서 제외</b>돼요. 화면에는 '익명'으로 보여요."
    : "이름과 함께 보낸 편지는 오늘 <b>경품 추첨</b>에 들어가요 🎁");
  $("#anon").onchange = note;
  note();
  $("#rename").onclick = stepName;
  if ($("#skip")) $("#skip").onclick = () => { localStorage.setItem("skipLetter", "1"); stepSkipped(); };
  $("#send").onclick = async () => {
    const text = $("#text").value.trim();
    if (text.length < 2) return ($("#err").innerHTML = `<div class="result no">편지 내용을 써 주세요</div>`);
    $("#send").disabled = true;
    try {
      const data = { device, author: name, anonymous: $("#anon").checked, to: $("#to").value.trim() || "한지회에게", body: text };
      await api("/api/letter", data);
      letter = data;
      stepDone();
    } catch (e) {
      $("#err").innerHTML = `<div class="result no">${esc(e.message)}</div>`;
      $("#send").disabled = false;
    }
  };
}

function stepSkipped() {
  body.innerHTML = `<div class="sent">
      <div class="env"></div>
      <b>${esc(name)}님, 입장 완료!</b>
      <span class="muted">편지는 나중에 이 페이지에서 언제든 쓸 수 있어요.<br>이름과 함께 쓴 편지만 경품 추첨에 들어가요 🎁</span>
    </div>
    <a class="btn primary big" href="/play">게임 참가하러 가기 →</a>
    <button id="write">지금 편지 쓰기</button>`;
  $("#write").onclick = () => { localStorage.removeItem("skipLetter"); stepWrite(); };
}

function stepDone() {
  body.innerHTML = `<div class="sent">
      <div class="env">💌</div>
      <b>편지가 도착했어요!</b>
      <span class="muted">${letter.anonymous ? "익명 편지라 추첨에는 들어가지 않아요." : "추첨 결과를 기대해 주세요 🎁"}</span>
    </div>
    <div class="paper preview"><div class="to">To. ${esc(letter.to)}</div><p>${esc(letter.body)}</p>
      <div class="from">From. ${letter.anonymous ? "익명" : esc(name)}</div></div>
    <button id="edit">편지 고치기</button>
    <a class="btn primary big" href="/play">게임 참가하러 가기 →</a>`;
  $("#edit").onclick = stepWrite;
}

(async function init() {
  try {
    const st = await (await fetch("/api/state", { cache: "no-store" })).json();
    if (st.title) { $("#h-title").textContent = st.title; document.title = st.title; }
  } catch (e) { /* 제목은 기본값 */ }
  try {
    const j = await (await fetch("/api/letter/mine?device=" + encodeURIComponent(device), { cache: "no-store" })).json();
    if (j.letter) {
      letter = { to: j.letter.to_name, body: j.letter.body, anonymous: j.letter.anonymous };
      if (j.letter.author) name = j.letter.author;
    }
  } catch (e) { /* 새로 쓰기 */ }
  if (!name) stepName();
  else if (letter) stepDone();
  else stepName();
})();
