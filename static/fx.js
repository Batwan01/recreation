"use strict";
// 효과음 · 배너 · 꽃가루 (진행자/참가자 공용)
const FX = (() => {
  let ctx = null;
  let muted = localStorage.getItem("fx-muted") === "1";
  function ac() {
    if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  }
  // 브라우저는 사용자 동작이 있어야 소리를 허락한다
  ["pointerdown", "keydown"].forEach((ev) => document.addEventListener(ev, () => ac(), { passive: true }));

  function tone(freq, start, dur, type = "square", vol = 0.12) {
    const c = ac();
    if (!c || muted) return;
    const t0 = c.currentTime + start;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }
  const sounds = {
    tick: () => tone(660, 0, 0.12, "square", 0.1),
    go: () => { tone(880, 0, 0.12); tone(1320, 0.1, 0.35); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.09, i === 3 ? 0.5 : 0.14, "square", 0.11)),
    place: () => { tone(587, 0, 0.12); tone(880, 0.1, 0.25); },
    overtake: () => { tone(440, 0, 0.08, "sawtooth", 0.07); tone(660, 0.07, 0.08, "sawtooth", 0.07); tone(990, 0.14, 0.16, "sawtooth", 0.07); },
    score: () => tone(990, 0, 0.08, "triangle", 0.12),
    flip: () => [392, 523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.06, 0.12, "square", 0.1)),
  };

  function play(name) { if (sounds[name]) sounds[name](); }

  // 두구두구: 잡음을 짧게 끊어 치는 스네어 롤 + 가끔 낮은 북. 반환값을 부르면 멈춤.
  let noise = null;
  function noiseBuf(c) {
    if (noise) return noise;
    noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noise;
  }
  function hit(c, out, t, vol, freq, decay, type = "bandpass") {
    const src = c.createBufferSource();
    src.buffer = noiseBuf(c);
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + decay + 0.02);
  }
  function tom(c, out, t, vol) {
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(55, t + 0.25);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + 0.32);
  }
  function drumroll(dur) {
    const c = ac();
    if (!c || muted) return () => {};
    const out = c.createGain();
    out.connect(c.destination);
    const t0 = c.currentTime + 0.02;
    for (let t = 0; t < dur; ) {
      const p = t / dur;
      hit(c, out, t0 + t, 0.12 + 0.5 * p * p, 1900, 0.07);
      t += 0.075 - 0.035 * p; // 점점 빨라짐
    }
    for (let t = 0; t < dur; t += 0.5) tom(c, out, t0 + t, 0.25 + 0.3 * (t / dur));
    return () => { out.gain.cancelScheduledValues(c.currentTime); out.gain.setValueAtTime(0, c.currentTime); };
  }
  function crash() {
    const c = ac();
    if (!c || muted) return;
    const t = c.currentTime;
    hit(c, c.destination, t, 0.55, 5000, 1.8, "highpass");
    tom(c, c.destination, t, 0.7);
    [523, 659, 784, 1047].forEach((f) => tone(f, 0.05, 0.9, "triangle", 0.09));
  }
  function sad() { // 꼴등용 빠밤빠밤~
    [392, 370, 349, 311].forEach((f, i) => tone(f, i * 0.42, i === 3 ? 1.1 : 0.4, "sawtooth", 0.08));
  }
  function setMuted(m) { muted = m; localStorage.setItem("fx-muted", m ? "1" : "0"); }

  // 큰 배너: 잠깐 띄웠다 사라짐
  function banner(html, cls = "", ms = 2600) {
    const el = document.createElement("div");
    el.className = "fx-banner " + cls;
    el.innerHTML = `<div class="fx-banner-in">${html}</div>`;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add("out"), ms);
    setTimeout(() => el.remove(), ms + 450);
  }

  function confetti(n = 160) {
    const cv = document.createElement("canvas");
    cv.className = "fx-confetti";
    const W = (cv.width = innerWidth), H = (cv.height = innerHeight);
    document.body.appendChild(cv);
    const g = cv.getContext("2d");
    const colors = ["#f5c64f", "#ffe9a8", "#e63946", "#ff6b74", "#2fbf71", "#1f7a4d", "#ffffff", "#ffffff"];
    const ps = Array.from({ length: n }, () => ({
      x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H * 0.45,
      vx: (Math.random() - 0.5) * 22, vy: -Math.random() * 20 - 6,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      w: 8 + Math.random() * 8, h: 5 + Math.random() * 6, c: colors[(Math.random() * colors.length) | 0],
    }));
    let frame = 0;
    (function step() {
      g.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.vy += 0.55; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
      }
      if (++frame < 170) requestAnimationFrame(step); else cv.remove();
    })();
  }

  // 배경: 천천히 내려오는 금가루·눈
  function sky(cv) {
    const g = cv.getContext("2d");
    let W, H, ps = [];
    function size() {
      W = cv.width = innerWidth; H = cv.height = innerHeight;
      ps = Array.from({ length: Math.round((W * H) / 14000) }, () => spawn(Math.random() * H));
    }
    function spawn(y) { // 눈송이: 작은 눈은 점, 가끔 큰 결정 모양
      const big = Math.random() < 0.08;
      return { x: Math.random() * W, y, r: big ? Math.random() * 5 + 6 : Math.random() * 2.2 + 0.6,
        vy: big ? Math.random() * 0.4 + 0.35 : Math.random() * 0.6 + 0.25, ph: Math.random() * 6.28,
        gold: !big && Math.random() < 0.15, big, rot: Math.random() * 6.28 };
    }
    function flake(p, a) {
      g.save(); g.translate(p.x, p.y); g.rotate(p.rot + p.y / 300);
      g.strokeStyle = `rgba(240,248,255,${a})`; g.lineWidth = 1.4; g.beginPath();
      for (let k = 0; k < 6; k++) {
        g.rotate(Math.PI / 3); g.moveTo(0, 0); g.lineTo(0, p.r);
        g.moveTo(0, p.r * 0.55); g.lineTo(p.r * 0.25, p.r * 0.75); g.moveTo(0, p.r * 0.55); g.lineTo(-p.r * 0.25, p.r * 0.75);
      }
      g.stroke(); g.restore();
    }
    size();
    addEventListener("resize", size);
    (function step(t) {
      g.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.y += p.vy; p.x += Math.sin(t / 2400 + p.ph) * 0.35;
        if (p.y > H + 12) Object.assign(p, spawn(-12));
        const a = 0.45 + 0.4 * Math.abs(Math.sin(t / 1100 + p.ph));
        if (p.big) { flake(p, a * 0.75); continue; }
        g.fillStyle = p.gold ? `rgba(245,198,79,${a})` : `rgba(245,250,255,${a * 0.85})`;
        g.beginPath(); g.arc(p.x, p.y, p.r, 0, 6.28); g.fill();
      }
      requestAnimationFrame(step);
    })(0);
  }

  return { play, banner, confetti, sky, drumroll, crash, sad, isMuted: () => muted, setMuted };
})();
const MEDAL = ["🥇", "🥈", "🥉"];
// 팀 고유색: 황금각으로 색상환을 돌려 30팀도 서로 구분되게
const teamColor = (i) => `hsl(${Math.round((i * 137.508 + 42) % 360)} 78% 64%)`;
const medal = (r) => MEDAL[r - 1] || r + "등";
