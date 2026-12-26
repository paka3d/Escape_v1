/* ============================================================
   ESCAPE FROM NEW YORK — rules engine & game flow
   Implements the rules of the 1981 TSR edition:
   movement points (2d6; Red 3 / Orange 2 / White-Green 1),
   must use all MP (or as many as possible), encounters
   (avoid / befriend / fight), clues & President/Tape exchange,
   cars, maps & bridges, ambushes, Gulf Fire escape,
   "Game Ends in 3 Turns" and the tie-break order.
   ============================================================ */
import { Scene3D } from "./scene3d.js";
import { buildCells, BRIDGES } from "./board.js";
import { DECK_GROUPS, LOCATION_ENCOUNTERS, EQUIPMENT_TYPES } from "./cards.js";
import { locationArt, characterArt } from "./encounter-art.js";
import { ChopperClip } from "./chopper-clip.js";
import { U } from "./ui.js";
import { Music } from "./music.js";
import { HeliAudio } from "./heli-audio.js";
import { EncounterFX } from "./encounter-fx.js";

const sleep = ms => new Promise(res => setTimeout(res, ms));
const d6 = () => 1 + Math.floor(Math.random() * 6);
/* Car icon for inline text (log lines, banners, buttons) — fills the same
   slot the 🚗 emoji used to; .car-ico (index.html) scales it like the emoji. */
const CAR_ICON = '<img class="car-ico" src="assets/Car_Icon_1.png" alt="car">';

/* Liang–Barsky segment-vs-rectangle test (XZ plane). Used to find which
   blacked-out (DEAD END) blocks the car's straight route smashes through. */
function segHitsRect(x1, z1, x2, z2, bb, shrink = 0.12) {
  const [minx, maxx, minz, maxz] = bb;
  const e = shrink * Math.min(maxx - minx, maxz - minz);
  const l = minx + e, r = maxx - e, t = minz + e, b = maxz - e;
  if (r <= l || b <= t) return false;
  let tmin = 0, tmax = 1;
  const dx = x2 - x1, dz = z2 - z1;
  const P = [-dx, dx, -dz, dz], Q = [x1 - l, r - x1, z1 - t, b - z1];
  for (let i = 0; i < 4; i++) {
    if (P[i] === 0) { if (Q[i] < 0) return false; continue; } // parallel edge: inside iff Q >= 0
    const tt = Q[i] / P[i];
    if (P[i] < 0) { if (tt > tmax) return false; if (tt > tmin) tmin = tt; }
    else { if (tt < tmin) return false; if (tt < tmax) tmax = tt; }
  }
  return true;
}
/* Fisher–Yates — uniform. (sort(() => rand - 0.5) is a biased shuffle; avoid it for decks.)
   Pass a numeric seed for a deterministic-but-varying-per-game shuffle. */
const mulberry32 = (a) => () => {
  a |= 0; a = (a + 0x6D2B79F5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffle = (a, seed) => {
  const rnd = (seed !== undefined) ? mulberry32(seed >>> 0) : Math.random;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const CHARACTERS = [
  { key: "snake",  name: "SNAKE PLISSKEN", color: 0x39d97a, css: "#39d97a", colorName: "GREEN", start: "WORLD TRADE", hat: "cap",    flavor: "Master criminal ordered by the U.S. government to find the President." },
  { key: "brain",  name: "BRAIN",          color: 0xff5a4a, css: "#ff5a4a", colorName: "RED",   start: "EAST SIDE", soloStart: "LIBRARY", hat: "visor",  flavor: "Criminal mastermind who tinkers with machines. Once a friend of Snake." },
  { key: "cabbie", name: "CABBIE",         color: 0x53a8ff, css: "#53a8ff", colorName: "BLUE",  start: "LINCOLN CENTER", soloStart: "EAST SIDE", hat: "cabbie", flavor: "He hid his old cab and plenty of gasoline before the wall went up." },
  { key: "duke",   name: "THE DUKE",       color: 0xf2f2f2, css: "#f2f2f2", colorName: "WHITE", start: "GUGGENHEIM MUSEUM", soloStart: "MADISON SQ. GARDEN", hat: "duke", flavor: "Boss of New York City — every gang on the island works for him. Holds the President." },
];

export class Game {
  constructor(scene) {
    this.scene = scene;
    this.board = buildCells();
    this.cells = this.board.cells;
    this.startCellOf = {};
    for (const c of this.cells) if (c.landmark) this.startCellOf[c.name] = c.index;

    this.players = [];
    this.order = [];          // player ids in turn order
    this.turn = 0;
    this.state = "title";
    this.mp = 0;
    this.legal = [];          // {dest, cost, path}
    this.pickingOrder = [];
    this.pickers = [];        // remaining character keys
    this.pickIdx = 0;
    this.brainBonus = 0;
    this.deckSpecials = DECK_GROUPS.special();
    this.specialAvail = { president: true, tape: true };
    this.endsCard = this.deckSpecials.find(c => c.group === "ends");
    this.endsIn = 0;
    this._rolling = false;
    this._skipCycle = 0;
    this._lastLocCard = null; // the signature location encounter drawn this turn, if any
    // Camera mode: true = follow the action (default), false = free (stay where the user put it).
    this.cameraFollow = true;
    try { this.cameraFollow = localStorage.getItem("escape-ny-camfree") !== "1"; } catch (e) { /* ignore */ }
    this.fx = new EncounterFX(this.scene); // encounter WON/LOST flash + text + sound
    this.bindUI();
  }

  /* Toggle whether the camera follows the pieces or stays where the user left it. */
  toggleCameraFollow() {
    this.cameraFollow = !this.cameraFollow;
    try { localStorage.setItem("escape-ny-camfree", this.cameraFollow ? "0" : "1"); } catch (e) { /* ignore */ }
    this.syncMenuLabels();
    if (this.cameraFollow) {
      U.log("Camera follows the action.");
    } else {
      this.scene.cancelCameraTween && this.scene.cancelCameraTween();
      U.log("Free camera — the view stays where you put it. Drag / wheel / right-drag to explore.");
    }
  }
  /* Top-bar menu: one ☰ button opens a dropdown holding the old button row
     (camera, follow/free, rules, sound, new game). Clicking an item, clicking
     anywhere outside, or pressing Escape closes it. */
  initTopMenu() {
    const btn = U.$("#btn-menu");
    const drop = U.$("#menu-dropdown");
    if (!btn || !drop) return;
    const close = () => { drop.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); };
    const open = () => { this.syncMenuLabels(); drop.classList.remove("hidden"); btn.setAttribute("aria-expanded", "true"); };
    btn.addEventListener("click", () => {
      if (drop.classList.contains("hidden")) open(); else close();
    });
    document.addEventListener("click", (e) => {
      if (drop.classList.contains("hidden")) return;
      if (!drop.contains(e.target) && !btn.contains(e.target)) close();
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    const item = (id, fn) => { const el = U.$(id); if (el) el.addEventListener("click", () => { close(); fn(); }); };
    item("#mi-resetcam", () => this.scene.resetCamera());
    item("#mi-camfree", () => this.toggleCameraFollow());
    item("#mi-rules", () => this.rulesModal());
    item("#mi-mute", () => { Music.toggleMute(); this.syncMenuLabels(); });
    item("#mi-new", () => location.reload());
    this.syncMenuLabels();
  }

  /* Keep the two dynamic menu labels (Follow/Free, Sound On/Off) in sync
     with the actual state. */
  syncMenuLabels() {
    const camLbl = U.$("#mi-camfree-lbl");
    if (camLbl) camLbl.textContent = this.cameraFollow ? "Follow" : "Free";
    const camItem = U.$("#mi-camfree");
    if (camItem) camItem.classList.toggle("active", !this.cameraFollow);
    const ico = U.$("#mi-mute-ico");
    if (ico) ico.textContent = Music.muted ? "🔇" : "🔊";
    const sndLbl = U.$("#mi-mute-lbl");
    if (sndLbl) sndLbl.textContent = Music.muted ? "Sound Off" : "Sound On";
  }
  /* "GAME ENDS IN n TURNS" badge — update only the count span, in place, so the
     icon/label spans survive (a textContent write would wipe them and break the
     mobile icon-only layout). */
  updateEndsBadge() {
    const el = U.$("#ends-count");
    if (el) el.textContent = `${this.endsIn} ${this.endsIn === 1 ? "TURN" : "TURNS"}`;
  }

  /* Effective starting location for a character: in solo mode the CPU bosses
     start in their island-appropriate corners (CHARACTERS.soloStart); hot-seat
     and Snake use the printed start. */
  startName(ch) { return this.soloMode && ch && ch.soloStart ? ch.soloStart : (ch ? ch.start : "—"); }

  /* Starting-space lookup with a safe fallback (in case a landmark tile is
     missing from the board model), so a game can never hard-crash on setup. */
  startPos(ch) {
    let pos = this.startCellOf[this.startName(ch)];
    if (pos === undefined) {
      const fallback = this.cells.find(c => c.type === "O");
      console.warn(`[game] starting space "${this.startName(ch)}" not found on the board — using ${fallback ? fallback.g : "first tile"} instead.`);
      pos = fallback ? fallback.index : 0;
    }
    return pos;
  }

  cur() { return this.players[this.order[this.turn]]; }
  /* The piece the depth of field focuses on: the player's own game piece
     on the board (solo = Snake; hot-seat = the player whose turn it is). */
  dofPiece() {
    const humans = this.players.filter(p => !p.ai);
    if (humans.length === 1) return humans[0];
    return this.cur();
  }
  nextAlive(id) {
    const n = this.order.length;
    for (let k = 1; k <= n; k++) {
      const q = this.players[this.order[(this.order.indexOf(id) + k) % n]];
      if (q.alive) return q;
    }
    return null;
  }

  /* Log colors stay consistent: the human player's lines are always their piece
     color (Snake = green); everything else — CPU turns, system events — is white. */
  setLogActors() {
    const human = this.players.filter(p => !p.ai);
    this.soloHuman = human.length === 1 && this.players.length > 1 ? human[0] : null;
    U.actors = this.players.map(p => ({ name: p.name, color: p.css || "#e8ecf2", human: !p.ai }));
    U.soloHuman = this.soloHuman;
  }
  hasCard(p, pred) { return p.hand.some(c => pred(c)); }
  objectiveInHand(p) { return p.hand.find(c => c.group === "president" || c.group === "tape") || null; }

  /* ================= UI wiring ================= */
  bindUI() {
    const sceneEl = U.$("#scene");
    let downPos = null;
    sceneEl.addEventListener("mousedown", e => { downPos = [e.clientX, e.clientY]; });
    sceneEl.addEventListener("click", (e) => {
      if (downPos && (Math.abs(e.clientX - downPos[0]) > 6 || Math.abs(e.clientY - downPos[1]) > 6)) return; // was a camera drag
      // clicking a patrol helicopter plays the chopper clip easter egg
      if (this.scene.raycastHelis(e.clientX, e.clientY) >= 0) { ChopperClip.play(); return; }
      if (this.state !== "turn-move") return;
      if (!this.cur() || this.cur().ai) return; // never click-move a computer player
      const idx = this.scene.raycastCell(e.clientX, e.clientY);
      if (idx < 0) return;
      const opt = this.legal.find(o => o.dest === idx);
      if (opt) this.chooseMove(opt);
    });
    sceneEl.addEventListener("mousemove", (e) => this.moveTip(e));
    sceneEl.addEventListener("mouseleave", () => this.hideTip());

    this.initTopMenu();
    U.$("#btn-start").addEventListener("click", () => this.startSetup("hotseat"));
    const solo = U.$("#btn-solo");
    if (solo) solo.addEventListener("click", () => this.startSetup("solo"));
    U.$all(".pcount").forEach(b => b.addEventListener("click", () => {
      U.$all(".pcount").forEach(x => x.classList.remove("sel"));
      b.classList.add("sel");
    }));
  }

  pcount() {
    const b = U.$(".pcount.sel");
    return b ? parseInt(b.dataset.n, 10) : 3;
  }

  /* hover a glowing space: show its name + total MP cost */
  moveTip(e) {
    const tip = U.$("#cell-tip");
    if (!tip) return;
    if (this.state !== "turn-move" || !this.cur() || this.cur().ai) { tip.classList.add("hidden"); return; }
    const idx = this.scene.raycastCell(e.clientX, e.clientY);
    const opt = idx >= 0 ? this.legal.find(o => o.dest === idx) : null;
    if (opt) {
      const c = this.cells[idx];
      tip.innerHTML = `<b>${c.name || (c.type.toUpperCase() + " BLOCK")}</b> · ${opt.cost} MP`;
      tip.style.left = e.clientX + "px";
      tip.style.top = e.clientY + "px";
      tip.classList.remove("hidden");
    } else {
      tip.classList.add("hidden");
    }
    e.currentTarget.style.cursor = opt ? "pointer" : "default";
  }
  hideTip() { const t = U.$("#cell-tip"); if (t) t.classList.add("hidden"); }

  setPhaseButtons(defs) {
    const bar = U.$("#phase-buttons");
    bar.innerHTML = "";
    for (const d of defs) {
      const btn = U.el("button", { class: "abtn " + (d.cls || ""), text: d.label });
      btn.addEventListener("click", d.onClick);
      bar.appendChild(btn);
    }
  }
  hideButtons() { U.$("#phase-buttons").innerHTML = ""; }
  hideModal() { U.$("#modal-root").innerHTML = ""; }

  playerPanel(p) {
    // Solo: always show the HUMAN player's cards, even while a CPU is on turn.
    if (this.soloHuman && p.ai) p = this.soloHuman;
    const box = U.$("#player-panel-body");
    const obj = this.objectiveInHand(p);
    box.innerHTML = `
      <div class="pp-head">
        <span class="pp-dot" style="background:${p.css}"></span>
        <b>${p.name}</b>
        <span class="pp-char">${p.char ? p.char.name : ""}</span>
        ${!p.alive ? '<span class="pp-out">ELIMINATED</span>' : ""}
      </div>
      <div class="pp-meta">
        <span>START: ${this.startName(p.char)}</span>
        <span>POS: ${this.cells[p.pos].name || "STREETS"}</span>
        ${obj ? `<span class="pp-obj">★ ${obj.name}</span>` : ""}
        ${p.allies && p.allies.size ? `<span class="pp-ally">🤝 ${[...p.allies].join(", ")}</span>` : ""}
        ${p.grudges && p.grudges.size ? `<span class="pp-grudge">🩸 ${[...p.grudges].join(", ")}</span>` : ""}
      </div>
      <div class="hand" id="hand"></div>`;
    const hand = U.$("#hand");
    // Display order: weapons / equipment / car tiles ride at the TOP of the
    // inventory, then bridge maps and President/Tape clue cards, then everything
    // else. Stable sort — ties keep the hand order within each group.
    const rankOf = c => {
      if (c.type === "equipment" || c.group === "weapon" || c.group === "car" || c.special === "cabbie") return 0;
      if (c.group === "map" || c.group === "president-clue" || c.group === "tape-clue") return 1;
      return 2;
    };
    const shown = [...p.hand].sort((a, b) => rankOf(a) - rankOf(b));
    shown.forEach(card => {
      // Weapon & equipment tiles render compact in hand — the long description
      // lives in the click-through modal — so the inventory stays short.
      const compact = card.type === "equipment" || card.group === "weapon";
      const el = U.cardEl(card, { small: true, compact });
      const isCar = card.group === "car" || card.special === "cabbie";
      // The car card is special: on your turn it opens the car map window.
      if (isCar && this.canDrive(p)) el.classList.add("car-ready");
      el.addEventListener("click", () => {
        if (isCar && this.canDrive(p)) this.carWindow();
        else this.showCardModal(card);
      });
      hand.appendChild(el);
    });
    if (!p.hand.length) hand.appendChild(U.el("div", { class: "hand-empty", text: "no cards in hand" }));
  }

  showCardModal(card) {
    const m = U.modal("CARD", U.cardEl(card, {}), [U.el("button", { class: "btn", text: "Close", onclick: () => this.hideModal() })]);
    // Car cards (and the Cabbie's cab) show the car sprite big, off to the
    // right of the modal — the description modal is where the card reads as
    // text, and the sprite gives it a face. (The car MAP window stays text-only.)
    if (card.group === "car" || card.special === "cabbie") {
      m.box.classList.add("car-card-modal");
      m.box.appendChild(U.el("img", { class: "car-hero", src: "assets/Car_Icon_1.png", alt: "car" }));
    }
  }

  announce(html, cls = "") {
    U.log(html, cls);
    const a = U.$("#announce");
    a.innerHTML = html;
    a.classList.remove("flash");
    void a.offsetWidth;
    a.classList.add("flash");
  }

  /* ================= 24-HOUR CLOCK =================
     The story's 24-hour deadline, driven by GAME PROGRESS (not real time):
     - The whole day is split into equal slices: one for every encounter
       drawn before the "GAME ENDS IN 3 TURNS" card (it rides in the initial
       deck, seeded into the second half of the draw order, so every game is
       guaranteed to reach its countdown), one for that card itself, and one
       for each of the three final turns it triggers. Drawing an encounter
       burns its slice (clockBurnEncounter), so the clock always reflects how
       deep the game has gone — with the standard 32-card deck that is 52
       slices ≈ 28 in-game minutes each.
     - When the ends card is drawn, whatever time is left (exactly the three
       final-turn slices, unless a clue exchange skipped a draw) ticks down
       live across those last turns and hits 00:00:00 at the very moment the
       third turn ends (timeUp). */
  clockStart() {
    const el = U.$("#clock");
    if (el) el.classList.remove("hidden");
    if (this._clockStarted) return;
    this._clockStarted = true;
    const N = this.encounterDeck.length; // cards per full pass of the deck (incl. the ends card)
    // The ends card is drawn LAST in the first pass, so the day is split so the
    // clock lands on the anchor (00:35:00) exactly when it is drawn: N burns
    // bring 86400 down to the anchor. The deadline phase then folds the last 35
    // minutes into the three final turns, landing on 00:00:00 at timeUp.
    const END_ANCHOR = 35 * 60; // 00:35:00 — clock reading when the ends card is drawn
    this._clockTotalSlices = N;
    this._clockEncounterSlice = (86400 - END_ANCHOR) / N; // game-seconds per encounter
    this._clockDraws = 0;
    this._clock = 86400;             // 24:00:00 in seconds
    this._clockDeadline = false;
    this._clockSlice = 0;            // deadline-phase slice (set in clockDeadline)
    this._clockFloor = 0;
    this._clockTimer = null;
    this.clockRender();
  }
  /* One encounter card left the deck — its slice of the day is gone. */
  clockBurnEncounter() {
    if (this._clockDeadline) return; // the deadline phase owns the clock now
    this._clockDraws++;
    this._clock = Math.max(0, 86400 - this._clockDraws * this._clockEncounterSlice);
    this.clockRender();
  }
  clockStop() {
    if (this._clockTimer) { clearInterval(this._clockTimer); this._clockTimer = null; }
  }
  /* "GAME ENDS IN 3 TURNS" drawn: the remaining time now belongs to the last
     three turns — it ticks down live across them (1 in-game second per real
     second, floored at each turn's boundary) and lands on 00:00:00 when the
     third turn ends. */
  clockDeadline() {
    this._clockDeadline = true;
    this._clockSlice = this._clock / 3;
    this._clockFloor = this._clock - this._clockSlice;
    if (!this._clockTimer) {
      this._clockTimer = setInterval(() => {
        if (!this._clockDeadline) return;
        this._clock = Math.max(this._clockFloor, this._clock - 1);
        this.clockRender();
      }, 1000);
    }
    this.clockRender();
  }
  clockRender() {
    const el = U.$("#clock");
    if (!el) return;
    const s = Math.max(0, Math.round(this._clock));
    const p2 = (n) => String(n).padStart(2, "0");
    el.innerHTML = `${p2(Math.floor(s / 3600))}<span class="colon">:</span>${p2(Math.floor((s % 3600) / 60))}<span class="colon">:</span>${p2(s % 60)}`;
    el.classList.toggle("deadline", !!this._clockDeadline);
  }

  /* ================= SETUP ================= */
  startSetup(mode = "hotseat") {
    Music.start();
    // helicopter rotor ambience — this click is the user gesture that lets
    // the browser run the AudioContext (see js/heli-audio.js)
    HeliAudio.setActive(true, this.scene.helis.length);
    U.clearLog();
    U.$("#title-screen").classList.add("hidden");
    if (mode === "solo") { this.startSolo(); return; }
    this.soloMode = false;
    const n = this.pcount();
    this.players = Array.from({ length: n }, (_, i) => ({
      id: i, name: `Player ${i + 1}`, css: null, char: null, ai: false,
      hand: [], pos: 0, startCell: 0, alive: true, drunk: false, bridgeReady: 0, _carUsed: false,
      allies: new Set(), grudges: new Set(), // lingering relations: allies open doors, grudges hunt you
      beaten: new Set(), // "LOCATION::ENCOUNTER" keys this player has won — never repeat there
    }));
    this.announce(`A nearly destroyed New York City is now a prison for over three million criminals.<br>Every bridge is mined and fenced off. <b>${n} agents</b> enter the island.`);
    this.setLogActors();
    this.state = "setup-roll";
    this.setupRollUI();
  }

  startSolo() {
    this.soloMode = true;
    const mk = (id, name, key, ai) => {
      const ch = CHARACTERS.find(c => c.key === key);
      const pos = this.startPos(ch);
      return {
        id, name, css: ch.css, char: ch, ai,
        hand: [], pos, startCell: pos, alive: true, drunk: false, bridgeReady: 0, _carUsed: false,
        allies: new Set(), grudges: new Set(), // lingering relations: allies open doors, grudges hunt you
        beaten: new Set(), // "LOCATION::ENCOUNTER" keys this player has won — never repeat there
      };
    };
    this.players = [
      mk(0, "SNAKE PLISSKEN", "snake", false),
      mk(1, "BRAIN (CPU)", "brain", true),
      mk(2, "CABBIE (CPU)", "cabbie", true),
      mk(3, "THE DUKE (CPU)", "duke", true),
    ];
    this.setLogActors();
    this.pickingOrder = [0, 1, 2, 3];
    this.state = "setup";
    this.announce(
      `The year is 1997. You are <b style="color:#39d97a">SNAKE PLISSKEN</b>, ordered by the U.S. government to rescue the President from Manhattan Island Prison.<br><b>Brain, Cabbie and The Duke</b> are under computer control — be the first to escape.`, "good"
    );
    U.log(`Solo game: <b style="color:#39d97a">SNAKE PLISSKEN</b> (you) vs Brain, Cabbie and The Duke (computer).`);
    this.finishSetup();
  }

  setupRollUI() {
    const body = U.el("div", { class: "setup-body", html: `
      <p>Each player rolls one die. The highest roller chooses a playing piece first, the next highest second, and so on. Each piece has a different starting place:</p>
      <ul class="startlist">
        <li><b style="color:#39d97a">GREEN</b> — WORLD TRADE</li>
        <li><b style="color:#ff5a4a">RED</b> — EAST SIDE</li>
        <li><b style="color:#53a8ff">BLUE</b> — LINCOLN CENTER</li>
        <li><b style="color:#f2f2f2">WHITE</b> — GUGGENHEIM MUSEUM</li>
      </ul>
      <div id="setup-dice" class="setup-dice"></div>` });
    U.modal("ROLL FOR CHARACTER PICK", body, [
      U.el("button", { class: "btn gold", text: "Roll dice", onclick: () => this.rollForPick() }),
    ]);
  }

  rollForPick() {
    if (this._rolling) return;
    this._rolling = true;
    const results = this.players.map(p => ({ p, v: 1 + Math.floor(Math.random() * 6) }));
    const holder = U.$("#setup-dice");
    holder.innerHTML = "";
    const lines = results.map(r => {
      const line = U.el("div", { class: "roll-line", html: `<span>${r.p.name}</span>` });
      holder.appendChild(line);
      return line;
    });
    let i = 0;
    const step = () => {
      if (i >= results.length) {
        this._rolling = false;
        const sorted = [...results].sort((a, b) => b.v - a.v);
        this.pickingOrder = sorted.map(r => r.p.id);
        U.log(`Pick order: ${sorted.map(r => `${r.p.name} (${r.v})`).join(", ")}`);
        this.hideModal();
        this.pickIdx = 0;
        this.pickers = CHARACTERS.map(c => c.key);
        this.pickUI();
        return;
      }
      lines[i].appendChild(U.diceEl(results[i].v));
      i++;
      setTimeout(step, 380);
    };
    step();
  }

  pickUI() {
    const picker = this.players[this.pickingOrder[this.pickIdx]];
    const remaining = this.pickers.map(k => CHARACTERS.find(c => c.key === k));
    const body = U.el("div", { class: "setup-body", html: `<p><b>${picker.name}</b>, choose your character and starting place:</p>` });
    const row = U.el("div", { class: "pick-row" });
    for (const ch of remaining) {
      const b = U.el("button", {
        class: "pick-card",
        html: `
          <div class="pick-dot" style="background:${ch.css}"></div>
          <div class="pick-name">${ch.name}</div>
          <div class="pick-color">${ch.colorName} PIECE</div>
          <div class="pick-start">START: ${ch.start}</div>
          <div class="pick-flavor">${ch.flavor}</div>`,
      });
      b.addEventListener("click", () => {
        picker.char = ch;
        picker.css = ch.css;
        picker.pos = this.startPos(ch);
        picker.startCell = picker.pos;
        this.pickers.splice(this.pickers.indexOf(ch.key), 1);
        U.log(`${picker.name} takes <b style="color:${ch.css}">${ch.name}</b> (starts at ${this.startName(ch)}).`);
        this.pickIdx++;
        if (this.pickIdx >= this.pickingOrder.length) this.finishSetup();
        else this.pickUI();
      });
      row.appendChild(b);
    }
    body.appendChild(row);
    U.modal("CHOOSE CHARACTER", body);
  }

  /* Solo starting hands: Snake carries the full kit (MAC-10, Pistol, Flare Gun,
     Gulf Fire, Homer); the CPU bosses start lean and island-appropriate — The
     Duke a Pistol, Brain a bridge map plus a President clue, Cabbie his car and
     three Molotov cocktails. */
  dealSoloHands(eq) {
    const take = (pool, name) => { const i = pool.findIndex(c => c.name === name); return i < 0 ? null : pool.splice(i, 1)[0]; };
    const byKey = k => this.players.find(p => p.char && p.char.key === k);
    const snake = byKey("snake"), duke = byKey("duke"), brain = byKey("brain"), cabbie = byKey("cabbie");
    if (snake) snake.hand = ["MAC-10", "PISTOL", "FLARE GUN", "GULF FIRE", "HOMER"].map(t => take(eq, t)).filter(Boolean);
    if (duke) duke.hand = ["PISTOL"].map(t => take(eq, t)).filter(Boolean);
    if (brain) brain.hand = [take(this.clueDeck, `MAP TO BRIDGE ${1 + Math.floor(Math.random() * 4)}`), take(this.clueDeck, "THE PRESIDENT IS AT")].filter(Boolean);
    if (cabbie) cabbie.hand = [take(this.clueDeck, "CAR"), take(this.clueDeck, "MOLOTOV COCKTAIL"), take(this.clueDeck, "MOLOTOV COCKTAIL"), take(this.clueDeck, "MOLOTOV COCKTAIL")].filter(Boolean);
  }

  finishSetup() {
    this.hideModal(); // close the character-select modal — without this it stays on top and blocks the ROLL DICE button
    const whiteFirst = [...this.players].sort((a, b) => {
      const aw = a.char.colorName === "WHITE" ? 0 : 1;
      const bw = b.char.colorName === "WHITE" ? 0 : 1;
      if (aw !== bw) return aw - bw;
      return this.pickingOrder.indexOf(a.id) - this.pickingOrder.indexOf(b.id);
    });
    this.order = whiteFirst.map(p => p.id);
    this.turn = 0;

    const eq = DECK_GROUPS.equipment();
    const types = ["MAC-10", "PISTOL", "FLARE GUN", "GULF FIRE", "HOMER"];
    // Deal each player their OWN copies of the equipment cards. eq.find() alone
    // would hand every player the very same object, and every identity-based
    // removal in the engine (hand.filter(c => c !== x)) would then wipe all of
    // a player's copies at once — e.g. one flare shot burning two flare guns.
    const dealt = new Set();
    if (!this.soloMode) {
      this.players.forEach(p => {
        p.hand = types.map(t => {
          const c = eq.find(x => x.name === t && !dealt.has(x));
          dealt.add(c);
          return c;
        });
      });
    }

    // Island variation: fresh seed each game for the decks, and up to 4 random
    // Red/White/Green blocks turned black (never a starting space, a landmark or a
    // bridge approach, and never the last link of a corridor) — so no two games look
    // the same.
    const seed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
    this.encounterDeck = shuffle(DECK_GROUPS.encounter(), seed);
    // The ends card rides along in the INITIAL deck at index 0 — the LAST card
    // drawn in the first pass — so by the time the "GAME ENDS IN 3 TURNS" badge
    // fires the 24-hour clock is already near its end (~00:35:00): the day
    // collapses into the final three turns instead of the badge appearing with
    // 14+ hours left. Fast games still end by escape; slow games always reach
    // the countdown.
    this.encounterDeck.splice(0, 0, this.endsCard);
    this.encounterDiscard = [];
    this.clueDeck = shuffle(DECK_GROUPS.clue(), (seed ^ 0x9e3779b9) >>> 0);
    if (this.soloMode) this.dealSoloHands(eq);
    this.removeRandomBuildings();
    this.clueDiscard = [];
    this.cluePile = [];
    this.specialAvail = { president: true, tape: true };
    this.endsIn = 0;
    this._skipCycle = 0;

    this.players.forEach(p => {
      this.scene.addPiece(p.id, p.char.color, p.name, p.char.hat);
      this.scene.setPiecePos(p.id, p.pos);
    });
    this.scene.setActive(this.cur().id);
    this.scene.setFocusPiece(this.dofPiece().id);
    this.setLogActors();
    this.announce(this.soloMode
      ? `Snake carries the full kit — MAC-10, Pistol, Flare Gun, Gulf Fire and Homer. The CPU bosses start lean: The Duke a Pistol, Brain a bridge map and a President clue, Cabbie his car and three Molotovs.<br><b style="color:${this.cur().css}">${this.cur().name}</b> (White piece) moves first.`
      : `Each agent is dealt a MAC-10, Pistol, Flare Gun, Gulf Fire and Homer.<br><b style="color:${this.cur().css}">${this.cur().name}</b> (White piece) moves first.`, "good");
    this.clockStart();
    this.beginTurn();
  }

  /* ================= BOARD VARIATION ================= */
  /* At the start of each game, up to 4 random Red/White/Green blocks are turned
     black — never a starting space, a landmark, a bridge approach, or the last link
     of a corridor. A little variety, so no two games look the same. */
  removeRandomBuildings() {
    const { cells, adjacency } = this.board;
    // only plain Red/White/Green street blocks qualify — orange clue/landmark
    // spaces, bridge approaches and starting spaces are never blacked out
    const removable = cells.filter(c => (c.type === "R" || c.type === "W" || c.type === "G") && !c.bridge && this.startCellOf[c.name] === undefined);
    const pool = shuffle(removable, (Date.now() ^ (Math.random() * 0x27f4)) >>> 0);
    const removed = [];
    const alive = new Set(cells.map(c => c.index));
    // the board must stay one connected island
    const stillConnected = () => {
      const start = alive.values().next().value;
      if (start === undefined) return true;
      const seen = new Set([start]);
      const st = [start];
      while (st.length) {
        const x = st.pop();
        for (const y of adjacency[x]) if (alive.has(y) && !seen.has(y)) { seen.add(y); st.push(y); }
      }
      return seen.size === alive.size;
    };
    for (const c of pool) {
      if (removed.length >= 4) break;
      if (!alive.has(c.index)) continue;
      // never strand a neighbouring space
      let safe = true;
      for (const n of adjacency[c.index]) {
        if (!alive.has(n)) continue;
        const links = adjacency[n].filter(m => m !== c.index && alive.has(m)).length;
        if (links <= 1) { safe = false; break; }
      }
      if (!safe) continue;
      alive.delete(c.index);
      if (!stillConnected()) { alive.add(c.index); continue; }
      removed.push(c);
    }
    if (!removed.length) return;
    for (const c of removed) c.removed = true;
    // rebuild the adjacency lists without the removed cells
    const nb = cells.map(() => []);
    cells.forEach(c => {
      if (c.removed) return;
      for (const n of adjacency[c.index]) if (!cells[n].removed) nb[c.index].push(n);
    });
    this.board.neighbors = nb;
    this.scene.markRemoved(removed);
    const blockName = { R: "Red", W: "White", G: "Green" };
    U.log(`The island shifts — ${removed.length} block${removed.length > 1 ? "s" : ""} ${removed.length > 1 ? "turn" : "turns"} black: <b>${removed.map(c => (c.name || blockName[c.type] + " block")).join(", ")}</b>.`);
  }

  /* ================= TURN ================= */
  beginTurn() {
    // Safety: if a whole round passes with nobody able to act (everyone dead or drunk),
    // end the game instead of recursing beginTurn -> advanceTurn -> beginTurn forever.
    if (this._skipCycle >= this.order.length) {
      this._skipCycle = 0;
      this.announce(`No one can take a turn — the island claims them all.`, "bad");
      return this.timeUp();
    }
    const p = this.cur();
    if (!p.alive) {
      U.log(`<span style="color:${p.css}">${p.name}</span> is out of the game — skipped.`);
      this._skipCycle++;
      // An eliminated player has no turns left to lose — their skipped slot must
      // NOT consume one of the "GAME ENDS IN 3 TURNS" countdown (that would let
      // eliminations shorten the endgame). Drunk skips keep the default: a drunk
      // turn is a real turn the living player sits through and loses.
      return this.advanceTurn(false);
    }
    const obj = this.objectiveInHand(p);
    if (obj) {
      // The Gulf Fire sailplane can only be piloted off the island by Snake or
      // Brain — The Duke and Cabbie escape by bridge only.
      const gulfOk = p.char && (p.char.key === "snake" || p.char.key === "brain");
      if (this.hasCard(p, c => c.group === "gulf") && p.pos === p.startCell && gulfOk) {
        return this.victory(p, `used the GULF FIRE to leave New York with ${obj.name}`);
      }
      if (p.bridgeReady && this.hasCard(p, c => c.group === "map" && c.bridge === p.bridgeReady) && this.canCrossBridge(p)) {
        return this.victory(p, `crossed BRIDGE ${p.bridgeReady} under cover of night with ${obj.name}`);
      }
    }
    if (p.drunk) {
      p.drunk = false;
      this.announce(`<b style="color:${p.css}">${p.name}</b> is still drunk and loses this turn — no move, no encounter, no clue.`, "warn");
      this._skipCycle++;
      return this.advanceTurn();
    }
    this._skipCycle = 0;
    p._carUsed = false;
    this.state = "turn-mp";
    this.mp = 0;
    this.brainBonus = 0;
    if (this.endsIn > 0) {
      this.updateEndsBadge();
      U.$("#ends-badge").classList.remove("hidden");
    }
    this.scene.setActive(p.id);
    this.scene.setFocusPiece(this.dofPiece().id);
    this.playerPanel(p);
    if (p.ai) {
      this.announce(`<b style="color:${p.css}">${p.name}</b> (computer) is taking their turn…`);
      this.aiTurn();
      return;
    }
    const hasCar = !!this.carSource(p);
    this.announce(`<b style="color:${p.css}">${p.name}</b>'s turn — roll two dice for movement points${hasCar ? ` · or ${CAR_ICON} drive with your <b>car</b>` : ""}.`);
    const defs = [{ id: "mp", label: "🎲 ROLL DICE (movement)", cls: "gold big", onClick: () => this.rollMP() }];
    if (hasCar) defs.push({ id: "car", label: "USE CAR", cls: "ghost big", onClick: () => this.carWindow() });
    this.setPhaseButtons(defs);
  }

  /* `consumesCountdown` — whether this turn transition burns one of the three
     "GAME ENDS IN 3 TURNS" turns. Only real turns consume it: eliminated
     players' skipped slots pass false, so the countdown always lasts exactly
     three turns of actual play, no matter how many players are out. */
  advanceTurn(consumesCountdown = true) {
    if (this.state === "over") return;
    // "Game Ends in 3 Turns" countdown: decrements when a real turn finishes
    if (this.endsIn > 0 && consumesCountdown) {
      if (this._endsGrace) {
        this._endsGrace = false;
      } else {
        if (this._clockDeadline) {
          // One turn ends = one slice of the day is gone. Land exactly on
          // this turn's boundary (the clock never runs past it), then lower
          // the floor to the NEXT boundary so the following turn can keep
          // counting down. After the 3rd turn both are 0 -> 00:00:00.
          this._clock = Math.min(this._clock, this._clockFloor);
          this._clockFloor = Math.max(0, this._clockFloor - this._clockSlice);
        }
        this.endsIn--;
        if (this.endsIn <= 0) {
          U.$("#ends-badge").classList.add("hidden");
          this.announce(`⏱ Time is up. The island claims its toll.`, "bad");
          return this.timeUp();
        }
        this.updateEndsBadge();
      }
    }
    this.turn = (this.turn + 1) % this.order.length;
    this.beginTurn();
  }

  rollMP() {
    const p = this.cur();
    const d1 = 1 + Math.floor(Math.random() * 6);
    const d2 = 1 + Math.floor(Math.random() * 6);
    this.mp = d1 + d2;
    U.log(`${p.name} rolls <b>${d1}+${d2} = ${this.mp}</b> movement points.`);
    this.scene.rollDice(p.id, [d1, d2], () => {
      this.state = "turn-move";
      this.legal = this.computeLegal(p.pos, this.mp);
      this.scene.setHighlights(this.legal.map(o => o.dest), "ok");
      if (!this.legal.length) {
        U.log(`${p.name} can't reach any space with ${this.mp} MP — stays put.`);
        this.announce(`<b>${p.name}</b> can't reach any space this turn — the streets are too costly. Stays put.`);
        this.afterMove();
        return;
      }
      this.announce(`<b>${this.mp} MP</b> — choose a <b>glowing space</b> to end your move (hover a space to see its cost).<br><span class="dim">Space costs: Red 3 · Orange 2 · White/Green 1 — you may end on <b>any reachable space</b></span>`);
      this.hideButtons();
    });
  }

  /* Every space reachable within the MP budget (no revisits, not your starting
     space) is a valid endpoint — the player may end the move on any of them, so
     important spaces (orange clue spots, bridges) can be targeted directly. */
  computeLegal(start, mp) {
    const { cells, neighbors } = this.board;
    const best = new Map();
    const visited = new Set([start]);
    const dfs = (cur, cost, path) => {
      for (const n of neighbors[cur]) {
        if (n === start || visited.has(n)) continue;
        const nc = cost + cells[n].cost;
        if (nc > mp) continue;
        const np = path.concat([n]);
        const prev = best.get(n);
        if (!prev || nc < prev.cost) best.set(n, { dest: n, cost: nc, path: np });
        visited.add(n);
        dfs(n, nc, np);
        visited.delete(n);
      }
    };
    dfs(start, 0, []);
    return [...best.values()];
  }

  chooseMove(opt) {
    const p = this.cur();
    if (p.ai) return; // computer players never move by click
    this.hideTip();
    this.state = "anim";
    this.hideButtons();
    this.scene.setPath(opt.path);
    if (this.cameraFollow) this.scene.flyToCell(opt.dest, 30);
    this.scene.animatePiece(p.id, opt.path, 4.5, () => {
      this.scene.setPath([]);
      p.pos = opt.dest;
      const destName = this.cells[opt.dest].name || "the streets";
      U.log(`${p.name} moves to <b>${destName}</b> (${opt.cost} MP).`);
      if (this.cells[opt.dest].landmark) this.scene.flashCell(opt.dest, 0xd9a520);
      this.afterMove();
    });
  }

  /* ================= CAR MOVEMENT (revised) =================
     Once per turn, a player holding a CAR card (or a CABBIE card) may skip
     the street network entirely: pick ANY main clue location on the board
     and drive straight there in one go — the car busts through dead ends
     (blacked-out blocks) and everything else in its way. Opened by clicking
     the car card in the inventory, or the USE CAR button at turn start. */

  /* What is giving this player car power right now, or null. */
  carSource(p) {
    if (p._carUsed) return null;
    if (this.hasCard(p, c => c.group === "car")) return "CAR";
    if (this.hasCard(p, c => c.special === "cabbie")) return "CABBIE";
    return null;
  }

  /* Human-readable tank state (car window status line). */
  gasLine(p) {
    const car = p.hand.find(c => c.group === "car");
    if (car) return `Tank: ${Math.max(0, Math.min(10, car.gas ?? 10))}/10 drives left.`;
    if (this.hasCard(p, c => c.special === "cabbie")) return "Cabbie's cab: unlimited gas.";
    return "";
  }

  /* Every drive burns one tank segment; Cabbie's cab never runs dry. When the
     tank hits empty the car card leaves play for good — no longer available. */
  consumeGas(p, src) {
    if (src === "CABBIE") return;
    const card = p.hand.find(c => c.group === "car");
    if (!card) return;
    card.gas = Math.max(0, Math.min(10, (card.gas ?? 10) - 1));
    this.playerPanel(p);
    if (card.gas === 0) {
      p.hand = p.hand.filter(c => c !== card);
      U.log(`${CAR_ICON} <b>${p.name}</b> runs the tank dry — the CAR card is out of the game.`, "bad");
      this.announce(`<b style="color:${p.css}">${p.name}</b> runs the tank dry — the CAR card is gone for good.`, "bad");
      this.playerPanel(p);
    }
  }
  /* A human player may open the car window when it is their turn and the
     car hasn't been used yet (before the encounter phase). */
  canDrive(p) {
    const cur = this.cur();
    if (!p || !cur || cur !== p || p.ai || !p.alive) return false;
    if (this.state !== "turn-mp" && this.state !== "turn-move") return false;
    return this.carSource(p) !== null;
  }

  /* The car map window: a small 2D vector rendering of the board — white
     street-block outlines on black, the main clue locations as white
     squares (hover a square to reveal its name, click to choose it). */
  carWindow() {
    const p = this.cur();
    if (!this.canDrive(p)) return;
    const src = this.carSource(p);
    const landmarks = this.cells.filter(c => c.landmark && !c.removed);
    if (!landmarks.length) { U.log("There are no main locations on the board to drive to.", "warn"); return; }

    let sel = null;
    const gl = this.gasLine(p);
    const statusEl = U.el("div", { class: "car-status dim", text: `${gl ? gl + " — " : ""}Hover a white square to see its name — click one to choose your destination.` });
    const driveBtn = U.el("button", { class: "btn gold big", html: `${CAR_ICON} DRIVE`, disabled: "" });
    const onPick = (c) => {
      if (!c || c.index === p.pos) return;         // you're already standing here
      sel = c;
      U.$all(".car-loc").forEach(r => r.classList.toggle("sel", r.getAttribute("data-idx") === String(c.index)));
      statusEl.textContent = `Destination: ${c.name} — the ${src} will drive straight there, dead ends be damned.`;
      driveBtn.removeAttribute("disabled");
    };

    const body = U.el("div", { class: "setup-body" });
    body.appendChild(U.el("p", { html: `Your <b>${src}</b> takes you to any <b>main clue location</b> in one go — busting through dead ends on the way. Choose a white square on the map:` }));
    const mapWrap = U.el("div", { class: "car-map-wrap" });
    mapWrap.appendChild(this._carMapSVG(p, onPick));
    body.appendChild(mapWrap);
    body.appendChild(statusEl);

    driveBtn.addEventListener("click", () => { if (sel) this.doCarDrive(p, sel.index); });

    // remember the phase so CANCEL can put it back (roll dice / pick a space)
    this._carPrevState = this.state;
    this.state = "car-pick";  // lock board clicks while the map is open
    U.modal(`${src} MAP`, body, [
      driveBtn,
      U.el("button", { class: "btn ghost", text: "Cancel — move on foot instead", onclick: () => {
        this.hideModal();
        this.hideTip();
        this.state = this._carPrevState || "turn-mp";
      } }),
    ]);
  }

  /* Build the 2D minimap as SVG (white vector outlines on black). */
  _carMapSVG(p, onPick) {
    const NS = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs = {}) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
      return e;
    };
    const [minx, maxx, minz, maxz] = this.board.island.bbox;
    const W = maxx - minx, H = maxz - minz;
    const pad = Math.max(W, H) * 0.10;
    const svg = mk("svg", { viewBox: `${minx - pad} ${minz - pad} ${W + 2 * pad} ${H + 2 * pad}`, class: "car-map", preserveAspectRatio: "xMidYMid meet" });
    svg.appendChild(mk("rect", { class: "car-bg", x: minx - pad, y: minz - pad, width: W + 2 * pad, height: H + 2 * pad }));
    const tip = () => U.$("#cell-tip");
    // the four bridges — faint orientation lines (escape routes, not destinations)
    for (const b of (this.board.bridges || [])) {
      if (!b.axis) continue;
      const [a, f] = b.axis;
      svg.appendChild(mk("line", { class: "car-bridge", x1: a[0], y1: a[1], x2: f[0], y2: f[1] }));
      svg.appendChild(mk("circle", { class: "car-bridge-end", cx: f[0], cy: f[1], r: 1.1 }));
    }
    // every street block of the island
    for (const c of this.cells) {
      const [x0, x1, z0, z1] = c.bbox;
      const isHere = c.index === p.pos;
      const cls = c.removed ? "car-deadend" : (c.landmark ? (isHere ? "car-loc here" : "car-loc") : "car-block");
      const r = mk("rect", { class: cls, x: x0, y: z0, width: Math.max(x1 - x0, 0.01), height: Math.max(z1 - z0, 0.01) });
      const name = c.name || (c.removed ? "DEAD END" : c.type.toUpperCase() + " BLOCK");
      r.addEventListener("mouseenter", (e) => {
        const t = tip();
        if (!t) return;
        t.innerHTML = c.removed
          ? `<b>${name}</b> — impassable on foot (your car busts through)`
          : (isHere ? `<b>${name}</b> — you are here` : `<b>${name}</b>`);
        t.style.left = e.clientX + "px";
        t.style.top = e.clientY + "px";
        t.classList.remove("hidden");
        r.style.cursor = (c.landmark && !isHere) ? "pointer" : "default";
      });
      r.addEventListener("mousemove", (e) => { const t = tip(); if (t) { t.style.left = e.clientX + "px"; t.style.top = e.clientY + "px"; } });
      r.addEventListener("mouseleave", () => { const t = tip(); if (t) t.classList.add("hidden"); });
      if (c.landmark) r.setAttribute("data-idx", c.index);
      if (c.landmark && !isHere) r.addEventListener("click", () => onPick && onPick(c));
      svg.appendChild(r);
    }
    // "you are here" ring — drawn last so it sits on top of everything
    const here = this.cells[p.pos];
    const ring = mk("circle", { class: "car-you", cx: here.x, cy: here.z, r: Math.max((here.bbox[1] - here.bbox[0]) * 0.62, 1.4) });
    ring.setAttribute("stroke", p.css || "#ffffff");
    svg.appendChild(ring);
    return svg;
  }

  /* Confirm the drive: the piece flies straight from its current space to
     the chosen main location, ignoring the street network entirely. */
  doCarDrive(p, destIdx) {
    const from = p.pos;
    const dest = this.cells[destIdx];
    const src = this.carSource(p) || "CAR";
    this.consumeGas(p, src);
    this.hideModal();
    this.hideTip();
    this.state = "anim";
    this.hideButtons();
    this.scene.setHighlights([]);
    U.log(`${CAR_ICON} ${p.name} fires up the <b>${src}</b> — straight for <b>${dest.name}</b>!`, "good");
    // BUSTING THROUGH DEAD ENDS: the straight route smashes through any
    // blacked-out block in its way — a scripted film-clip moment (see below).
    const busted = this.carBustCells(from, destIdx);
    if (busted.length) this.onCarBust(p, busted);
    if (this.cameraFollow) this.scene.flyToCell(destIdx, 34);
    const dist = Math.hypot(dest.x - this.cells[from].x, dest.z - this.cells[from].z);
    const speed = 1 / Math.min(2.4, Math.max(1.0, dist * 0.02)); // longer drives take longer
    this.scene.animatePiece(p.id, [destIdx], speed, () => {
      p.pos = destIdx;
      p._carUsed = true;   // car spent for this turn
      this.scene.flashCell(destIdx, 0xd9a520);
      U.log(`${p.name} arrives at <b>${dest.name}</b> by ${src}.`);
      this.afterMove();
    });
  }

  /* Which blacked-out (DEAD END) blocks does the car's straight route smash
     through? (Both endpoints are live spaces, so any clip means a real bust.) */
  carBustCells(fromIdx, destIdx) {
    const a = this.cells[fromIdx], b = this.cells[destIdx];
    if (!a || !b) return [];
    const out = [];
    for (const c of this.cells) {
      if (!c.removed) continue;
      if (segHitsRect(a.x, a.z, b.x, b.z, c.bbox)) out.push(c);
    }
    return out;
  }

  /* The car smashes through a dead-end block. When the film-clip feature
     lands, this is the event that triggers it (see playFilmClip). */
  onCarBust(p, deadEndCells) {
    const names = deadEndCells.map(c => c.name || "a dead-end block").join(" and ");
    U.log(`💥 <b>${p.name}'s car BUSTS THROUGH THE DEAD END</b> — ${names}!`, "warn");
    this.announce(`💥 <b>${p.name}</b> busts through the dead end — <b>${names}</b>!`, "warn");
    this.playFilmClip("car-bust-dead-end");
  }

  /* ================= FILM CLIPS — hook for a future feature ============
     Events like "car busts through a dead end" should trigger a film clip.
     No clip assets exist yet, so this is a deliberate no-op placeholder:
     when the clips arrive (e.g. assets/films/car-bust-dead-end.mp4), build
     the fullscreen player HERE — pause the turn, play the clip, then call
     onDone() so the game resumes exactly where it left off. */
  playFilmClip(clipId, onDone) {
    console.info(`[film] (placeholder) clip requested: ${clipId}`);
    if (typeof onDone === "function") onDone();
  }

  /* ================= CAR — COMPUTER PLAYERS ================= */
  /* AI: is the car worth burning this turn, and where to drive?
     Returns the destination cell index, or -1 to move on foot instead. */
  aiChooseCarDest(p) {
    const landmarks = this.cells.filter(c => c.landmark && !c.removed && c.index !== p.pos);
    if (!landmarks.length) return -1;
    const score = (c) => {
      if (this.exchangeOffer(p, c)) return 1000;   // can trade two clues for the objective here
      const n = p.hand.filter(x => (x.group === "president-clue" || x.group === "tape-clue") && x.locations && x.locations.includes(c.name)).length;
      return 1 + (n === 1 ? 3 : 0) + (n >= 2 ? 4 : 0); // draw a clue here; a matching pair is worth chasing
    };
    let best = -1, bestIdx = -1;
    for (const c of landmarks) { const s = score(c); if (s > best) { best = s; bestIdx = c.index; } }
    if (bestIdx < 0) return -1;
    if (best >= 1000) return bestIdx;              // an exchange opportunity — always drive
    // otherwise the car must clearly beat the best landmark reachable on foot
    let bestFoot = -1;
    for (const o of this.legal) {
      const c = this.cells[o.dest];
      if (!c.landmark) continue;
      const s = score(c) - o.cost * 0.25;
      if (s > bestFoot) bestFoot = s;
    }
    return (best > bestFoot + 3) ? bestIdx : -1;
  }

  async aiCarDrive(p, destIdx) {
    const from = p.pos;
    const dest = this.cells[destIdx];
    const src = this.carSource(p) || "CAR";
    this.consumeGas(p, src);
    this.hideButtons();
    U.log(`${CAR_ICON} ${p.name} fires up the <b>${src}</b> — straight for <b>${dest.name}</b>!`, "good");
    const busted = this.carBustCells(from, destIdx);
    if (busted.length) this.onCarBust(p, busted);
    this.state = "anim";
    if (this.cameraFollow) this.scene.flyToCell(destIdx, 34);
    await sleep(700);
    if (this.state === "over") return;
    const dist = Math.hypot(dest.x - this.cells[from].x, dest.z - this.cells[from].z);
    const speed = 1 / Math.min(2.4, Math.max(1.0, dist * 0.02));
    await new Promise(res => this.scene.animatePiece(p.id, [destIdx], speed, res));
    p.pos = destIdx;
    p._carUsed = true;
    this.scene.flashCell(destIdx, 0xd9a520);
    U.log(`${p.name} arrives at <b>${dest.name}</b> by ${src}.`);
    await sleep(400);
    if (this.state === "over") return;
    this.aiAfterMove();
  }

  afterMove() {
    const p = this.cur();
    const proceed = () => {
      const other = this.players.find(q => q.alive && q.id !== p.id && q.pos === p.pos);
      if (other) { this.ambushUI(other); return; }
      this.encounterPhase();
    };
    const bo = this.bridgeOption(p);
    if (bo) {
      const body = U.el("div", { class: "setup-body", html: `
        <p>You are beside <b>${bo.label}</b> and you hold <b>MAP TO BRIDGE ${bo.id}</b> and the objective.</p>
        <p>Attempt the crossing now: draw an encounter, and if you survive with the map still in hand, you <b>cross and escape at the start of your next turn</b>.</p>` });
      U.modal("BRIDGE CROSSING", body, [
        U.el("button", { class: "btn gold", text: `ATTEMPT CROSSING — ${bo.label}`, onclick: () => {
          this.hideModal();
          this._bridgePending = bo;
          U.log(`${p.name} attempts to cross ${bo.label}!`, "warn");
          this.scene.flashCell(p.pos, 0xffb020);
          proceed();
        } }),
        U.el("button", { class: "btn ghost", text: "Not now", onclick: () => { this.hideModal(); proceed(); } }),
      ]);
      return;
    }
    proceed();
  }

  /* Does this player hold a car (or the Cabbie's cab)? The Duke needs one on
     top of a bridge map to make a crossing. */
  /* Lingering-relation key for an encounter: its faction tag, else its name. */
  encKey(card) { return card.faction || card.name || "?"; }
  /* Grudge penalty: fleeing a group makes future encounters with them harder. */
  grudgeBonus(p, card) { return p.grudges && p.grudges.has(this.encKey(card)) ? 1 : 0; }
  addAlly(p, card) { if (p.allies) p.allies.add(this.encKey(card)); }
  addGrudge(p, card) { if (p.grudges) p.grudges.add(this.encKey(card)); }

  hasCarCard(p) { return p.hand.some(c => c.group === "car" || c.special === "cabbie"); }
  /* May this character finish a bridge crossing right now? The Duke needs a car. */
  canCrossBridge(p) { return !p.char || p.char.key !== "duke" || this.hasCarCard(p); }

  bridgeOption(p) {
    if (!this.objectiveInHand(p)) return null;
    // The Duke needs a car (or the Cabbie's cab) AND a bridge map to cross.
    if (!this.canCrossBridge(p)) return null;
    for (const b of BRIDGES) {
      if (!this.hasCard(p, c => c.group === "map" && c.bridge === b.id)) continue;
      const appIdx = b.approach;
      if (appIdx === undefined) continue;
      if (p.pos === appIdx || this.board.neighbors[appIdx].includes(p.pos)) return b;
    }
    return null;
  }

  /* ================= AMBUSH ================= */
  ambushUI(victim) {
    const p = this.cur();
    this.state = "ambush";
    const obj = this.objectiveInHand(victim);
    const body = U.el("div", { class: "setup-body", html:
      `<p>You and <b style="color:${victim.css}">${victim.name}</b> end in the same space. You may attempt to <b>AMBUSH</b> them and take two of their cards.</p>
       ${obj ? `<p><b style="color:#ffd98b">${victim.name} is carrying ${obj.name}!</b> Win this ambush and <b>${obj.name}</b> changes hands — the opportunity to claim it is right here.</p>` : ""}
       <p class="dim">Roll 1-3: not found, no combat. Roll 4-6: both roll 1d6 + weapon + befriended cards; higher wins. Ties are rolled again. The loser moves one space away.</p>` });
    U.modal("AMBUSH?", body, [
      U.el("button", { class: "btn gold", text: "Attempt ambush", onclick: () => { this.hideModal(); this.doAmbush(victim); } }),
      U.el("button", { class: "btn ghost", text: "Back off", onclick: () => { this.hideModal(); this.encounterPhase(); } }),
    ]);
  }

  pickCombatCards(player, role) {
    const weapons = player.hand.filter(c => c.group === "weapon");
    const befriended = player.hand.filter(c => c.befriended);
    if (player.ai) {
      // computer: best weapon + every befriended card, no UI
      const chosenW = weapons.length ? weapons.reduce((a, b) => (b.weapon > a.weapon ? b : a)) : null;
      return sleep(700).then(() => ({
        weapon: chosenW, befriended: [...befriended],
        total: (chosenW ? chosenW.weapon : 0) + befriended.length, player,
      }));
    }
    return new Promise(res => {
      const body = U.el("div", { class: "setup-body", html: `<p><b>${player.name}</b> (${role}) — choose up to <b>one weapon</b> and any <b>befriended cards</b>:</p>` });
      const rowW = U.el("div", { class: "pick-row" });
      const rowB = U.el("div", { class: "pick-row" });
      const bonusLine = U.el("div", { class: "dim" });
      body.appendChild(rowW);
      body.appendChild(rowB);
      body.appendChild(bonusLine);
      let chosenW = null;
      const chosenB = new Set();
      const total = () => (chosenW ? chosenW.weapon : 0) + chosenB.size;
      const render = () => {
        rowW.innerHTML = "";
        const noW = U.el("button", { class: "pick-card sm" + (!chosenW ? " sel" : ""), html: `<div class="pick-name">NO WEAPON</div>` });
        noW.addEventListener("click", () => { chosenW = null; render(); });
        rowW.appendChild(noW);
        weapons.forEach(w => {
          const b = U.el("button", { class: "pick-card sm" + (chosenW === w ? " sel" : ""), html: `<div class="pick-name">${w.name}</div><div class="pick-flavor">+${w.weapon}${w.consumable ? " · ONE USE" : ""}</div>` });
          b.addEventListener("click", () => { chosenW = w; render(); });
          rowW.appendChild(b);
        });
        rowB.innerHTML = "";
        if (!befriended.length) rowB.appendChild(U.el("div", { class: "dim", text: "(no befriended cards)" }));
        befriended.forEach(b => {
          const on = chosenB.has(b);
          const btn = U.el("button", { class: "pick-card sm" + (on ? " sel" : ""), html: `<div class="pick-name">${b.name}</div><div class="pick-flavor">BEFRIENDED +1</div>` });
          btn.addEventListener("click", () => { if (on) chosenB.delete(b); else chosenB.add(b); render(); });
          rowB.appendChild(btn);
        });
        bonusLine.textContent = `combat bonus: +${total()} — befriended cards used are lost`;
      };
      render();
      U.modal(`COMBAT — ${player.name}`, body, [
        U.el("button", { class: "btn gold", text: "ROLL DICE", onclick: () => {
          this.hideModal();
          res({ weapon: chosenW, befriended: [...chosenB], total: total(), player });
        } }),
      ]);
    });
  }

  async doAmbush(victim) {
    const p = this.cur();
    const d = 1 + Math.floor(Math.random() * 6);
    U.log(`${p.name} attempts to ambush ${victim.name} — rolls ${d}.`);
    if (d <= 3) {
      this.announce(`You do not find <b style="color:${victim.css}">${victim.name}</b>. No combat.`, "warn");
      return this.encounterPhase();
    }
    const atk = await this.pickCombatCards(p, "attacker");
    const def = await this.pickCombatCards(victim, "defender");
    let ra = 1 + Math.floor(Math.random() * 6) + atk.total;
    let rd = 1 + Math.floor(Math.random() * 6) + def.total;
    while (ra === rd) {
      U.log("Tie — both roll again.");
      ra = 1 + Math.floor(Math.random() * 6) + atk.total;
      rd = 1 + Math.floor(Math.random() * 6) + def.total;
    }
    U.log(`Ambush combat: ${p.name} <b>${ra}</b> · ${victim.name} <b>${rd}</b>.`);
    const winner = ra >= rd ? p : victim;
    const loser = ra >= rd ? victim : p;
    this.scene.flashCell(p.pos, ra >= rd ? 0x37ff9a : 0xff3333);
    // discard befriended cards used (either side)
    for (const side of [atk, def]) {
      for (const b of side.befriended) {
        const owner = side.player;
        owner.hand = owner.hand.filter(c => c !== b);
        this.discardEncounter(b);
      }
      if (side.weapon && side.weapon.consumable) {
        side.player.hand = side.player.hand.filter(c => c !== side.weapon);
        this.clueDiscard.push(side.weapon);
      }
    }
    U.log(`${winner.name} wins the ambush!`, "good");
    // STEAL THE OBJECTIVE: winning the ambush claims whatever the loser carries —
    // the President or the Tape changes hands on the spot (badges follow it).
    const stolen = loser.hand.filter(c => c.group === "president" || c.group === "tape");
    if (stolen.length) {
      loser.hand = loser.hand.filter(c => !stolen.includes(c));
      winner.hand.push(...stolen);
      for (const c of stolen) {
        this.specialAvail[c.group] = false;
        this.scene.setBadge(winner.id, true);
        this.scene.setBadge(loser.id, false);
      }
      U.log(`🎯 ${winner.name} strips <b>${stolen.map(c => c.name).join(" & ")}</b> from ${loser.name}!`, "good");
      this.announce(`<b style="color:${winner.css}">${winner.name}</b> claims <b>${stolen.map(c => c.name).join(" & ")}</b> from <b style="color:${loser.css}">${loser.name}</b>!`, "warn");
      this.eliminateIfEmpty(loser);
      this.playerPanel(winner);
      this.playerPanel(loser);
    }
    // loser moves one space away
    const { neighbors } = this.board;
    const opts = neighbors[loser.pos].filter(n => n !== loser.pos);
    if (opts.length) {
      const wpos = this.cells[winner.pos];
      opts.sort((a, b) => {
        const da = Math.hypot(this.cells[a].x - wpos.x, this.cells[a].z - wpos.z);
        const db = Math.hypot(this.cells[b].x - wpos.x, this.cells[b].z - wpos.z);
        return db - da;
      });
      const away = opts[0];
      loser.pos = away;
      this.scene.animatePiece(loser.id, [away], 6, null);
      U.log(`${loser.name} slips away to ${this.cells[away].name || "a nearby block"}.`, "warn");
    }
    // winner takes two cards
    this.takeCardsUI(winner, loser, 2, () => {
      this.playerPanel(winner);
      this.playerPanel(loser);
      // If the ambush left the player whose turn it is cardless, they are out —
      // their turn ends here instead of running an encounter phase they can't fight.
      if (this.cur() && !this.cur().alive) return this.endTurn();
      this.encounterPhase();
    });
  }

  takeCardsUI(taker, victim, count, done) {
    if (count <= 0 || victim.hand.length === 0) { done && done(); return; }
    const giveToTaker = (card) => {
      taker.hand.push(card);
      if (card.group === "president" || card.group === "tape") {
        this.specialAvail[card.group] = false;
        this.scene.setBadge(taker.id, true);
        this.scene.setBadge(victim.id, false); // the objective left the victim's hand — clear their stale badge
        U.log(`${taker.name} keeps ${card.name}! Now they must escape.`, "good");
      }
    };
    const grab = (card, after) => {
      victim.hand = victim.hand.filter(c => c !== card);
      this.eliminateIfEmpty(victim);
      if (taker.ai) {
        giveToTaker(card);
        this.maybeTrimHand(taker, () => after());
        return;
      }
      U.modal("TAKE CARD?", U.el("div", { class: "setup-body", html: `<p>${taker.name} takes <b>${card.name}</b>. Keep it, or discard it?</p>` }), [
        U.el("button", { class: "btn", text: "Keep (to hand)", onclick: () => {
          this.hideModal();
          giveToTaker(card);
          this.maybeTrimHand(taker, () => after());
        } }),
        U.el("button", { class: "btn ghost", text: "Discard", onclick: () => {
          this.hideModal();
          this.properPile(card);
          this.announce(`${taker.name} discards ${card.name}.`);
          after();
        } }),
      ]);
    };
    if (count >= victim.hand.length) {
      const all = [...victim.hand];
      victim.hand = [];
      this.eliminateIfEmpty(victim);
      if (taker.ai) {
        all.forEach(giveToTaker);
        U.log(`${taker.name} sweeps the table — <b>${all.length}</b> cards taken.`, "good");
        this.maybeTrimHand(taker, () => { done && done(); });
        return;
      }
      U.modal("AMBUSH LOOT", U.el("div", { class: "setup-body", html: `<p>${taker.name} sweeps the table — <b>${all.length}</b> cards taken.</p>` }), [
        U.el("button", { class: "btn gold", text: "Take cards one by one", onclick: () => {
          this.hideModal();
          const seq = () => {
            if (!all.length) { done && done(); return; }
            const card = all.pop();
            grab(card, seq);
          };
          seq();
        } }),
      ]);
      return;
    }
    if (taker.ai) {
      const best = [...victim.hand].sort((a, b) => this.cardValue(b) - this.cardValue(a))[0];
      U.log(`${taker.name} takes the <b>${best.name}</b>.`, "warn");
      grab(best, () => this.takeCardsUI(taker, victim, count - 1, done));
      return;
    }
    const body = U.el("div", { class: "setup-body", html: `<p><b>${taker.name}</b> takes <b>${count}</b> of <b style="color:${victim.css}">${victim.name}</b>'s cards. Click a card to take it:</p>` });
    const row = U.el("div", { class: "pick-row" });
    victim.hand.forEach(c => {
      const b = U.el("button", { class: "pick-card sm", html: `<div class="pick-name">${c.name}</div><div class="pick-flavor">${U.cardTag(c)}</div>` });
      b.addEventListener("click", () => { this.hideModal(); grab(c, () => this.takeCardsUI(taker, victim, count - 1, done)); });
      row.appendChild(b);
    });
    body.appendChild(row);
    U.modal("AMBUSH LOOT", body, [U.el("button", { class: "btn ghost", text: "Take the first card", onclick: () => { const c = victim.hand[0]; this.hideModal(); grab(c, () => this.takeCardsUI(taker, victim, count - 1, done)); } })]);
  }

  /* ================= ENCOUNTERS ================= */
  encounterPhase() {
    const p = this.cur();
    const c = this.cells[p.pos];
    this.state = "encounter";
    this.scene.setHighlights([]);
    this.hideButtons();

    const exchange = this.exchangeOffer(p, c);
    if (exchange) {
      if (p.ai) {
        p.hand = p.hand.filter(x => x !== exchange.a && x !== exchange.b);
        p.hand.push(exchange.card);
        this.specialAvail[exchange.card.group === "tape" ? "tape" : "president"] = false;
        this.scene.setBadge(p.id, true);
        this.scene.flashCell(p.pos, 0xffd97a);
        U.log(`${p.name} exchanges two clues for <b>${exchange.card.name}</b> at ${c.name}! They must now escape.`, "good");
        this.announce(`<b style="color:${p.css}">${p.name}</b> takes <b>${exchange.card.name}</b> — and must now escape!`, "good");
        this.playerPanel(p);
        this.endTurn();
        return;
      }
      const body = U.el("div", { class: "setup-body", html: `
        <p>You hold two clue cards that both name <b>${c.name}</b>.</p>
        <p>Exchange them here — <i>instead of drawing an encounter</i> — for <b>${exchange.card.name}</b>… then you must escape!</p>` });
      U.modal("EXCHANGE CLUES", body, [
        U.el("button", { class: "btn gold", text: "EXCHANGE — take " + exchange.card.name, onclick: () => {
          this.hideModal();
          p.hand = p.hand.filter(x => x !== exchange.a && x !== exchange.b);
          p.hand.push(exchange.card);
          this.specialAvail[exchange.card.group === "tape" ? "tape" : "president"] = false;
          this.scene.setBadge(p.id, true);
          this.scene.flashCell(p.pos, 0xffd97a);
          U.log(`${p.name} exchanges two clues for <b>${exchange.card.name}</b> at ${c.name}! They must now escape.`, "good");
          this.announce(`<b>${exchange.card.name}</b> is yours, ${p.name}. Now escape — Gulf Fire at your start, or a matching bridge map.`, "good");
          this.playerPanel(p);
          this.endTurn();
        } }),
        U.el("button", { class: "btn ghost", text: "Not yet — draw encounter", onclick: () => { this.hideModal(); this.drawEncounter(); } }),
      ]);
      return;
    }
    this.drawEncounter();
  }

  exchangeOffer(p, c) {
    if (!c.landmark) return null;
    // Claimability keys off who LIVES and carries what right now — not off the
    // specialAvail flags, which can stick false if an objective leaves a hand by
    // a path that forgets to release it (a stale flag used to lock the exchange
    // out forever). A dead or escaped rival never blocks the trade.
    const held = (group) => this.players.some(q => q.alive && this.objectiveInHand(q)?.group === group);
    const pcards = p.hand.filter(x => x.group === "president-clue" && x.locations.includes(c.name));
    const tcards = p.hand.filter(x => x.group === "tape-clue" && x.locations.includes(c.name));
    if (pcards.length >= 2 && !held("president"))
      return { a: pcards[0], b: pcards[1], card: this.deckSpecials.find(x => x.group === "president") };
    if (tcards.length >= 2 && !held("tape"))
      return { a: tcards[0], b: tcards[1], card: this.deckSpecials.find(x => x.group === "tape") };
    return null;
  }

  drawEncounter() {
    const p = this.cur();
    const c = this.cells[p.pos];
    // Location encounter: certain buildings have their own signature presence
    // (themed to the space). Ending a turn there triggers it — no deck draw.
    // A location may list several; one is picked at random.
    this._lastLocCard = null; // a deck draw this turn never marks a location win
    // Signature encounters this player has already won stay beaten — returning to
    // the location never repeats them for that player. If every signature
    // encounter here is beaten, the location falls through to the deck draw.
    const locList = (c.name && LOCATION_ENCOUNTERS[c.name]) ? LOCATION_ENCOUNTERS[c.name] : null;
    const pool = locList ? locList.filter(loc => !p.beaten.has(`${c.name}::${loc.name}`)) : null;
    if (pool && pool.length) {
      const loc = pool[Math.floor(Math.random() * pool.length)];
      const card = {
        type: "encounter", id: `loc-${c.name}-${loc.name}`, name: loc.name,
        avoid: loc.avoid, befriend: loc.befriend, combat: loc.combat, text: loc.text,
        colors: ["R", "W", "G"], ephemeral: true, location: c.name,
        _owner: p, _locKey: `${c.name}::${loc.name}`,
      };
      this._lastLocCard = card;
      U.log(`The <b>${c.name}</b> is held by <b>${loc.name}</b>.`);
      if (p.ai) { this.aiResolveEncounter(p, card); return; }
      this.showEncounterChoice(card);
      return;
    }
    if (this.encounterDeck.length === 0) {
      this.encounterDeck = shuffle(this.encounterDiscard.filter(c => c !== this.endsCard));
      this.encounterDiscard = [];
      const mid = Math.floor(this.encounterDeck.length / 2);
      this.encounterDeck.splice(mid, 0, this.endsCard);
      U.log("The encounter deck is reshuffled — and a card is inserted into its bottom half…", "warn");
    }
    let card = this.encounterDeck.pop();
    // Defensive: a non-encounter card (clue / equipment) must never be played as an
    // encounter — it has no colors/avoid/combat stats. Return it to its proper pile
    // and draw a real encounter instead.
    let guard = 0;
    while (card && card.type !== "encounter" && card.group !== "ends" && guard++ < 8) {
      U.log(`A stray <b>${card.name}</b> was in the encounter deck — returning it to the correct pile.`, "warn");
      this.properPile(card);
      card = this.encounterDeck.pop();
    }
    if (!card) {
      // Deck fully exhausted (shouldn't happen, but never crash the turn).
      U.log("The encounter deck is empty — no encounter this turn.", "warn");
      this.afterEncounter(false);
      return;
    }
    this.clockBurnEncounter(); // a card left the deck — its slice of the day is gone
    // Lingering relations: an ALLY of this group opens the door for free —
    // befriended factions remember you and let you pass.
    if (p.allies && p.allies.has(this.encKey(card)) && card.type === "encounter") {
      this.discardEncounter(card);
      U.log(`🤝 An ally of the <b>${this.encKey(card)}</b> vouches for ${p.name} — the <b>${card.name}</b> stands down.`, "good");
      this.announce(`🤝 <b>${p.name}</b>'s ally opens the door — <b>${card.name}</b> stands down.`, "good");
      this.afterEncounter(false, "win");
      return;
    }
    // Player-character encounters (BRAIN / CABBIE / THE DUKE) only happen
    // where that character's piece actually stands — and never against
    // themselves. Anywhere else the card fizzles, like a color mismatch.
    const fizzle = this.characterFizzle(p, card);
    if (fizzle) {
      this.discardEncounter(card);
      U.log(fizzle.log);
      this.announce(fizzle.announce);
      this.afterEncounter(false);
      return;
    }
    if (p.ai) { this.aiResolveEncounter(p, card); return; }
    if (card.group === "ends") {
      U.modal("SPECIAL CARD", U.cardEl(card, {}), [
        U.el("button", { class: "btn gold", text: "Three turns. Make them count.", onclick: () => {
          this.hideModal();
          this.endsIn = 3;
          this._endsGrace = true;
          this.clockDeadline();
          Music.startEndgame();
          this.updateEndsBadge();
          U.$("#ends-badge").classList.remove("hidden");
          this.encounterDiscard.push(card);
          U.log(`⏱ GAME ENDS IN 3 TURNS — the clock is running!`, "warn");
          this.afterEncounter(false);
        } }),
      ]);
      return;
    }
    if (card.special === "accident") {
      const taker = this.nextAlive(p.id) || p;
      const n = card.cards || 1;
      U.modal("ACCIDENT!", U.cardEl(card, {}), [
        U.el("button", { class: "btn gold", text: `${n} card${n === 1 ? "" : "s"} lost…`, onclick: () => {
          this.hideModal();
          this.encounterDiscard.push(card);
          U.log(`<b>ACCIDENT!</b> ${taker.name} draws ${n} card${n === 1 ? "" : "s"} from ${p.name}'s hand and discards ${n === 1 ? "it" : "them"}.`, "bad");
          this.loseCards(p, n, () => this.afterEncounter(true, "loss"));
        } }),
      ]);
      return;
    }
    if (card.special === "drunk") {
      U.modal("ENCOUNTER — THE DRUNK", U.cardEl(card, {}), [
        U.el("button", { class: "btn gold", text: "Ugh. One turn lost.", onclick: () => {
          this.hideModal();
          this.encounterDiscard.push(card);
          p.drunk = true;
          U.log(`${p.name} meets a drunk and loses the next turn.`, "warn");
          this.afterEncounter(true, "loss");
        } }),
      ]);
      return;
    }
    // Some encounters never touch certain characters (e.g. the guards'
    // helicopters ignore Snake Plissken — he works for the prison).
    if (card.notFor && p.char && p.char.key === card.notFor) {
      this.encounterDiscard.push(card);
      U.log(`A <b>${card.name}</b> sweeps the block — the guards know <b>${p.char.name}</b> is on their side. No incident.`, "good");
      this.announce(`The <b>${card.name}</b> waves you through — you work for the guards.`, "good");
      this.afterEncounter(false);
      return;
    }
    if (c.type !== "O" && !card.colors.includes(c.type)) {
      this.encounterDiscard.push(card);
      const cname = c.type === "R" ? "red" : c.type === "W" ? "white" : "green";
      U.log(`Encounter <b>${card.name}</b> — its colors don't match these ${cname} streets. Discarded.`);
      this.announce(`The <b>${card.name}</b> lurks, but not on these streets. Discarded.`);
      this.afterEncounter(false);
      return;
    }
    this.showEncounterChoice(card);
  }

  /* A player-character encounter card (BRAIN / CABBIE / THE DUKE) is only
     real where that character's piece is standing. If the character is on
     another block, out of the game, not in this game at all, or is the
     drawer themself, the card fizzles — like a color mismatch. Returns
     { log, announce } for the fizzle, or null when the encounter proceeds. */
  characterFizzle(p, card) {
    if (!card.character) return null;
    const q = this.players.find(pl => pl.char && pl.char.key === card.character);
    if (q === p)
      return { log: `Encounter <b>${card.name}</b> — that's ${p.name} themself. No self-encounter. Discarded.`,
               announce: `The <b>${card.name}</b> card fizzles — ${p.name} can't encounter themselves.` };
    if (!q)
      return { log: `Encounter <b>${card.name}</b> — that character isn't in this game. Discarded.`,
               announce: `The <b>${card.name}</b> isn't in this game — no encounter.` };
    if (!q.alive)
      return { log: `Encounter <b>${card.name}</b> — ${q.name} is out of the game. Discarded.`,
               announce: `<b>${q.name}</b> is out of the game — no encounter.` };
    if (q.pos !== p.pos)
      return { log: `Encounter <b>${card.name}</b> — ${q.name} is on another block. Discarded.`,
               announce: `The <b>${card.name}</b> is somewhere else on the island — no encounter.` };
    return null;
  }

  /* AVOID / BEFRIEND / FIGHT choice for a standard (non-special) encounter card. */
  showEncounterChoice(card) {
    const p = this.cur();
    const avoidOk = card.avoid !== null && card.avoid !== undefined;
    const befOk = card.befriend !== null && card.befriend !== undefined;
    const buttons = [];
    const gb = this.grudgeBonus(p, card);
    if (avoidOk) buttons.push(U.el("button", { class: "btn", text: `AVOID (roll > ${card.avoid + gb})${this.hasCard(p, x => x.group === "flare") ? " · FLARE +2" : ""}`, onclick: () => { this.hideModal(); this.tryAvoid(card); } }));
    if (befOk) buttons.push(U.el("button", { class: "btn", text: typeof card.befriend === "string" ? "BEFRIEND (special)" : `BEFRIEND (roll > ${card.befriend})`, onclick: () => { this.hideModal(); this.tryBefriend(card); } }));
    buttons.push(U.el("button", { class: "btn gold", text: `FIGHT (beat ${card.combat + gb})${gb ? " · GRUDGED +1" : ""}`, onclick: () => { this.hideModal(); this.tryFight(card, gb); } }));
    const locName = this.encounterLocName();
    U.modal(`ENCOUNTER — ${card.name}`, this.encounterBody(card, locName), buttons);
    if (locName) {
      // location nameplate at the top-left of the window, above the title
      const box = U.$("#modal-root .modal-box");
      if (box) box.insertBefore(U.el("div", { class: "enc-locname", text: locName }), box.firstChild);
    }
  }

  /* The board location name under the player's piece, or null on street tiles. */
  encounterLocName() {
    const cur = this.cur();
    const cell = cur ? this.cells[cur.pos] : null;
    return cell && cell.name ? cell.name : null;
  }

  /* Encounter modal body: the card on the left, artwork column on the right —
     the location render (orange tiles only, title-screen left+bottom fade) and,
     below it and much smaller, the character art slightly overlapping it.
     Missing art simply never shows (the img removes itself on a 404). */
  encounterBody(card, locName) {
    const body = U.el("div", { class: "enc-body" });
    body.appendChild(U.cardEl(card, {}));
    const media = U.el("div", { class: "enc-media" });
    const loc = locName ? locationArt(locName) : null;
    // the character art tucks up under the location render ONLY when one exists;
    // with no location art the negative margin would ride up over the modal title
    if (loc) media.classList.add("has-loc");
    if (loc) {
      const img = U.el("img", { class: "enc-loc", src: loc, alt: locName || "" });
      img.addEventListener("error", () => img.remove());
      media.appendChild(U.el("div", { class: "enc-loc-x" }, [U.el("div", { class: "enc-loc-y" }, [img])]));
    }
    const chr = characterArt(card.name);
    if (chr) {
      const img = U.el("img", { class: "enc-char", src: chr, alt: card.name || "" });
      img.addEventListener("error", () => img.remove());
      media.appendChild(img);
    }
    body.appendChild(media);
    return body;
  }

  tryAvoid(card) {
    const p = this.cur();
    const flare = p.hand.find(c => c.group === "flare");
    const gb = this.grudgeBonus(p, card);
    const body = U.el("div", { class: "setup-body", html: `<p>Avoid the <b>${card.name}</b>: roll 1d6 higher than <b>${card.avoid + gb}</b>${gb ? ' <span class="dim">(grudged +1)</span>' : ''}.</p>${flare ? '<p class="dim">You may use your FLARE GUN (+2) — once, then it is discarded.</p>' : ""}` });
    const btns = [
      U.el("button", { class: "btn gold", text: flare ? "AVOID WITH FLARE (+2)" : "AVOID", onclick: () => { this.hideModal(); this.doAvoid(card, !!flare, this.grudgeBonus(p, card)); } }),
      U.el("button", { class: "btn ghost", text: "FIGHT instead", onclick: () => { this.hideModal(); this.tryFight(card, this.grudgeBonus(p, card)); } }),
    ];
    U.modal("AVOID", body, btns);
  }

  doAvoid(card, useFlare, avoidBonus = 0) {
    const p = this.cur();
    const bonus = useFlare ? 2 : 0;
    if (useFlare) {
      const flare = p.hand.find(c => c.group === "flare");
      p.hand = p.hand.filter(c => c !== flare);
      this.clueDiscard.push(flare);
      U.log(`${p.name} fires the flare gun — +2 to avoid.`);
    }
    const d = 1 + Math.floor(Math.random() * 6);
    U.log(`${p.name} avoids: rolls ${d}${bonus ? " +2" : ""} = ${d + bonus} (need > ${card.avoid + avoidBonus}).`);
    if (d + bonus > card.avoid + avoidBonus) {
      this.discardEncounter(card);
      this.addGrudge(p, card);
      U.log(`🩸 You slip past — but <b>${this.encKey(card)}</b> remembers you ran; future encounters with them run harder.`, "warn");
      this.announce(`You slip past the <b>${card.name}</b>${useFlare ? " — the flare dazzles them" : ""}!`, "good");
      this.playerPanel(p);
      this.afterEncounter(false, "win");
    } else {
      this.announce(`Avoid failed — the <b>${card.name}</b> attacks! (+1 to combat)`, "bad");
      this.tryFight(card, 1);
    }
  }

  tryBefriend(card) {
    const p = this.cur();
    if (card.special === "duke") {
      const w = p.hand.find(c => c.name === "MAC-10" || c.name === "PISTOL");
      if (!w) {
        U.modal("THE DUKE", U.el("div", { class: "setup-body", html: "<p>The Duke sneers. To befriend him you must first <b>offer a MAC-10 or Pistol</b>… and you carry neither.</p>" }), [
          U.el("button", { class: "btn gold", text: "Fight instead", onclick: () => { this.hideModal(); this.tryFight(card, 1); } }),
        ]);
        return;
      }
      U.modal("THE DUKE", U.el("div", { class: "setup-body", html: `<p>The Duke extends his hand — palm up. Offer him the <b>${w.name}</b>, then roll <b>4 or greater</b> to befriend.</p>` }), [
        U.el("button", { class: "btn gold", text: `Offer the ${w.name}`, onclick: () => {
          this.hideModal();
          p.hand = p.hand.filter(c => c !== w);
          this.clueDiscard.push(w);
          const d = 1 + Math.floor(Math.random() * 6);
          U.log(`${p.name} offers the ${w.name} and rolls ${d} (need 4+).`);
          if (d >= 4) this.befriendSuccess(card);
          else { U.log("The Duke laughs. Forced fight (+1)."); this.tryFight(card, 1); }
        } }),
        U.el("button", { class: "btn ghost", text: "Keep your weapon — FIGHT", onclick: () => { this.hideModal(); this.tryFight(card, 1); } }),
      ]);
      return;
    }
    const d = 1 + Math.floor(Math.random() * 6);
    U.log(`${p.name} befriends: rolls ${d} (need > ${card.befriend}).`);
    if (d > card.befriend) this.befriendSuccess(card);
    else { U.log("Befriend failed. Forced fight (+1)."); this.tryFight(card, 1); }
  }

  befriendSuccess(card) {
    const p = this.cur();
    const c = { ...card, id: card.id + "-b" + Math.random().toString(36).slice(2), befriended: true };
    p.hand.push(c);
    this.discardEncounter(card);
    this.addAlly(p, card);
    if (card.special === "brain") this.brainBonus++;
    U.log(`${p.name} befriends the <b>${card.name}</b> — held in hand for later use; the <b>${this.encKey(card)}</b> will remember it.`, "good");
    this.announce(`<b>${p.name}</b> befriends the <b>${card.name}</b> (+1 combat).${card.special === "brain" ? " Brain whispers: draw one extra clue." : ""}`, "good");
    this.playerPanel(p);
    this.afterEncounter(false, "win");
  }

  tryFight(card, cvBonus) {
    const p = this.cur();
    const cv = card.combat + cvBonus;
    const weapons = p.hand.filter(c => c.group === "weapon");
    const befriended = p.hand.filter(c => c.befriended);
    const body = U.el("div", { class: "setup-body", html:
      `<p><b>${p.name}</b> fights the <b>${card.name}</b>. Combat value to beat: <b>${cv}</b>.</p>
       <p class="dim">Choose one weapon and any befriended cards. Roll 1d6 + weapon + befriended.</p>` });
    const rowW = U.el("div", { class: "pick-row" });
    const rowB = U.el("div", { class: "pick-row" });
    const bonusLine = U.el("div", { class: "dim" });
    body.appendChild(rowW);
    body.appendChild(rowB);
    body.appendChild(bonusLine);
    let chosenW = null;
    const chosenB = new Set();
    const render = () => {
      rowW.innerHTML = "";
      const noW = U.el("button", { class: "pick-card sm" + (!chosenW ? " sel" : ""), html: `<div class="pick-name">NO WEAPON</div>` });
      noW.addEventListener("click", () => { chosenW = null; render(); });
      rowW.appendChild(noW);
      weapons.forEach(w => {
        const b = U.el("button", { class: "pick-card sm" + (chosenW === w ? " sel" : ""), html: `<div class="pick-name">${w.name}</div><div class="pick-flavor">+${w.weapon}${w.consumable ? " · ONE USE" : ""}</div>` });
        b.addEventListener("click", () => { chosenW = w; render(); });
        rowW.appendChild(b);
      });
      rowB.innerHTML = "";
      if (!befriended.length) rowB.appendChild(U.el("div", { class: "dim", text: "(no befriended cards)" }));
      befriended.forEach(b => {
        const on = chosenB.has(b);
        const btn = U.el("button", { class: "pick-card sm" + (on ? " sel" : ""), html: `<div class="pick-name">${b.name}</div><div class="pick-flavor">BEFRIENDED +1</div>` });
        btn.addEventListener("click", () => { if (on) chosenB.delete(b); else chosenB.add(b); render(); });
        rowB.appendChild(btn);
      });
      bonusLine.textContent = `combat bonus: +${(chosenW ? chosenW.weapon : 0) + chosenB.size} — befriended cards used are lost`;
    };
    render();
    U.modal("FIGHT", body, [
      U.el("button", { class: "btn gold big", text: "TAKE SHOT — 3 SECONDS TO FIRE", onclick: () => {
        this.hideModal();
        this.startTargetShot(p, card, cv, chosenW, [...chosenB]);
      } }),
    ]);
  }

  /* Shared fight settlement: shot damage + weapon + befriended cards vs the
     combat value. autoWin = head bullseye — the encounter is won outright. */
  settleFight(p, card, cv, chosenW, chosenB, rollValue, rollDesc, autoWin = false) {
    const bonus = (chosenW ? chosenW.weapon : 0) + chosenB.length;
    const total = rollValue + bonus;
    if (autoWin) U.log(`${p.name} takes the shot… <b>HEAD — BULLSEYE!</b> Automatic win.`, "good");
    else U.log(`${p.name} takes the shot: ${rollDesc} + ${bonus} = <b>${total}</b> vs ${cv}.`);
    if (chosenW && chosenW.consumable) { p.hand = p.hand.filter(c => c !== chosenW); this.clueDiscard.push(chosenW); }
    for (const b of chosenB) { p.hand = p.hand.filter(c => c !== b); this.discardEncounter(b); }
    const win = autoWin || total > cv;
    this.scene.flashCell(p.pos, win ? 0x37ff9a : 0xff3333);
    if (win) {
      this.discardEncounter(card);
      U.log(`${p.name} DEFEATS the ${card.name}!`, "good");
      this.announce(p.ai
        ? `<b style="color:${p.css}">${p.name}</b> defeats the <b>${card.name}</b>.`
        : `The <b>${card.name}</b> is defeated!`, "good");
      this.playerPanel(p);
      this.afterEncounter(false, "win");
    } else {
      U.log(`${p.name} LOSES the fight!`, "bad");
      this.announce(p.ai
        ? `<b style="color:${p.css}">${p.name}</b> loses the fight with the <b>${card.name}</b>…`
        : `You lose the fight with the <b>${card.name}</b>. The player to your right takes a card…`, "bad");
      this.fightLoss(p);
    }
  }

  /* ================= FIGHT — TARGET MINI-GAME =================
     A red marker jitters around the silhouette; the player has 3 seconds to
     fire (FIRE button or click on the target). Where the marker lands is the
     damage: head = automatic win · body X +6 · 9 +5 · 8 +4 · 7 +3. Letting the
     clock run out is a miss. Geometry must match assets/target.svg
     (head c=(200,100) r≤70, body c=(200,375), bands 22/61/101/150). */
  startTargetShot(p, card, cv, chosenW, chosenB) {
    const HEAD = { x: 200, y: 100, r: 70 };
    const BODY = { x: 200, y: 375, r: 150 };
    const BANDS = [ { r: 22, zone: "body X", dmg: 6 }, { r: 61, zone: "body 9", dmg: 5 }, { r: 101, zone: "body 8", dmg: 4 }, { r: 150, zone: "body 7", dmg: 3 } ];
    const DOT = 13, DURATION = 3000;
    const bonus = (chosenW ? chosenW.weapon : 0) + chosenB.length;

    const body = U.el("div", { class: "setup-body fight-body", html: `
      <p><b>${p.name}</b> vs <b>${card.name}</b> — combat value <b>${cv}</b>${chosenW ? ` · weapon <b>${chosenW.name} (+${chosenW.weapon})</b>` : ""}${chosenB.length ? ` · befriended +${chosenB.length}` : ""}.</p>
      <p class="dim">The red marker is live — you have <b>3 seconds</b> to fire (FIRE button or click the target). Where it lands is your damage: <b>head = automatic win</b> · body X +6 · 9 +5 · 8 +4 · 7 +3, plus your bonuses. Hesitate until the clock runs out and the shot is lost.</p>` });
    const wrap = U.el("div", { class: "target-wrap" });
    const timerEl = U.el("div", { class: "target-timer", text: (DURATION / 1000).toFixed(1) });
    const bar = U.el("div", { class: "target-bar" });
    const track = U.el("div", { class: "target-bartrack" });
    track.appendChild(bar);
    const timerrow = U.el("div", { class: "target-timerrow" });
    timerrow.appendChild(timerEl);
    timerrow.appendChild(track);
    const resultEl = U.el("div", { class: "target-result", text: "WAIT FOR IT… FIRE WHEN IT'S IN A GOOD SPOT" });
    body.appendChild(wrap);
    body.appendChild(timerrow);
    body.appendChild(resultEl);

    const btn = U.el("button", { class: "btn gold big", text: "FIRE" });
    U.modal("FIGHT — TAKE AIM", body, [btn]);

    // Random landing points, weighted exactly like the target's areas:
    // ~18% of all landings are on the head (automatic win). The marker always
    // stays inside one scoring circle — it glides within a zone and teleports
    // when switching zones — so every possible landing is a defined band.
    const inHead = (HEAD.r * HEAD.r) / (HEAD.r * HEAD.r + BODY.r * BODY.r);
    const randIn = (c) => {
      const a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(Math.random()) * (c.r - DOT - 2);
      return { x: c.x + Math.cos(a) * rr, y: c.y + Math.sin(a) * rr };
    };
    let curZone = Math.random() < inHead ? HEAD : BODY;
    let dot = null, pos = randIn(curZone), dest = randIn(curZone), nextPick = 0, raf = null, fired = false;

    const finish = (timedOut) => {
      if (fired) return;
      fired = true;
      if (raf) cancelAnimationFrame(raf);
      let zone = null, dmg = 0, win = false;
      if (timedOut) zone = "miss";
      else {
        const dh = Math.hypot(pos.x - HEAD.x, pos.y - HEAD.y);
        const db = Math.hypot(pos.x - BODY.x, pos.y - BODY.y);
        if (dh <= HEAD.r) { zone = "head"; win = true; }
        else for (const b of BANDS) if (db <= b.r) { zone = b.zone; dmg = b.dmg; break; }
      }
      if (!zone) zone = "graze"; // defensive: a landing between zones scores nothing
      if (dot) { // bullet hole where the shot landed
        const m = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        m.setAttribute("cx", pos.x); m.setAttribute("cy", pos.y); m.setAttribute("r", "4.5");
        m.setAttribute("fill", "#0b0e14"); m.setAttribute("stroke", "#ffffff"); m.setAttribute("stroke-width", "2");
        dot.parentNode.appendChild(m);
      }
      if (win) { resultEl.className = "target-result win"; resultEl.textContent = "HEAD — BULLSEYE! AUTOMATIC WIN"; }
      else if (zone === "miss") { resultEl.className = "target-result miss"; resultEl.textContent = "TIME UP — YOU HESITATED. THE SHOT IS LOST."; }
      else if (zone === "graze") { resultEl.className = "target-result miss"; resultEl.textContent = "GRAZED WIDE — NO DAMAGE."; }
      else { resultEl.className = "target-result hit"; resultEl.textContent = `HIT — ${zone.toUpperCase()} · +${dmg} DAMAGE${bonus ? ` (+${bonus} BONUS)` : ""}`; }
      btn.removeEventListener("click", fire);
      btn.textContent = "CONTINUE";
      btn.onclick = () => {
        this.hideModal();
        if (win) this.settleFight(p, card, cv, chosenW, chosenB, 0, "head bullseye", true);
        else if (zone === "miss") this.settleFight(p, card, cv, chosenW, chosenB, 0, "missed — no damage");
        else if (zone === "graze") this.settleFight(p, card, cv, chosenW, chosenB, 0, "grazed wide — no damage");
        else this.settleFight(p, card, cv, chosenW, chosenB, dmg, `hits ${zone} (+${dmg})`);
      };
    };
    const fire = () => finish(false);
    btn.addEventListener("click", fire);

    fetch("assets/target.svg")
      .then(r => { if (!r.ok) throw new Error(`target.svg ${r.status}`); return r.text(); })
      .then(svgText => {
        wrap.innerHTML = svgText;
        const svg = wrap.querySelector("svg");
        if (!svg) throw new Error("no svg element");
        dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        dot.setAttribute("class", "target-dot");
        dot.setAttribute("r", String(DOT));
        dot.setAttribute("fill", "#ff2a1f");
        svg.appendChild(dot);
        dot.setAttribute("cx", pos.x); dot.setAttribute("cy", pos.y);
        svg.addEventListener("click", fire);
        const start = performance.now();
        const tick = (now) => {
          if (fired) return;
          if (now >= nextPick) {
            const want = Math.random() < inHead ? HEAD : BODY; // zone weighted by area (~18% head)
            if (want !== curZone) { curZone = want; pos = randIn(want); } // teleport on zone change
            dest = randIn(curZone);
            nextPick = now + 260 + Math.random() * 340;
          }
          pos.x += (dest.x - pos.x) * 0.22;
          pos.y += (dest.y - pos.y) * 0.22;
          dot.setAttribute("cx", pos.x); dot.setAttribute("cy", pos.y);
          const left = Math.max(0, DURATION - (now - start));
          timerEl.textContent = (left / 1000).toFixed(1);
          timerEl.classList.toggle("low", left < 1000);
          bar.style.width = `${(left / DURATION) * 100}%`;
          if (left <= 0) { finish(true); return; }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      })
      .catch(() => {
        // Target asset unavailable (e.g. opened outside the local server):
        // fall back to the old straight die roll so a fight can still resolve.
        U.log("Target failed to load — falling back to a straight 1d6 roll.", "warn");
        const d = d6();
        this.hideModal();
        this.settleFight(p, card, cv, chosenW, chosenB, d, `dice ${d}`);
      });
  }

  fightLoss(p) {
    const taker = this.nextAlive(p.id);
    if (taker && p.hand.length > 0) {
      const taken = p.hand[Math.floor(Math.random() * p.hand.length)];
      p.hand = p.hand.filter(c => c !== taken);
      if (taken.group === "president" || taken.group === "tape") {
        // Objective is out of play again — must be found through clues.
        this.scene.setBadge(p.id, false);
        this.properPile(taken);
        U.log(`${taken.name} is removed from play — it must be found again through clues.`, "bad");
      } else if (taken.type === "equipment") {
        // Equipment goes to the Clue pile, not the taker's hand.
        this.properPile(taken);
        U.log(`${taker.name} takes the ${taken.name} (Equipment goes on the Clue pile).`, "warn");
      } else {
        // Everything else is actually taken into the taker's hand.
        U.log(`${taker.name} takes the ${taken.name} from ${p.name}'s hand.`, "warn");
        taker.hand.push(taken);
      }
      this.eliminateIfEmpty(p);
      this.playerPanel(p);
      this.maybeTrimHand(taker, () => this.afterEncounter(true, "loss"));
      return;
    }
    this.eliminateIfEmpty(p);
    this.afterEncounter(true, "loss");
  }

  loseCards(p, n, done) {
    const need = Math.min(n, p.hand.length);
    if (need === 0) { done(); return; }
    const body = U.el("div", { class: "setup-body", html: `<p><b>${p.name}</b> loses <b>${need}</b> card${need === 1 ? "" : "s"} in the accident. Click the card${need === 1 ? "" : "s"} that ${need === 1 ? "is" : "are"} lost:</p>` });
    const row = U.el("div", { class: "pick-row" });
    body.appendChild(row);
    const lost = new Set();
    const render = () => {
      row.innerHTML = "";
      p.hand.forEach(c => {
        const on = lost.has(c);
        const b = U.el("button", { class: "pick-card sm" + (on ? " sel" : ""), html: `<div class="pick-name">${c.name}</div><div class="pick-flavor">${U.cardTag(c)}</div>` });
        b.addEventListener("click", () => {
          if (on) lost.delete(c);
          else if (lost.size < need) lost.add(c);
          render();
        });
        row.appendChild(b);
      });
    };
    render();
    U.modal("ACCIDENT — CHOOSE LOST CARDS", body, [
      U.el("button", { class: "btn gold", text: `Confirm loss (${lost.size}/${need})`, onclick: () => {
        if (lost.size < need) return;
        this.hideModal();
        for (const c of lost) {
          p.hand = p.hand.filter(x => x !== c);
          this.properPile(c);
          if (c.group === "president" || c.group === "tape") { this.specialAvail[c.group] = true; this.scene.setBadge(p.id, false); }
        }
        U.log(`${p.name} loses: ${[...lost].map(c => c.name).join(", ")}.`, "bad");
        this.eliminateIfEmpty(p);
        this.playerPanel(p);
        done();
      } }),
    ]);
  }

  /* Send an encountered card back to the discard pile — unless it's an ephemeral
     location encounter (those belong to the building, never the deck). */
  discardEncounter(card) {
    if (card && card.ephemeral) return;
    this.encounterDiscard.push(card);
  }

  properPile(card) {
    if (card && card.ephemeral) return; // location encounters never enter any pile
    if (card.type === "equipment") { this.cluePile.push(card); return; }
    if (card.group === "president" || card.group === "tape") { this.specialAvail[card.group] = true; return; }
    if (card.type === "clue") { this.clueDiscard.push(card); return; }
    this.encounterDiscard.push(card);
  }

  /* "No cards left → you're out" — the one elimination rule, enforced
     everywhere a hand can be emptied: fight loss (fightLoss), ambush loot
     (takeCardsUI) and the accident card (loseCards / loseCardsAuto). */
  eliminateIfEmpty(p) {
    if (!p || !p.alive || p.hand.length > 0) return;
    p.alive = false;
    this.scene.setBadge(p.id, false);
    this.scene.setPieceOut(p.id); // cross the name plate out on the 3D board
    U.log(`${p.name} has no cards left — OUT OF THE GAME.`, "bad");
    this.playerPanel(p);
  }

  /* ================= CLUES & END OF TURN ================= */

  /* Big finisher for an ended encounter: a strong red/green flash on the
     board where it happened, "ENCOUNTER LOST / WON" text fading in and out
     over the spot for a few seconds, plus a thud (loss) or ding (win).
     The sound is skipped for CPU encounters so a human player can tell
     their own results apart (hot-seat players are all human — everyone hears).
     screenStamp chooses where a human player's WIN stamp goes: 2D at the top
     of the screen (only when a dispense modal is about to open and would
     cover the board), or pinned over the player's spot on the board. */
  encounterFinale(outcome, screenStamp = true) {
    const p = this.cur();
    this.fx.finale(p.pos, outcome, !p.ai, !p.ai && outcome === "win" && screenStamp);
  }

  afterEncounter(cardLost, outcome) {
    const p = this.cur();
    const c = this.cells[p.pos];
    // A human win that is followed by the collect-clues modal keeps the stamp
    // at the top of the screen (the modal box would hide a board-pinned
    // banner); a win with no clue card or item dispensed pins the stamp over
    // the player's spot on the 3D board instead.
    const dispenseModal = outcome === "win" && !p.ai && !cardLost && p.alive && !this._bridgePending && !!c.landmark;
    if (outcome === "win" || outcome === "loss") this.encounterFinale(outcome, dispenseModal);
    // A won signature location encounter stays beaten for this player: it never
    // repeats if they return to that location.
    if (outcome === "win" && this._lastLocCard && this._lastLocCard._owner === p) {
      p.beaten.add(this._lastLocCard._locKey);
      this._lastLocCard = null;
    }
    this.state = "clue";
    this.hideButtons();
    if (this.brainBonus && cardLost) this.brainBonus = 0;
    if (this._bridgePending) {
      const b = this._bridgePending;
      this._bridgePending = null;
      if (p.alive && this.hasCard(p, cc => cc.group === "map" && cc.bridge === b.id)) {
        p.bridgeReady = b.id;
        U.log(`${p.name} is ready to cross ${b.label} — they escape at the start of their next turn!`, "good");
        this.announce(`${p.name} will cross <b>${b.label}</b> at the start of their next turn…`, "good");
      } else {
        U.log(`${p.name} fails to cross ${b.label} — the map is gone or the agent is down.`, "bad");
      }
      this.playerPanel(p);
      this.endTurn();
      return;
    }
    if (cardLost || !p.alive) {
      this.announce(`${p.name}${cardLost ? " lost cards this turn — no Clue card may be drawn." : " is out."}`);
      this.endTurn();
      return;
    }
    if (c.landmark) {
      const homer = p.hand.find(x => x.name === "HOMER");
      const nDraw = (homer ? 2 : 1) + this.brainBonus;
      if (p.ai) {
        U.log(`${p.name} ends the turn in <b>${c.name}</b> and draws ${nDraw} Clue card(s).`);
        this.drawClues(nDraw, homer);
        return;
      }
      const body = U.el("div", { class: "setup-body", html: `
        <p>You end in the orange space <b>${c.name}</b>.</p>
        <p>Draw <b>${nDraw}</b> Clue card(s)${homer ? " (your <b>HOMER</b> doubles the draw, then is discarded)" : ""}${this.brainBonus ? " (+1 from <b>Brain</b>)" : ""}.</p>` });
      U.modal("COLLECT CLUES", body, [
        U.el("button", { class: "btn gold", text: `DRAW ${nDraw}`, onclick: () => { this.hideModal(); this.drawClues(nDraw, homer); } }),
        U.el("button", { class: "btn ghost", text: "Skip draw", onclick: () => { this.hideModal(); this.endTurn(); } }),
      ]);
    } else {
      this.brainBonus = 0;
      this.endTurn();
    }
  }

  drawClues(n, homer) {
    const p = this.cur();
    if (homer) {
      p.hand = p.hand.filter(c => c !== homer);
      this.clueDiscard.push(homer);
      U.log(`${p.name} uses the HOMER — it is discarded.`, "good");
    }
    const drawnLocs = new Set(); // locations on cards drawn in this simultaneous draw
    for (let i = 0; i < n; i++) {
      if (this.clueDeck.length === 0) {
        // The Clue pile holds equipment lost in fights — it recirculates here,
        // so nothing is permanently removed from the game.
        this.clueDeck = shuffle([...this.clueDiscard, ...this.cluePile]);
        this.clueDiscard = [];
        this.cluePile = [];
        U.log("The clue deck is reshuffled.");
      }
      let card = this.clueDeck.pop();
      if (!card) { U.log("There are no more Clue cards anywhere — the draw ends here.", "warn"); break; }
      // Difficulty: a simultaneous multi-draw (Homer / Brain bonus) never hands
      // out two cards sharing a location — exchange pairs must be assembled
      // across turns, not won by coincidence. A single draw is unaffected.
      if (i > 0 && card.locations && card.locations.some(l => drawnLocs.has(l))) {
        // clash with an earlier card in this same draw — bank it on the discard
        // pile (it recycles on the next reshuffle) and draw the next card instead
        this.clueDiscard.push(card);
        continue;
      }
      if (card.locations) for (const l of card.locations) drawnLocs.add(l);
      if (card.group === "car" && this.hasCard(p, c => c.group === "car")) {
        this.clueDiscard.push(card);
        U.log(`${p.name} draws a CAR but already has one — discarded immediately.`, "warn");
        continue;
      }
      p.hand.push(card);
      U.log(`${p.name} draws: <b>${card.name}</b>${card.locations ? ` — ${card.locations.join(", ")}` : ""}.`, "good");
      if (card.group === "car") this.announce(`<b>${p.name}</b> finds a <b>CAR</b> — drive to any main location once per turn.`, "good");
      if (card.group === "map") this.announce(`<b>${p.name}</b> finds a <b>MAP TO BRIDGE ${card.bridge}</b> — an escape route!`, "good");
    }
    this.brainBonus = 0;
    this.maybeTrimHand(p, () => { this.playerPanel(p); this.endTurn(); });
  }

  maybeTrimHand(p, done) {
    if (p.hand.length <= 8) { done && done(); return; }
    if (p.ai) {
      const need = p.hand.length - 8;
      const lost = [...p.hand].sort((a, b) => this.cardValue(a) - this.cardValue(b)).slice(0, need);
      for (const c of lost) { p.hand = p.hand.filter(x => x !== c); this.properPile(c); }
      U.log(`${p.name} discards down to 8 cards: ${lost.map(c => c.name).join(", ")}.`, "warn");
      done && done();
      return;
    }
    const body = U.el("div", { class: "setup-body", html: `<p>${p.name} holds ${p.hand.length} cards — the limit is <b>8</b>. Click the cards to discard:</p>` });
    const row = U.el("div", { class: "pick-row" });
    body.appendChild(row);
    const toDiscard = new Set();
    const need = p.hand.length - 8;
    const render = () => {
      row.innerHTML = "";
      p.hand.forEach(c => {
        const on = toDiscard.has(c);
        const b = U.el("button", { class: "pick-card sm" + (on ? " sel" : ""), html: `<div class="pick-name">${c.name}</div><div class="pick-flavor">${U.cardTag(c)}</div>` });
        b.addEventListener("click", () => {
          if (on) toDiscard.delete(c);
          else if (toDiscard.size < need) toDiscard.add(c);
          render();
        });
        row.appendChild(b);
      });
    };
    render();
    U.modal("HAND LIMIT — 8 CARDS", body, [
      U.el("button", { class: "btn gold", text: `Discard ${toDiscard.size || need}`, onclick: () => {
        if (toDiscard.size < need) return;
        this.hideModal();
        for (const c of toDiscard) { p.hand = p.hand.filter(x => x !== c); this.properPile(c); }
        U.log(`${p.name} discards down to 8 cards.`, "warn");
        done();
      } }),
    ]);
  }

  endTurn() {
    if (this.state === "over") return;
    this.state = "ending";
    this.hideButtons();
    this.scene.setHighlights([]);
    this.scene.hideDice();
    this.advanceTurn();
  }

  /* ================= COMPUTER PLAYERS (AI) ================= */
  cardValue(c) {
    if (c.group === "president" || c.group === "tape") return 1000;
    if (c.group === "weapon") return 40 + (c.weapon || 0) * 4;
    if (c.group === "car") return 38;
    if (c.group === "map") return 36;
    if (c.group === "flare") return 34;
    if (c.befriended) return 32;
    if (c.group === "homer") return 30;
    if (c.type === "clue") return 10;
    return 20;
  }

  loseCardsAuto(p, n) {
    const need = Math.min(n, p.hand.length);
    if (need === 0) return;
    const lost = [...p.hand].sort((a, b) => this.cardValue(a) - this.cardValue(b)).slice(0, need);
    for (const c of lost) {
      p.hand = p.hand.filter(x => x !== c);
      this.properPile(c);
      if (c.group === "president" || c.group === "tape") { this.specialAvail[c.group] = true; this.scene.setBadge(p.id, false); }
    }
    U.log(`${p.name} loses: ${lost.map(c => c.name).join(", ")}.`, "bad");
    this.eliminateIfEmpty(p);
    this.playerPanel(p);
  }

  aiChooseDest(p) {
    const opts = this.legal;
    if (!opts.length) return null;
    const score = (o) => {
      const c = this.cells[o.dest];
      let s = 0;
      const persona = p.char ? p.char.key : null;
      if (c.landmark) s += persona === "brain" ? 6 : 4; // clue opportunity (Brain hunts information)
      if (c.type === "O") s += 1;
      s -= this.players.filter(q => q.alive && q.id !== p.id && q.pos === o.dest).length * (persona === "cabbie" ? 1 : 3); // ambush risk (Cabbie shrugs it off)
      const obj = this.objectiveInHand(p);
      if (obj) {
        // Gulf Fire escape only works if the card is actually in hand
        if (o.dest === p.startCell && this.hasCard(p, cc => cc.group === "gulf")) s += 10;
        // any matching bridge map in hand (a player can hold more than one)
        for (const map of p.hand.filter(cc => cc.group === "map")) {
          for (const b of BRIDGES) {
            if (b.id !== map.bridge) continue;
            const ai = b.approach;
            if (ai !== undefined && (o.dest === ai || this.board.neighbors[ai].includes(o.dest))) s += 8;
          }
        }
      }
      s += Math.random() * 0.5;
      return s;
    };
    return opts.reduce((a, b) => (score(b) > score(a) ? b : a));
  }

  aiAfterMove() {
    const p = this.cur();
    const bo = this.bridgeOption(p);
    if (bo) {
      this._bridgePending = bo;
      U.log(`${p.name} attempts to cross ${bo.label}!`, "warn");
      this.scene.flashCell(p.pos, 0xffb020);
    }
    const other = this.players.find(q => q.alive && q.id !== p.id && q.pos === p.pos);
    if (other) {
      const amb = p.char ? (p.char.key === "duke" ? 0.85 : p.char.key === "brain" ? 0.4 : p.char.key === "cabbie" ? 0.25 : 0.6) : 0.6;
      if (Math.random() < amb) {
        this.announce(`<b style="color:${p.css}">${p.name}</b> spots <b style="color:${other.css}">${other.name}</b> and tries to ambush!`, "warn");
        this.doAmbush(other);
      } else {
        U.log(`${p.name} spots ${other.name} nearby but slips away quietly.`, "warn");
        this.encounterPhase();
      }
      return;
    }
    this.encounterPhase();
  }

  aiAvoid(p, card, avoidBonus = 0) {
    const hasFlare = this.hasCard(p, c => c.group === "flare");
    const useFlare = hasFlare && card.avoid >= 5;
    const bonus = useFlare ? 2 : 0;
    if (useFlare) {
      const flare = p.hand.find(c => c.group === "flare");
      p.hand = p.hand.filter(c => c !== flare);
      this.clueDiscard.push(flare);
      U.log(`${p.name} fires the flare gun — +2 to avoid.`);
    }
    const d = d6();
    U.log(`${p.name} avoids: rolls ${d}${bonus ? " +2" : ""} = ${d + bonus} (need > ${card.avoid + avoidBonus}).`);
    if (d + bonus > card.avoid + avoidBonus) {
      this.discardEncounter(card);
      this.addGrudge(p, card);
      U.log(`🩸 ${p.name} slips past — but <b>${this.encKey(card)}</b> remembers it.`, "warn");
      this.announce(`<b style="color:${p.css}">${p.name}</b> slips past the <b>${card.name}</b>.`, "good");
      this.playerPanel(p);
      this.afterEncounter(false, "win");
    } else {
      this.announce(`<b style="color:${p.css}">${p.name}</b> fails to avoid the <b>${card.name}</b> — it attacks! (+1 combat)`, "bad");
      this.aiFight(p, card, 1);
    }
  }

  aiFight(p, card, cvBonus) {
    const weapons = p.hand.filter(c => c.group === "weapon");
    const chosenW = weapons.length ? weapons.reduce((a, b) => (b.weapon > a.weapon ? b : a)) : null;
    const chosenB = p.hand.filter(c => c.befriended);
    // The CPU plays the same target mini-game: a random landing with the exact
    // area odds of the human version (head ≈ 18% = automatic win).
    const A = { head: 70 * 70, x: 22 * 22, n9: 61 * 61 - 22 * 22, n8: 101 * 101 - 61 * 61, n7: 150 * 150 - 101 * 101 };
    let r = Math.random() * (A.head + A.x + A.n9 + A.n8 + A.n7);
    let zone, dmg = 0;
    if ((r -= A.head) <= 0) zone = "head";
    else if ((r -= A.x) <= 0) { zone = "body X"; dmg = 6; }
    else if ((r -= A.n9) <= 0) { zone = "body 9"; dmg = 5; }
    else if ((r -= A.n8) <= 0) { zone = "body 8"; dmg = 4; }
    else { zone = "body 7"; dmg = 3; }
    U.log(`${p.name} takes the shot…`);
    this.settleFight(p, card, card.combat + cvBonus, chosenW, chosenB, dmg, zone === "head" ? "head bullseye" : `hits ${zone} (+${dmg})`, zone === "head");
  }

  /* The Duke's legion knows its boss: no fight — they willingly hand over a
     clue or equipment card. */
  dukeLegionEncounter(p, card) {
    this.encounterDiscard.push(card);
    if (Math.random() < 0.5) {
      const t = EQUIPMENT_TYPES[Math.floor(Math.random() * EQUIPMENT_TYPES.length)];
      p.hand.push({ ...t });
      U.log(`🎺 <b>${card.name}</b> salutes The Duke and passes a <b>${t.name}</b>.`, "good");
      this.announce(`<b>${p.name}</b>'s legion hands over a <b>${t.name}</b>.`, "good");
    } else {
      this.giveClueCardTo(p);
    }
    this.afterEncounter(false);
  }
  /* Brain is high in the legion: no fight — an item sometimes, nothing other times. */
  brainLegionEncounter(p, card) {
    this.encounterDiscard.push(card);
    if (Math.random() < 0.5) this.giveClueCardTo(p);
    else U.log(`${p.name} nods to the legion — nothing changes hands.`, "good");
    this.afterEncounter(false);
  }
  /* Brain can talk his way past the island's outsiders: befriend or evade, never fight. */
  brainRivalEncounter(p, card) {
    const d = d6();
    if (card.befriend !== null && card.befriend !== undefined && d > card.befriend) {
      this.befriendSuccess(card);
    } else {
      this.encounterDiscard.push(card);
      U.log(`${p.name} talks his way past the <b>${card.name}</b>.`, "good");
    }
    this.afterEncounter(false);
  }
  /* Cabbie stays neutral: he simply evades the outsiders. */
  cabbieRivalEncounter(p, card) {
    this.encounterDiscard.push(card);
    U.log(`${p.name} — neutral in the island's factions — slips away from the <b>${card.name}</b>.`, "good");
    this.afterEncounter(false);
  }
  /* Hand a CPU a clue card out of thin air (legion tribute). */
  giveClueCardTo(p) {
    const c = this.clueDeck.pop() || this.clueDiscard.pop();
    if (c) {
      p.hand.push(c);
      U.log(`${p.name} gains a clue: <b>${c.name}</b>.`, "good");
    } else {
      U.log(`Nothing of value changes hands.`, "good");
    }
  }

  aiResolveEncounter(p, card) {
    if (card.group === "ends") {
      this.encounterDiscard.push(card);
      this.endsIn = 3;
      this._endsGrace = true;
      this.clockDeadline();
      Music.startEndgame();
      this.updateEndsBadge();
      U.$("#ends-badge").classList.remove("hidden");
      U.log(`⏱ GAME ENDS IN 3 TURNS — the clock is running!`, "warn");
      this.announce(`⏱ <b>GAME ENDS IN 3 TURNS</b> — the clock is running!`, "bad");
      this.afterEncounter(false);
      return;
    }
    if (card.special === "accident") {
      this.encounterDiscard.push(card);
      const n = card.cards || 1;
      this.announce(`<b>ACCIDENT!</b> ${p.name} loses ${n} card${n === 1 ? "" : "s"}.`, "bad");
      this.loseCardsAuto(p, n);
      this.afterEncounter(true, "loss");
      return;
    }
    if (card.special === "drunk") {
      this.encounterDiscard.push(card);
      p.drunk = true;
      U.log(`${p.name} meets a drunk and loses the next turn.`, "warn");
      this.afterEncounter(true, "loss");
      return;
    }
    // Some encounters never touch certain characters (e.g. the guards'
    // helicopters ignore Snake Plissken — he works for the prison).
    if (card.notFor && p.char && p.char.key === card.notFor) {
      this.encounterDiscard.push(card);
      U.log(`A <b>${card.name}</b> sweeps the block — the guards know <b>${p.char.name}</b> is on their side. No incident.`, "good");
      this.afterEncounter(false);
      return;
    }
    // --- CPU faction hierarchy: The Duke runs the island ---
    // Legion cards (Romero, Maggie, Brain, Cabbie, Slag, the Duke's own gangs)
    // are never fought by The Duke or Brain; the rival outsiders are fought by
    // The Duke, talked through by Brain, and evaded by the neutral Cabbie.
    const ckey = p.char && p.char.key;
    if (ckey === "duke" && card.faction === "legion") return this.dukeLegionEncounter(p, card);
    if (ckey === "brain" && card.faction === "legion") return this.brainLegionEncounter(p, card);
    if (ckey === "brain" && card.faction === "rival") return this.brainRivalEncounter(p, card);
    if (ckey === "cabbie" && card.faction === "rival") return this.cabbieRivalEncounter(p, card);
    const c = this.cells[p.pos];
    if (c.type !== "O" && !card.colors.includes(c.type)) {
      this.encounterDiscard.push(card);
      const cname = c.type === "R" ? "red" : c.type === "W" ? "white" : "green";
      U.log(`Encounter <b>${card.name}</b> — its colors don't match these ${cname} streets. Discarded.`);
      this.afterEncounter(false);
      return;
    }
    // CPU personalities: The Duke fights, Cabbie runs, Brain talks (default order).
    const gb = this.grudgeBonus(p, card);
    if (ckey === "duke" && card.type === "encounter") { this.aiFight(p, card, gb); return; }
    if (ckey === "cabbie" && card.avoid !== null && card.avoid !== undefined) { this.aiAvoid(p, card, gb); return; }
    const avoidOk = card.avoid !== null && card.avoid !== undefined;
    const befOk = card.befriend !== null && card.befriend !== undefined;
    const hasFlare = this.hasCard(p, x => x.group === "flare");
    const hasGun = p.hand.some(x => x.name === "MAC-10" || x.name === "PISTOL");
    // 1) Befriend — allies stay in hand and add +1 combat; The Duke must be offered a gun
    if (befOk) {
      if (card.befriend === "duke") {
        if (hasGun) {
          const w = p.hand.find(x => x.name === "MAC-10" || x.name === "PISTOL");
          p.hand = p.hand.filter(x => x !== w);
          this.clueDiscard.push(w);
          const d = d6();
          U.log(`${p.name} offers the ${w.name} to The Duke and rolls ${d} (need 4+).`);
          if (d >= 4) this.befriendSuccess(card);
          else { U.log("The Duke laughs. Forced fight (+1)."); this.aiFight(p, card, 1); }
          return;
        }
        this.aiFight(p, card, 0);
        return;
      }
      if (card.befriend <= 4) {
        const d = d6();
        U.log(`${p.name} befriends: rolls ${d} (need > ${card.befriend}).`);
        if (d > card.befriend) this.befriendSuccess(card);
        else { U.log("Befriend failed. Forced fight (+1)."); this.aiFight(p, card, 1); }
        return;
      }
    }
    // 2) Avoid
    if (avoidOk) {
      const bare = 6 - card.avoid;
      const flared = hasFlare ? Math.min(6, 8 - card.avoid) : 0;
      if (bare >= 2 || flared >= 3) {
        this.aiAvoid(p, card);
        return;
      }
    }
    // 3) Fight
    this.aiFight(p, card, gb);
  }

  async aiTurn() {
    const p = this.cur();
    if (this.state === "over") return;
    this.state = "ai";
    this.hideButtons();
    await sleep(900);
    if (this.state === "over") return;
    // roll movement points
    const d1 = d6(), d2 = d6();
    this.mp = d1 + d2;
    U.log(`${p.name} rolls <b>${d1}+${d2} = ${this.mp}</b> movement points.`);
    await new Promise(res => this.scene.rollDice(p.id, [d1, d2], res));
    await sleep(500);
    if (this.state === "over") return;
    // choose a destination and move
    this.state = "turn-move";
    this.legal = this.computeLegal(p.pos, this.mp);
    // CAR (revised movement): drive straight to a main location if it clearly
    // beats the best foot move — the car ignores the street network entirely
    // and busts through dead ends on the way.
    const carDest = this.carSource(p) ? this.aiChooseCarDest(p) : -1;
    if (carDest >= 0) {
      await sleep(800);
      if (this.state === "over") return;
      await this.aiCarDrive(p, carDest);
      return;
    }
    this.scene.setHighlights(this.legal.map(o => o.dest), "ok");
    const dest = this.aiChooseDest(p);
    await sleep(1000);
    if (this.state === "over") return;
    if (!dest) { this.aiAfterMove(); return; }
    this.state = "anim";
    this.scene.setPath(dest.path);
    if (this.cameraFollow) this.scene.flyToCell(dest.dest, 30);
    await new Promise(res => this.scene.animatePiece(p.id, dest.path, 4.5, res));
    this.scene.setPath([]);
    p.pos = dest.dest;
    U.log(`${p.name} moves to <b>${this.cells[dest.dest].name || "the streets"}</b> (${dest.cost} MP).`);
    if (this.cells[dest.dest].landmark) this.scene.flashCell(dest.dest, 0xd9a520);
    await sleep(400);
    if (this.state === "over") return;
    this.aiAfterMove();
  }

  /* ================= END STATES ================= */
  timeUp() {
    this.state = "over";
    this.clockStop();
    this._clock = 0;                 // the 24 hours are up
    this.clockRender();
    this.hideButtons();
    const rank = [...this.players].sort((a, b) => {
      const score = p => {
        const o = this.objectiveInHand(p);
        return [
          o && o.group === "tape" ? 1 : 0,
          o && o.group === "president" ? 1 : 0,
          p.hand.filter(c => c.type === "equipment" || c.group === "weapon").length,
          p.hand.filter(c => c.type === "clue" || c.befriended).length,
          p.hand.length,
        ];
      };
      const sa = score(a), sb = score(b);
      for (let i = 0; i < 5; i++) if (sa[i] !== sb[i]) return sb[i] - sa[i];
      return 0;
    });
    const winner = rank[0];
    const o = this.objectiveInHand(winner);
    const reason = o
      ? `holds ${o.name}`
      : (winner.hand.filter(c => c.type === "equipment" || c.group === "weapon").length
        ? "has the most Equipment cards"
        : (winner.hand.filter(c => c.type === "clue" || c.befriended).length ? "has the most Clue cards" : "has the most cards"));
    // If the timer runs out, Snake dies — say so plainly on the end screen.
    const snakeIn = this.players.some(p => p.char && p.char.key === "snake");
    const death = snakeIn
      ? "SNAKE PLISSKEN dies of the 2 microscopic capsules lodged in his arteries, the detonation of the heat sensing charges produced an explosion not bigger than a pinhead. He did not make it out before the timer ran out; the island keeps its toll."
      : null;
    this.showVictory(winner, `The 24 hours are up — "GAME ENDS IN 3 TURNS" expires. ${winner.name} wins (${reason}).`, death);
  }

  victory(p, reason) {
    // THE TAPE WAS SWITCHED: a CPU escaping with only the tape is a fake-out —
    // the game does not end, the jazz plays, and the real tape is still out there.
    const obj = this.objectiveInHand(p);
    if (p.ai && obj && obj.group === "tape") return this.tapeSwitch(p);
    this.state = "over";
    this.clockStop();
    this.hideButtons();
    U.log(`🏆 ${p.name} WINS — ${reason}.`, "good");
    this.showVictory(p, reason);
  }

  /* The tape-switch fake-out: a CPU "escapes" holding a decoy tape. The game
     goes on — play the sting, free the real tape back into circulation (two
     President/Tape clues can be exchanged for it again), and drop the escaped
     CPU from the game. */
  tapeSwitch(p) {
    Music.jazz();
    p.hand = p.hand.filter(c => c.group !== "tape");
    this.specialAvail.tape = true;
    this.scene.setBadge(p.id, false);
    this.scene.setPieceOut(p.id); // crossed-out name plate on the 3D board
    p.alive = false;
    U.log(`🎺 THE TAPE WAS SWITCHED — ${p.name} escapes with a decoy!`, "warn");
    this.announce(`🎺 <b>THE TAPE WAS SWITCHED!</b> ${p.name} slips away with a decoy — the real tape is still out there. The game goes on.`, "warn");
    this.advanceTurn();
  }

  showVictory(p, reason, death = null) {
    Music.stop();
    HeliAudio.setActive(false); // the game-over screen covers the island
    ChopperClip.stop(); // no chopper clip rattling on behind the victory screen
    const box = U.$("#victory-box");
    box.innerHTML = "";
    box.appendChild(U.el("div", { class: "vic-crown", text: "ESCAPED NEW YORK" }));
    // In solo the player IS the character (both "SNAKE PLISSKEN") — show the name
    // once. In hot-seat, keep "Player N — CHARACTER" to tell them apart.
    const nameHtml = (p.char && p.char.name && p.char.name !== p.name)
      ? `<b style="color:${p.css}">${p.name}</b> — ${p.char.name}`
      : `<b style="color:${p.css}">${p.name}</b>`;
    box.appendChild(U.el("div", { class: "vic-name", html: nameHtml }));
    box.appendChild(U.el("div", { class: "vic-reason", text: reason }));
    if (death) box.appendChild(U.el("div", { class: "vic-death", text: death }));
    const stand = U.el("div", { class: "standings" });
    [...this.players].sort((a, b) => b.hand.length - a.hand.length).forEach(q => {
      stand.appendChild(U.el("div", { class: "stand-line", html: `
        <span class="pp-dot" style="background:${q.css}"></span>
        <span>${q.name}</span>
        <span class="dim">${q.hand.length} card(s)</span>
        ${!q.alive ? '<span class="pp-out">OUT</span>' : ""}` }));
    });
    box.appendChild(stand);
    box.appendChild(U.el("button", { class: "btn gold big", text: "PLAY AGAIN", onclick: () => location.reload() }));
    U.$("#victory-screen").classList.remove("hidden");
    this.scene.flashCell(p.pos, 0xffd97a);
  }

  rulesModal() {
    const body = U.el("div", { class: "rules-body", html: `
      <h3>SYNOPSIS</h3>
      <p>The year is 1997. A nearly destroyed New York City has become a prison for over three million convicted criminals. Every bridge is mined and fenced off; the Statue of Liberty is a guard tower. <b>Snake Plissken</b> is ordered by the U.S. government to rescue <b>the President</b>, whose plane crashed in the city. He is carrying a tape crucial to the survival of the United States. Snake must find the President within 24 hours or else there will be a nuclear war.</p>
      <h3>MOVEMENT</h3>
      <p>At the start of each turn roll <b>two dice</b> = movement points (2-12). Costs: <b>Red 3 · Orange 2 · White/Green 1</b>. You must always move at least one space, may not enter a space twice in one turn, and may not end where you began — but you may <b>end on any reachable space</b>, so you can target orange clue spots and bridges directly. Diagonals are allowed. At the start of each game a few street blocks turn <b>black</b> — they are impassable dead ends. With a <b>CAR</b> (or a <b>CABBIE</b> card), once per turn you may skip the street network entirely: click the car card in your inventory and drive straight to <b>any main clue location</b> on the board — busting through dead ends on the way.</p>
      <h3>ENCOUNTERS</h3>
      <p>After moving, draw one Encounter card. If none of its colors match your space, it is discarded. Otherwise choose:</p>
      <ul>
        <li><b>AVOID</b> — roll 1d6 higher than the Avoid number (Flare Gun +2, once). Fail → forced fight, combat +1.</li>
        <li><b>BEFRIEND</b> — roll higher than the Befriend number; success keeps the card (+1 to combat). Fail → forced fight, combat +1. "—" cannot be befriended. <b>The Duke</b>: offer a MAC-10/Pistol, roll 4+.</li>
        <li><b>FIGHT</b> — pick 1 weapon + any befriended cards, then <b>take the shot</b>: a red marker jitters around the target — you have <b>3 seconds</b> to fire (FIRE button or click the target). Where it lands is your damage: <b>head = automatic win</b> · body X +6 · 9 +5 · 8 +4 · 7 +3, plus weapon &amp; befriended bonuses, which must beat the combat value. Let the clock run out and the shot is lost. Lose: befriended cards used are discarded, the player to your right takes one of your cards (Equipment → Clue pile). No cards left → out of the game.</li>
      </ul>
      <h3>SPECIAL ENCOUNTERS</h3>
      <p><b>Brain</b> (befriend → +1 clue) · <b>Cabbie</b> (acts as a car) · <b>Drunk</b> (lose next turn) · <b>Accident</b> (1 card from your hand is lost; cannot be avoided) · <b>Heli Patrol</b> (guards' helicopters — they never attack Snake Plissken, he works for them).</p>
      <h3>CLUES</h3>
      <p>End a turn in an <b>orange space</b> and draw one Clue card (2 with Homer). Two clue cards naming the same orange space can be <b>exchanged there</b> for THE PRESIDENT or THE TAPE — then you must escape. Hand limit: <b>8 cards</b>. A simultaneous multi-draw (Homer / Brain) never hands you two cards sharing a location — exchange pairs must be assembled across turns.</p>
      <h3>AMBUSH</h3>
      <p>Two players ending in the same space: one may ambush (roll 4-6 to be found; then both fight). The winner takes two cards; the loser moves one space away — the only time a player may move out of turn. Winning an ambush also <b>steals the objective</b>: if the loser carries the President or the Tape, it changes hands on the spot.</p>
      <h3>ESCAPE & WINNING</h3>
      <p>With the President or Tape: escape by <b>Gulf Fire</b> (be at your starting space, it triggers at your next turn start) or a <b>matching bridge map</b> (end beside the bridge with the map — crossing triggers at your next turn start). Only <b>Snake or Brain</b> can fly the Gulf Fire — <b>The Duke and Cabbie escape by bridge only</b>, and <b>The Duke additionally needs a car</b> (or the Cabbie's cab) plus the bridge map. First to escape wins. Beware the switch: if a <b>CPU</b> escapes with only the tape, <b>the tape was switched</b> — a decoy goes with them (🎺), the real tape is still out there, and the game goes on. If the <b>Game Ends in 3 Turns</b> card is drawn: after 3 more turns — winner: Tape → President → most Equipment → most Clues → most cards.</p>` });
    U.modal("RULES — ESCAPE FROM NEW YORK", body, [U.el("button", { class: "btn", text: "Close", onclick: () => this.hideModal() })]);
  }
}
