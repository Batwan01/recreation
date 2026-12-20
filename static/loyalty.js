"use strict";
// 의리 테스트: 명단 쓰기 2종 · 초성 퀴즈 · 이구동성 · 사진 속 누구게 · OX 서바이벌 (진행자 화면)
const LOYALTY = {
  list_members: { icon: "list", name: "한지회 아는 만큼 쓰기", desc: "제한 시간 동안 아는 회원 이름을 최대한 많이. 팀원이 맞힌 이름을 합쳐서 셉니다." },
  list_attendees: { icon: "people", name: "오늘 참석자 이름 쓰기", desc: "오늘 온 사람 이름을 최대한 많이. 입장 체크인 + 미리 넣은 명단이 정답." },
  chosung: { icon: "cho", name: "초성 퀴즈", desc: "회원 이름 초성을 보고 누구인지 먼저 맞히기. 팀별 첫 정답 순위." },
  photo: { icon: "camera", name: "사진 속 누구게", desc: "화면의 사진 속 인물을 먼저 맞히기. 사진은 설정에서 올려요." },
  echo: { icon: "chat", name: "이구동성", desc: "같은 질문에 팀원 모두 같은 답을! 가장 많이 겹친 답의 인원수가 점수." },
  ox: { icon: "ox", name: "OX 서바이벌", desc: "틀리면 탈락, 마지막까지 살아남은 인원이 많은 팀이 이겨요." },
};
let loyShowAnswer = false;

function loyStart(type, extra = {}) {
  loyShowAnswer = false;
  return post("/api/game/start", { type, ...extra });
}

function renderLoyalty() {
  const g = S.game;
  const body = $("#loyalty-body");
  const mine = g && LOYALTY[g.type];
  $("#loy-title").textContent = mine ? LOYALTY[g.type].name : "의리 테스트";
  $("#loy-sub").textContent = mine ? LOYALTY[g.type].desc : "한지회를 얼마나 아는지 팀별로 겨뤄요";
  if (!mine) {
    if (!changed("loyalty", ["menu", g && g.type, g && g.status, S.rosters, S.questions, S.photos.length, S.attendee_count])) return;
    const busy = g && g.status !== "applied";
    const ready = {
      list_members: S.rosters.members.length ? `정답 명단 ${S.rosters.members.length}명` : "설정에서 회원 명단을 넣어 주세요",
      list_attendees: S.attendee_count ? `정답 명단 ${S.attendee_count}명 (체크인 포함)` : "체크인이나 참석자 명단이 필요해요",
      chosung: S.rosters.members.length ? `회원 ${S.rosters.members.length}명 중 출제` : "설정에서 회원 명단을 넣어 주세요",
      photo: S.photos.length ? `사진 ${S.photos.filter((p) => !p.used).length}/${S.photos.length}장 남음` : "설정에서 사진을 올려 주세요",
      echo: S.questions.echo.length ? `저장된 질문 ${S.questions.echo.length}개 · 직접 입력도 가능` : "질문을 직접 입력해서 시작",
      ox: S.questions.ox.length ? `문제 ${S.questions.ox.length}개` : "설정에서 OX 문제를 넣어 주세요",
    };
    body.innerHTML = `${busy ? `<div class="empty" style="margin-bottom:16px">다른 게임(${esc(g.label)})이 진행 중입니다. <button id="loy-close-other">그 게임 닫기</button></div>` : ""}
      <div class="loy-grid">${Object.entries(LOYALTY).map(([k, v]) => `<div class="loy-card">
        <div class="ic"><i class="ico" style="--ico:var(--i-${v.icon})"></i></div><b>${v.name}</b><p>${v.desc}</p>
        <span class="muted">${ready[k]}</span>
        ${k === "echo" ? `<input type="text" id="echo-q" maxlength="100" placeholder="질문 직접 입력 (비우면 저장된 질문에서)">` : ""}
        <button class="primary" data-loy="${k}" ${busy ? "disabled" : ""}>시작</button></div>`).join("")}</div>`;
    const other = $("#loy-close-other", body);
    if (other) other.onclick = () => confirm("진행 중인 게임을 닫을까요? 반영하지 않은 점수는 사라집니다.") && post("/api/game/close");
    $$("[data-loy]", body).forEach((b) => (b.onclick = () => {
      const t = b.dataset.loy;
      loyStart(t, t === "echo" ? { question: $("#echo-q").value } : {});
    }));
    return;
  }
  const t = g.type;
  if (t === "list_members" || t === "list_attendees") return renderListGame(g, body);
  if (t === "chosung" || t === "photo") return renderFirstGame(g, body);
  if (t === "echo") return renderEcho(g, body);
  if (t === "ox") return renderOx(g, body);
}

// 비공개 안내 (진행 중엔 순위·진행 상황을 프로젝터에 띄우지 않는다)
const lockBox = (msg = "비공개") => `<div class="race-hidden"><b>🔒</b><span>${msg}</span></div>`;
function loyControls(g, endLabel = "제출 마감") {
  if (g.status === "running") return `<button class="primary big" data-c="end">${endLabel}</button>`;
  if (g.status === "ended" && g.rank_hidden) return `<button class="primary big" data-c="open">🥁 결과 공개</button>`; // 명단 게임: 오타 인정 후
  if (g.status === "ended" && boardHidden(g)) return `<button class="primary big" data-c="replay">🥁 결과 공개</button>`;
  if (g.status === "ended") return `<button class="primary big" data-c="apply">점수 반영</button>${g.ranking.length ? `<button data-c="replay">등수 다시 공개</button>` : ""}<button data-c="close">반영 안 하고 닫기</button>`;
  const again = g.type === "echo" || g.type === "ox" || g.type.startsWith("list") ? "" : `<button class="primary big" data-c="next">다음 문제</button>`;
  return `<span class="accent" style="font-weight:800">점수 반영 완료</span>${again}<button data-c="close">닫기</button>`;
}
function bindControls(g, body) {
  $$("[data-c]", body).forEach((b) => (b.onclick = () => {
    const c = b.dataset.c;
    if (c === "end") post("/api/game/end");
    if (c === "open") post("/api/game/reveal");
    if (c === "replay") revealTop(g);
    if (c === "apply") {
      const summary = g.ranking.filter((r) => r.points).map((r) => `${r.rank}등 ${S.teams[r.team].name} +${r.points}`).join("\n");
      if (confirm(summary ? `아래대로 점수를 반영할까요?\n\n${summary}` : "순위에 든 팀이 없습니다. 이대로 마칠까요?")) post("/api/game/apply");
    }
    if (c === "close" && (g.status === "applied" || confirm("점수를 반영하지 않고 닫을까요?"))) post("/api/game/close");
    if (c === "next") loyStart(g.type);
    if (c === "ans") { loyShowAnswer = !loyShowAnswer; sig.loyalty = null; render(); }
    if (c === "reveal") post("/api/ox/reveal");
    if (c === "oxnext") post("/api/ox/next");
  }));
}
const rankTable = (rows, scoreLabel) => rows.length ? `<table class="rank big"><tbody>${rows.map((r) => `<tr style="--tc:${teamColor(r.team)}">
  <td class="r num">${medal(r.rank)}</td><td><b>${esc(S.teams[r.team].name)}</b> ${r.name ? `<span class="muted">${esc(r.name)}</span>` : ""}</td>
  <td class="num">${scoreLabel(r)}</td><td class="num pts">${r.points ? "+" + r.points : ""}</td></tr>`).join("")}</tbody></table>`
  : `<div class="muted">아직 순위가 없어요.</div>`;

// ---- 이름 많이 쓰기
function renderListGame(g, body) {
  const hide = boardHidden(g);
  if (!changed("loyalty", [g.id, g.status, g.ranking, g.unmatched, g.accepted, g.players, g.matched, hide])) return;
  const max = Math.max(1, ...g.ranking.map((r) => r.score));
  const bars = g.ranking.map((r) => `<div class="lbar" style="--tc:${teamColor(r.team)}">
      <span class="num">${r.rank}</span><b>${esc(S.teams[r.team].name)}</b>
      <span class="tr"><i style="width:${(r.score / max) * 100}%"></i></span><span class="num cnt">${r.score}명</span>
      ${g.status !== "running" ? `<details><summary>맞힌 이름</summary>${(g.matched[r.team] || []).map(esc).join(", ")}</details>` : ""}</div>`).join("");
  const unmatched = g.unmatched.map((u) => `<button class="um" data-acc="${esc(u.norm)}" data-txt="${esc(u.text)}" title="정답으로 인정">
      ${esc(u.text)} <span class="muted">×${u.count}</span></button>`).join("");
  body.innerHTML = `<div class="split">
    <div>
      <h2>팀별 맞힌 이름 <span class="muted">정답 명단 ${g.pool}명 · 참가 ${g.players}명</span></h2>
      ${hide ? lockBox(g.status === "running" ? "비공개 · 마감하고 결과 공개" : "오타·별명을 인정한 뒤 결과 공개") : `<div class="lbars">${bars || `<div class="muted">맞힌 이름이 없어요</div>`}</div>`}
      <div class="row" style="margin-top:16px">${loyControls(g, "지금 마감")}</div>
    </div>
    <div>
      <h2>명단에 없는 답 <span class="muted">누르면 정답으로 인정 (오타·별명)</span></h2>
      ${g.status === "running" ? `<div class="muted">마감하면 보여요</div>` : `<div class="um-list">${unmatched || `<span class="muted">없음</span>`}</div>
      ${g.accepted.length ? `<h2 style="margin-top:16px">인정한 답</h2><div class="um-list">${g.accepted.map((a) => `<button class="um on" data-unacc="${esc(a)}">${esc(a)} ✕</button>`).join("")}</div>` : ""}`}
    </div></div>`;
  bindControls(g, body);
  $$("[data-acc]", body).forEach((b) => (b.onclick = () => post("/api/game/accept", { norm: b.dataset.acc, text: b.dataset.txt })));
  $$("[data-unacc]", body).forEach((b) => (b.onclick = () => post("/api/game/accept", { norm: b.dataset.unacc, undo: true })));
}

// ---- 초성 퀴즈 · 사진 속 누구게 (팀별 첫 정답)
function renderFirstGame(g, body) {
  const hide = boardHidden(g);
  if (!changed("loyalty", [g.id, g.status, g.ranking, g.subs.length, loyShowAnswer, hide])) { loyFinishEvents(g); return; }
  const running = g.status === "running";
  const ans = loyShowAnswer || !running ? `<span class="answer">정답: ${esc(g.answer)}</span>` : "";
  const prompt = g.type === "chosung"
    ? `<div class="prompt chosung">${esc(g.prompt)}${ans}</div>`
    : `<div class="photo-stage"><img src="${esc(g.prompt)}" alt="">${ans ? `<div class="photo-ans">${ans}</div>` : ""}</div>`;
  const feed = [...g.subs].reverse().map((s) => `<div>
      <span class="${s.ok ? "o" : "x"}">${s.ok ? "정답" : "오답"}</span>
      <span><b>${esc(S.teams[s.team].name)}</b> ${esc(s.name)}</span>
      <span class="txt">${running && !loyShowAnswer ? "" : esc(s.text)}</span>
      <span class="num muted">${fmtSec(s.t - g.started_at)}</span></div>`).join("");
  body.innerHTML = `${prompt}<div class="split">
    <div><h2>순위</h2>${hide ? lockBox(running ? "비공개 · 제출 마감하면 두구두구로 공개" : "비공개") : rankTable(g.ranking, (r) => fmtSec(r.elapsed))}
      <div class="row" style="margin-top:16px">${loyControls(g)}${running ? `<button data-c="ans">${loyShowAnswer ? "정답 숨기기" : "정답 보기"}</button>` : ""}</div></div>
    <div><h2>제출 기록${hide ? "" : ` (${g.subs.length})`}</h2><div class="feed">${hide ? `<div class="muted">결과 공개 전까지 비공개</div>` : feed || `<div class="muted">제출을 기다리는 중…</div>`}</div></div>
  </div>`;
  bindControls(g, body);
  loyFinishEvents(g);
}
const loySeen = {};
function loyFinishEvents(g) {
  const prev = loySeen[g.id];
  loySeen[g.id] = g.ranking.length;
  if (prev === undefined || g.rank_hidden || wasHidden[g.id]) return; // 비공개 게임은 두구두구로 공개
  for (const r of g.ranking.slice(prev)) {
    const big = r.rank === 1;
    FX.banner(`<small>${medal(r.rank)} ${r.rank}등</small><b>${esc(S.teams[r.team].name)}</b><span>${esc(r.name)} · ${fmtSec(r.elapsed)}</span>`, big ? "win" : "", big ? 2600 : 1600);
    FX.play(big ? "win" : "place");
    if (big) FX.confetti();
  }
}

// ---- 이구동성
function renderEcho(g, body) {
  const hide = boardHidden(g);
  if (!changed("loyalty", [g.id, g.status, g.players, g.groups, g.ranking, hide])) return;
  const running = g.status === "running";
  let result = "";
  if (!running && hide) result = lockBox("두구두구…");
  else if (!running && g.groups) {
    const order = g.ranking.map((r) => r.team);
    result = `<div class="echo-grid">${order.map((team) => {
      const r = g.ranking.find((x) => x.team === team);
      return `<div class="echo-team" style="--tc:${teamColor(team)}">
        <div class="eh"><b>${esc(S.teams[team].name)}</b><span class="num">${medal(r.rank)} ${r.score}명 일치</span></div>
        ${g.groups[team].map((gr, i) => `<div class="eg ${i === 0 ? "top" : ""}"><b>${esc(gr.answer)}</b><span class="num">${gr.names.length}</span>
          <span class="muted">${gr.names.map(esc).join(", ")}</span></div>`).join("")}</div>`;
    }).join("")}</div>`;
  }
  body.innerHTML = `<div class="prompt echo-q">${esc(g.prompt)}</div>
    ${running ? `<div class="empty"><b class="num" style="font-size:56px;color:var(--gold)">${g.players}</b><br>명이 답을 냈어요. 다 내면 마감하세요.</div>` : result}
    <div class="row" style="margin-top:16px">${loyControls(g, "마감하고 공개")}${g.status === "applied" ? `<button class="primary big" data-c="again">다른 질문</button>` : ""}</div>`;
  bindControls(g, body);
  const again = $("[data-c=again]", body);
  if (again) again.onclick = () => { post("/api/game/close").then(() => render()); };
  if (!running && !hide && !wasHidden[g.id] && changed("echo-fx", g.id)) { FX.crash(); FX.confetti(120); }
}

// ---- OX 서바이벌
let oxAuto = null;
function renderOx(g, body) {
  const hide = boardHidden(g);
  const key = [g.id, g.status, g.qi, g.phase, g.alive.length, g.answered, g.counts, g.ranking, hide];
  if (!changed("loyalty", key)) return;
  const reveal = g.phase === "reveal" || g.status !== "running";
  const teams = S.teams.map((t, i) => ({ i, t, n: g.alive_by_team[i] || 0 })).filter((x) => x.n || reveal).sort((a, b) => b.n - a.n);
  const last = g.qi + 1 >= g.qtotal;
  body.innerHTML = `<div class="ox-head"><span class="num">Q${g.qi + 1} / ${g.qtotal}</span><b>생존 <span class="num">${g.alive.length}</span>명</b>
      ${g.qi > 0 || reveal ? `<span class="muted">탈락 ${g.out_count}명</span>` : `<span class="muted">첫 문제에 답한 사람이 참가자가 돼요</span>`}</div>
    <div class="prompt ox-q">${esc(g.prompt)}</div>
    <div class="ox-ans">
      <div class="ox o ${reveal ? (g.correct === "O" ? "right" : "wrong") : ""}"><span>O</span><b class="num">${g.counts.O}</b></div>
      <div class="ox x ${reveal ? (g.correct === "X" ? "right" : "wrong") : ""}"><span>X</span><b class="num">${g.counts.X}</b></div>
    </div>
    ${reveal && g.phase === "reveal" ? `<div class="ox-out">${g.all_wrong ? "모두 틀려서 이번 문제는 전원 생존!" : g.last_out.length ? `탈락: ${g.last_out.map(esc).join(", ")}` : "탈락자 없음!"}</div>` : ""}
    ${hide ? `<div class="muted" style="text-align:center;margin-top:12px">팀별 생존 인원은 끝나면 두구두구로 공개</div>`
      : `<div class="ox-teams">${teams.map((x) => `<span style="--tc:${teamColor(x.i)}"><b>${esc(x.t.name)}</b> <span class="num">${x.n}</span></span>`).join("")}</div>`}
    <div class="row" style="margin-top:16px">
      ${g.status === "running" ? (g.phase === "question"
        ? `<button class="primary big" data-c="reveal">정답 공개</button>`
        : `<button class="primary big" data-c="oxnext">${last || g.alive.length <= 1 ? "결과 보기" : "다음 문제 →"}</button>`) : ""}
      ${loyControls(g, "여기서 끝내기")}</div>`;
  bindControls(g, body);
  if (g.phase === "reveal" && changed("ox-fx", [g.id, g.qi])) {
    if (g.last_out.length) { FX.sad(); FX.banner(`<small>OX 정답 ${g.correct}</small><b>${g.last_out.length}명 탈락</b><span>생존 ${g.alive.length}명</span>`, "", 2200); }
    else { FX.play("win"); FX.banner(`<small>OX 정답 ${g.correct}</small><b>전원 생존!</b>`, "", 1800); }
  }
}

// 타이머: 명단 게임 남은 시간 / OX 문제 남은 시간
function tickLoyalty() {
  const el = $("#loy-timer");
  const g = S && S.game;
  if (!g || !LOYALTY[g.type]) { el.textContent = ""; return; }
  let left = null;
  if (g.status !== "running") { el.textContent = "마감"; el.classList.remove("low"); return; }
  if (g.ends_at) left = (g.ends_at - serverNow()) / 1000;
  else if (g.type === "ox" && g.phase === "question") left = (g.deadline - serverNow()) / 1000;
  if (left === null) { el.textContent = fmtClock((serverNow() - g.started_at) / 1000 - 0.999); el.classList.remove("low"); return; }
  el.textContent = fmtClock(Math.min(left, g.seconds));
  el.classList.toggle("low", left <= 10);
  // OX: 시간이 끝나면 자동으로 정답 공개 (진행자 화면이 열려 있을 때)
  if (g.type === "ox" && left < -0.4 && oxAuto !== g.id + ":" + g.qi) {
    oxAuto = g.id + ":" + g.qi;
    post("/api/ox/reveal", {}, true).catch(() => {});
  }
}
setInterval(() => S && S.setup && tickLoyalty(), 200);
