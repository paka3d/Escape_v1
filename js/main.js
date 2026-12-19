/* ============================================================
   ESCAPE FROM NEW YORK — boot
   ============================================================ */
import { Scene3D } from "./scene3d.js";
import { Game } from "./game.js";
import { Music } from "./music.js";
import { U } from "./ui.js";
import { loadBoard, loadLocations } from "./board.js";
import { maybeRun } from "./autoplay.js";

// dev-only: keep virtual time moving slowly in real time so headless ?sim
// runs get real seconds to boot the board and play games
if (new URLSearchParams(location.search).has("sim")) setInterval(() => {}, 100);

// title-screen stars
const sky = U.$("#title-sky");
for (let i = 0; i < 90; i++) {
  const s = document.createElement("i");
  s.style.left = Math.random() * 100 + "%";
  s.style.top = Math.random() * 70 + "%";
  s.style.animationDelay = (Math.random() * 3) + "s";
  s.style.opacity = 0.2 + Math.random() * 0.7;
  sky.appendChild(s);
}

// title-screen slideshow — each image lingers, crossfades in/out slowly,
// drifts gently to the left to reveal more of the photo, and the whole set
// loops back to the first slide after every slide in assets/Slides has been seen
const SLIDE_MS = 10000; // how long each image stays on screen (fade length lives in the CSS)
const SLIDES = [
  "40 - Untitled.png",
  "41 - Untitled.png",
  "42 - Untitled.png",
  "43 - Untitled.png",
  "44 - Untitled.png",
  "45 - Untitled.png",
  "46 - Untitled.png",
  "47 - Untitled.png",
  "48 - Untitled.png",
  "49 - Untitled.png",
  "50 - Untitled.png",
  "51 - Untitled.png",
  "52 - Untitled.png",
];
{
  const wrap = U.$("#title-slides");
  const screen = U.$("#title-screen");
  const slides = SLIDES.map((f) => {
    const el = document.createElement("div");
    el.className = "slide"; // decorative photo panel
    el.style.backgroundImage = `url("assets/Slides/${f}")`;
    wrap.appendChild(el);
    return el;
  });
  let idx = 0;
  const PAN_MS = SLIDE_MS * 2; // drift a little slower than the slide's time on screen
  // slow leftward drift: eases the slide from the start of the photo toward the
  // end. Driven by requestAnimationFrame (not a CSS animation) so it runs even
  // where CSS motion is suppressed. It outlives each slide, so a fading-out
  // slide keeps drifting gently while it disappears.
  const startPan = (el) => {
    if (el._panRaf) cancelAnimationFrame(el._panRaf);
    const t0 = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - t0) / PAN_MS);
      el.style.backgroundPosition = (100 * p).toFixed(2) + "% 50%";
      if (p < 1) el._panRaf = requestAnimationFrame(step);
      else el._panRaf = null;
    };
    el._panRaf = requestAnimationFrame(step);
  };
  const show = (el) => {
    el.style.backgroundPosition = "0% 50%"; // reset the drift while the slide is invisible
    el.classList.add("active");            // slow CSS fade in
    startPan(el);
  };
  const hide = (el) => el.classList.remove("active"); // slow CSS fade out; the drift holds
  show(slides[0]);
  setInterval(() => {
    if (screen.classList.contains("hidden")) return; // game started — hold still
    hide(slides[idx]);
    idx = (idx + 1) % slides.length;
    show(slides[idx]);
  }, SLIDE_MS);
}

let scene = null;
let game = null;

/* Load the board model (assets/Escape_NY_GameBoard_v1.glb) and the landmark
   building models (assets/Escape_NY_Locations_v1.glb), analyze them, then build
   the 3D scene and the game. Runs before any gameplay. The landmark buildings
   are optional garnish — if that file is missing the game still plays (pieces
   fall back to tile centres); the board itself is mandatory. */
(async function boot() {
  try {
    const board = await loadBoard();
    let locScene = null;
    try {
      locScene = await loadLocations();
    } catch (err) {
      console.warn("[boot] landmark buildings not loaded (assets/Escape_NY_Locations_v1.glb):", err);
    }
    scene = new Scene3D(U.$("#scene"), board.scene, locScene);
    game = new Game(scene);
    // dev-only playtest harness: ?sim=N&policy=random|smart drives solo games
    maybeRun(game);
  } catch (err) {
    console.error("Failed to load the board:", err);
    const el = document.createElement("div");
    el.style.cssText = "position:fixed;left:50%;top:56%;transform:translate(-50%,-50%);z-index:100;max-width:560px;background:rgba(20,4,4,.92);border:1px solid #ff5a4a;border-radius:8px;padding:16px 20px;font-size:13px;line-height:1.6;color:#ffd7d2;text-align:center;font-family:'Segoe UI',Arial,sans-serif;";
    el.innerHTML = `<b style="color:#ff8080">Could not load the board model</b><br>Check that <b>assets/Escape_NY_GameBoard_v1.glb</b> exists and is a valid GLB.<br><span style="color:#8b95a5">${String((err && err.message) || err).replace(/</g, "&lt;")}</span>`;
    document.body.appendChild(el);
  }
})();

// title-screen music: the intro theme loops here (first click/keypress unlocks
// it if the browser blocked autoplay) — the game loop takes over once play starts.
Music.startTitle();

/* ============================================================
   HUD panels — drag by the title bar, resize from the bottom (height)
   or right edge (width), minimize/restore with the – button.
   Built on Pointer Events, so the same gestures work with a mouse,
   a finger or a pen (touch is what makes this playable on phones).
   ============================================================ */
const isSmallScreen = () => window.innerWidth <= 900;
const capture = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch (_) { /* ok */ } };

for (const panel of U.$all(".ui-panel")) {
  const chrome = U.$(".panel-chrome", panel);
  const minBtn = U.$(".panel-min", panel);
  const resNS = U.$(".panel-resizer", panel);
  const resEW = U.$(".panel-resizer-v", panel);

  const setMin = (m) => {
    panel.classList.toggle("minimized", m);
    minBtn.textContent = m ? "+" : "–";
  };
  const minimized = () => panel.classList.contains("minimized");

  minBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  minBtn.addEventListener("click", (e) => { e.stopPropagation(); setMin(!minimized()); });

  // drag (title bar) — a plain tap toggles minimize, a drag moves the panel
  let drag = null, dragMoved = false;
  chrome.addEventListener("pointerdown", (e) => {
    if (e.target === minBtn) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const r = panel.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    dragMoved = false;
    capture(chrome, e);
    e.preventDefault();
  });
  chrome.addEventListener("pointermove", (e) => {
    if (!drag) return;
    dragMoved = true;
    const x = Math.min(Math.max(0, e.clientX - drag.dx), window.innerWidth - 60);
    const y = Math.min(Math.max(0, e.clientY - drag.dy), window.innerHeight - 40);
    panel.style.left = x + "px";
    panel.style.top = y + "px";
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    panel.style.transform = "none"; // drop the CSS centering, we're placed now
  });
  const endDrag = () => { drag = null; };
  chrome.addEventListener("pointerup", endDrag);
  chrome.addEventListener("pointercancel", endDrag);
  chrome.addEventListener("click", (e) => {
    if (dragMoved) { e.preventDefault(); dragMoved = false; return; } // was a drag, not a tap
    setMin(!minimized());
  });

  // resize height (bottom edge)
  let rh = null;
  resNS.addEventListener("pointerdown", (e) => {
    rh = panel.getBoundingClientRect().top;
    capture(resNS, e);
    e.preventDefault();
  });
  resNS.addEventListener("pointermove", (e) => {
    if (rh === null) return;
    const h = Math.min(Math.max(90, e.clientY - rh), window.innerHeight - rh);
    panel.style.height = h + "px";
  });
  const endH = () => { rh = null; };
  resNS.addEventListener("pointerup", endH);
  resNS.addEventListener("pointercancel", endH);

  // resize width (right edge)
  let rw = null;
  resEW.addEventListener("pointerdown", (e) => {
    rw = panel.getBoundingClientRect().left;
    capture(resEW, e);
    e.preventDefault();
  });
  resEW.addEventListener("pointermove", (e) => {
    if (rw === null) return;
    const w = Math.min(Math.max(230, e.clientX - rw), window.innerWidth - rw);
    panel.style.width = w + "px";
  });
  const endW = () => { rw = null; };
  resEW.addEventListener("pointerup", endW);
  resEW.addEventListener("pointercancel", endW);
}

/* Mobile: start with both panels tucked away so the board is the whole show —
   tap a panel's title bar to open it, tap it again to close. On desktop the
   panels start open, exactly as before. */
if (isSmallScreen()) {
  for (const panel of U.$all(".ui-panel")) {
    panel.classList.add("minimized");
    const b = U.$(".panel-min", panel);
    if (b) b.textContent = "+";
  }
}

/* Keep panels inside the viewport after a rotation / window resize. */
window.addEventListener("resize", () => {
  for (const panel of U.$all(".ui-panel")) {
    let r = panel.getBoundingClientRect();
    if (r.width > window.innerWidth - 8) panel.style.width = Math.max(140, window.innerWidth - 16) + "px";
    if (r.height > window.innerHeight - 56) panel.style.height = Math.max(60, window.innerHeight - 64) + "px";
    r = panel.getBoundingClientRect();
    if (r.left < 4) panel.style.left = "8px";
    if (r.top < 4) panel.style.top = "8px";
    if (r.right > window.innerWidth - 4) panel.style.left = Math.max(0, window.innerWidth - r.width - 8) + "px";
    if (r.bottom > window.innerHeight - 4) panel.style.top = Math.max(0, window.innerHeight - r.height - 8) + "px";
  }
});

// deck counts in HUD
function deckInfo() {
  const el = U.$("#deck-info");
  if (!el) return;
  el.innerHTML = `
    <div>ENCOUNTERS <b>${game && game.encounterDeck ? game.encounterDeck.length : "—"}</b></div>
    <div>CLUES <b>${game && game.clueDeck ? game.clueDeck.length : "—"}</b></div>`;
}
setInterval(deckInfo, 1500);
deckInfo();
