"use strict";
// 편지함: 벽 보기(메이슨리 자동 스크롤) · 관리(숨김) · 슬라이드쇼
let LT = null;           // {letters, draws, checkins, ai:[ok, msg]}
let ltMode = "wall";
let ltLoading = false;
let ltAt = 0;

async function loadLetters(force) {
  if (ltLoading || (!force && Date.now() - ltAt < 3000)) return;
  ltLoading = true;
  try {
    const r = await fetch("/api/letters", { cache: "no-store" });
    if (r.status === 401) { location.href = "/login"; return; }
    LT = await r.json();
    ltAt = Date.now();
    render();
  } catch (e) { /* 재시도 */ } finally { ltLoading = false; }
}
const visibleLetters = () => (LT ? LT.letters.filter((l) => !l.hidden) : []);
// 받는 사람 이름으로 카드 색을 정함
function letterHue(to) {
  let h = 0;
  for (const ch of to) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
const fromLabel = (l) => (l.anonymous ? "익명" : l.author || "");

function letterCard(l, manage) {
  return `<article class="letter ${l.hidden ? "hidden-l" : ""}" style="--lh:${letterHue(l.to)}">
    <div class="to">To. ${esc(l.to)}</div>
    <p>${esc(l.body)}</p>
    <div class="from">From. ${esc(fromLabel(l))}</div>
    ${manage ? `<div class="lt-act"><span class="muted num">#${l.id}</span><button data-hide="${l.id}" data-h="${l.hidden ? 0 : 1}">${l.hidden ? "다시 보이기" : "숨기기"}</button></div>` : ""}
  </article>`;
}

function renderLetters() {
  loadLetters();
  if (!LT) return;
  const vis = visibleLetters();
  $("#lt-stats").textContent = `입장 ${S.stats.checkins}명 · 편지 ${vis.length}통${LT.letters.length > vis.length ? ` (숨김 ${LT.letters.length - vis.length})` : ""}`;
  $$("#lt-mode [data-lt]").forEach((b) => b.classList.toggle("on", b.dataset.lt === ltMode));
  if (!changed("letters", [ltMode, LT.letters])) return;
  const body = $("#lt-body");
  if (!LT.letters.length) {
    body.innerHTML = `<div class="empty idle-join"><div class="qr" data-cell="7" data-target="hello"></div><div>
      <p style="font-size:20px;font-weight:800;color:var(--ink);margin-top:0">아직 편지가 없어요</p>
      <p>입장할 때 QR을 찍으면 편지를 쓸 수 있어요.<br><b class="hello-url"></b></p></div></div>`;
    if (INFO) $(".hello-url", body).textContent = shortUrl(INFO.hello);
    paintQr();
    return;
  }
  if (ltMode === "list") {
    body.innerHTML = `<div class="letters manage">${[...LT.letters].reverse().map((l) => letterCard(l, true)).join("")}</div>`;
    return;
  }
  // 벽: 편지가 화면보다 많으면 두 번 이어 붙여 끝없이 위로 흐르게
  const cards = vis.map((l) => letterCard(l)).join("");
  body.innerHTML = `<div class="wall"><div class="letters" id="wall-in">${cards}</div></div>`;
  requestAnimationFrame(() => {
    const wall = $(".wall", body), inner = $("#wall-in");
    if (!wall || !inner) return;
    if (inner.scrollHeight > wall.clientHeight + 40) {
      inner.innerHTML = cards + cards;
      inner.classList.add("flow");
      inner.style.setProperty("--dur", Math.max(30, vis.length * 6) + "s");
    }
  });
}
$("#lt-mode").addEventListener("click", (e) => {
  const b = e.target.closest("[data-lt]");
  if (b) { ltMode = b.dataset.lt; render(); }
});
$("#lt-body").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-hide]");
  if (!b) return;
  await post("/api/letter/hide", { id: +b.dataset.hide, hidden: b.dataset.h === "1" });
  loadLetters(true);
});

// ---- 슬라이드쇼
const SS = { i: 0, list: [], timer: null, paused: false };
function openSlideshow() {
  SS.list = visibleLetters();
  if (!SS.list.length) return toast("보여줄 편지가 없어요");
  SS.i = 0;
  SS.paused = false;
  $("#slideshow").classList.remove("hidden");
  showSlide();
}
function showSlide() {
  const l = SS.list[SS.i];
  const card = $("#ss-card");
  card.style.setProperty("--lh", letterHue(l.to));
  card.classList.toggle("long", l.body.length > 160);
  card.innerHTML = `<div class="to">To. ${esc(l.to)}</div><p>${esc(l.body)}</p><div class="from">From. ${esc(fromLabel(l))}</div>`;
  card.classList.remove("in"); void card.offsetWidth; card.classList.add("in");
  $("#ss-pos").textContent = `${SS.i + 1} / ${SS.list.length}${SS.paused ? " · 멈춤" : ""}`;
  clearTimeout(SS.timer);
  if (!SS.paused) SS.timer = setTimeout(() => stepSlide(1), Math.min(14000, 5000 + l.body.length * 40));
}
function stepSlide(d) {
  SS.i = (SS.i + d + SS.list.length) % SS.list.length;
  showSlide();
}
function closeSlideshow() {
  clearTimeout(SS.timer);
  $("#slideshow").classList.add("hidden");
}
$("#lt-show").addEventListener("click", openSlideshow);
$("#slideshow").addEventListener("click", (e) => {
  const x = e.clientX / innerWidth;
  if (x < 0.25) stepSlide(-1); else if (x > 0.75) stepSlide(1); else closeSlideshow();
});
document.addEventListener("keydown", (e) => {
  if ($("#slideshow").classList.contains("hidden")) return;
  if (e.key === "ArrowRight") stepSlide(1);
  if (e.key === "ArrowLeft") stepSlide(-1);
  if (e.key === "Escape") closeSlideshow();
  if (e.key === " ") { e.preventDefault(); SS.paused = !SS.paused; showSlide(); }
});
