"use strict";
// 편지 추첨: 랜덤 · AI 심사 · 직접 선발 → 두구두구 발표
let loMethod = "random";
const loPicked = new Set();
let loBusy = false;
const normName = (s) => String(s).replace(/[^0-9A-Za-z가-힣]/g, "").toLowerCase();

function eligible() {
  if (!LT) return [];
  const won = new Set();
  if ($("#lo-exclude").checked) LT.draws.forEach((d) => d.winners.forEach((w) => won.add(normName(w.author))));
  const by = new Map();
  for (const l of LT.letters) {
    if (l.hidden || l.anonymous || !l.author) continue;
    const k = normName(l.author);
    if (k && !won.has(k)) by.set(k, l);
  }
  return [...by.values()];
}

function renderLottery() {
  loadLetters();
  if (!LT) return;
  const pool = eligible();
  const anon = LT.letters.filter((l) => l.anonymous && !l.hidden).length;
  $("#lo-stats").textContent = `추첨 대상 ${pool.length}명 · 익명 ${anon}통 제외`;
  $$(".lo-methods [data-method]").forEach((b) => b.classList.toggle("on", b.dataset.method === loMethod));
  $("#lo-ai").classList.toggle("hidden", loMethod !== "ai");
  $("#lo-manual").classList.toggle("hidden", loMethod !== "manual");
  const [aiOk, aiMsg] = LT.ai;
  $("#lo-ai-note").textContent = aiOk
    ? "편지 본문과 받는 사람만 Anthropic API로 보내요. 작성자 이름은 보내지 않아요."
    : aiMsg + " 인증은 서버에서 `ant auth login` 또는 ANTHROPIC_API_KEY.";
  $("#lo-go").textContent = loBusy ? (loMethod === "ai" ? "AI가 편지를 읽는 중…" : "추첨 중…")
    : loMethod === "manual" ? `고른 ${loPicked.size}명 발표하기` : "추첨하기";
  $("#lo-go").disabled = loBusy || (loMethod === "ai" && !aiOk) || (loMethod === "manual" && !loPicked.size);

  if (loMethod === "manual" && changed("lo-cards", [pool.map((l) => l.id), [...loPicked]])) {
    for (const id of [...loPicked]) if (!pool.some((l) => l.id === id)) loPicked.delete(id);
    $("#lo-picked").textContent = `${loPicked.size} / ${+$("#lo-n").value}명`;
    $("#lo-cards").innerHTML = pool.map((l) => `<button class="lo-card ${loPicked.has(l.id) ? "on" : ""}" data-pick="${l.id}" style="--lh:${letterHue(l.to)}">
        <span class="to">To. ${esc(l.to)}</span><p>${esc(l.body)}</p><b>From. ${esc(l.author)}</b></button>`).join("")
      || `<span class="muted">추첨 대상 편지가 없어요.</span>`;
  }
  if (changed("lo-history", LT.draws)) {
    const ic = (n) => `<i class="ico" style="--ico:var(--i-${n})"></i>`;
    const label = { random: ic("dice") + " 랜덤", ai: ic("spark") + " AI 심사", manual: ic("check") + " 직접 선발" };
    $("#lo-history").innerHTML = [...LT.draws].reverse().map((d) => `<div class="lo-draw">
        <div class="dh"><b>${label[d.method] || d.method}</b><span class="muted">${new Date(d.created_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}${d.criteria ? " · " + esc(d.criteria) : ""}</span>
          <button data-announce="${d.id}" class="primary">발표</button><button data-del-draw="${d.id}">삭제</button></div>
        <div class="dw">${d.winners.map((w) => `<span><b>${esc(w.author)}</b>${w.reason ? ` <i>${esc(w.reason)}</i>` : ""}</span>`).join("")}</div>
      </div>`).join("") || `<span class="muted">아직 추첨하지 않았어요.</span>`;
  }
}

$(".lo-methods").addEventListener("click", (e) => {
  const b = e.target.closest("[data-method]");
  if (b) { loMethod = b.dataset.method; sig["lo-cards"] = null; render(); }
});
$("#lo-exclude").addEventListener("change", () => { sig["lo-cards"] = null; render(); });
$$("[data-lo-n]").forEach((b) => b.addEventListener("click", () => {
  const inp = $("#lo-n");
  inp.value = Math.max(1, Math.min(50, (+inp.value || 1) + +b.dataset.loN));
  sig["lo-cards"] = null; render();
}));
$("#lo-cards").addEventListener("click", (e) => {
  const c = e.target.closest("[data-pick]");
  if (!c) return;
  const id = +c.dataset.pick;
  if (loPicked.has(id)) loPicked.delete(id);
  else if (loPicked.size >= +$("#lo-n").value) return toast(`${$("#lo-n").value}명까지 고를 수 있어요 (당첨 인원을 늘리세요)`);
  else loPicked.add(id);
  render();
});
$("#lo-go").addEventListener("click", async () => {
  const n = +$("#lo-n").value || 1;
  const body = { method: loMethod, n, exclude_won: $("#lo-exclude").checked };
  if (loMethod === "ai") body.criteria = $("#lo-criteria").value;
  if (loMethod === "manual") body.ids = [...loPicked];
  loBusy = true; render();
  try {
    const j = await post("/api/draw", body);
    loPicked.clear();
    await loadLetters(true);
    announce(j.draw);
  } catch (e) { /* post가 토스트로 알림 */ } finally { loBusy = false; render(); }
});
$("#lo-history").addEventListener("click", async (e) => {
  const a = e.target.closest("[data-announce]");
  if (a) return announce(LT.draws.find((d) => d.id === +a.dataset.announce));
  const d = e.target.closest("[data-del-draw]");
  if (d && confirm("이 추첨 기록을 지울까요? 당첨자가 다시 추첨 대상이 됩니다.")) {
    await post("/api/draw/delete", { id: +d.dataset.delDraw });
    loadLetters(true);
  }
});

// 당첨자 한 명씩 두구두구 발표
function announce(draw, k = 0) {
  if (!draw || !draw.winners.length) return;
  const w = draw.winners[k];
  const n = draw.winners.length;
  const names = (LT ? LT.letters : []).filter((l) => !l.anonymous && l.author).map((l, i) => ({ name: l.author, color: teamColor(i) }));
  const dur = openReveal(n > 1 ? `당첨자 ${k + 1} / ${n}` : "당첨자는 과연...?");
  rollNames(dur, () => {
    rv.done = true;
    $("#reveal").className = "reveal landed first letter-win";
    const nameEl = $("#rv-name");
    nameEl.innerHTML = `<span style="--tc:var(--gold)">${esc(w.author)}</span>`;
    nameEl.style.removeProperty("--tc");
    const body = w.body.length > 120 ? w.body.slice(0, 120) + "…" : w.body;
    $("#rv-sub").innerHTML = `${w.reason ? `<div class="rv-reason"><i class="ico" style="--ico:var(--i-spark)"></i>${esc(w.reason)}</div>` : ""}
      <div class="rv-letter"><span>To. ${esc(w.to)}</span>${esc(body)}</div>`;
    FX.crash();
    FX.confetti(220);
    rv.actions = { next: () => announce(draw, k + 1) };
    $("#rv-actions").innerHTML = (k + 1 < n ? `<button class="primary big" data-act="next">다음 당첨자 →</button>` : "")
      + `<button class="big" data-close>닫기</button>`;
  }, names.length ? names : [{ name: w.author, color: "var(--gold)" }]);
}
