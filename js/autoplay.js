/* ============================================================
   DEV-ONLY PLAYTEST HARNESS — loaded only via ?sim=... (see main.js).
   Plays solo games as Snake with a simple policy and aggregates the
   results into #sim-report so headless runs can read them. Never
   loads during normal play.
   ============================================================ */

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function visibleButtons() {
  // only the game's own controls: phase bar + modal buttons (never chrome).
  // NOTE: offsetParent is null for position:fixed subtrees, so presence in the
  // container is the visibility test, not offsetParent.
  return [...document.querySelectorAll("#phase-buttons button, #modal-root button")].filter(b => !b.disabled);
}

/* Smart-priority button order for the policies that play "sensibly". */
const SMART_PRIORITY = [
  /EXCHANGE — take/,
  /ATTEMPT CROSSING/,
  /Attempt ambush/,
  /FIRE/,
  /Keep \(to hand\)/,
  /Take the first card/,
  /ROLL DICE/,
  /Close/,
];

/* Click k unselected pick-card buttons inside the open modal (selection modals
   like the accident / hand-limit trim need picks before their confirm works). */
function pickCards(k) {
  for (let i = 0; i < k; i++) {
    const b = [...document.querySelectorAll("#modal-root button.pick-card")].find(x => !x.classList.contains("sel"));
    if (!b) break;
    b.click();
  }
}

function chooseButton(btns, policy) {
  if (!btns.length) return null;
  if (policy === "random") return pick(btns);
  // selection-count modals: pick the required cards first, then confirm
  const conf = btns.find(b => /Confirm loss \((\d+)\/(\d+)\)/.test(b.textContent));
  if (conf) {
    const m = conf.textContent.match(/Confirm loss \((\d+)\/(\d+)\)/);
    pickCards(parseInt(m[2], 10) - parseInt(m[1], 10));
    return conf;
  }
  const disc = btns.find(b => /^Discard (\d+)$/.test(b.textContent.trim()));
  if (disc) {
    pickCards(parseInt(disc.textContent.match(/(\d+)/)[1], 10));
    return disc;
  }
  for (const re of SMART_PRIORITY) {
    const b = btns.find(x => re.test(x.textContent));
    if (b) return b;
  }
  return btns[0];
}

/* Movement policy for Snake. */
function chooseMove(game, policy) {
  const opts = game.legal;
  if (!opts || !opts.length) return null;
  if (policy === "random") return pick(opts);
  // smart: chase clue locations, set up exchanges, head home for the Gulf Fire,
  // line up a bridge when holding the objective + its map.
  const p = game.cur();
  const obj = game.objectiveInHand(p);
  const counts = {};
  for (const c of p.hand) {
    for (const loc of (c.locations || [])) counts[loc] = (counts[loc] || 0) + 1;
  }
  const mapBridges = p.hand.filter(c => c.group === "map").map(c => c.bridge);
  let best = null, bestScore = -1e9;
  for (const o of opts) {
    const cell = game.cells[o.dest];
    let s = Math.random() * 2;
    const nm = cell && cell.name;
    if (nm && counts[nm] >= 2) s += 60;        // exchange pair available here
    else if (nm && counts[nm]) s += 16;        // a clue names here
    if (obj) {
      if (o.dest === p.startCell) s += 80;     // Gulf Fire escape
      const b = (game.board.bridges || []).find(b => mapBridges.includes(b.id) && (o.dest === b.approach || (game.board.neighbors[b.approach] || []).includes(o.dest)));
      if (b) s += 70;                          // bridge crossing ready
    }
    if (s > bestScore) { bestScore = s; best = o; }
  }
  return best;
}

const Q = new URLSearchParams(location.search);

// Dev-only fast-forward: scale the world clock so headless ?sim runs finish in
// seconds of real time. Sleeps fire ~50x sooner; the virtual clock (performance
// .now + rAF timestamps) advances in game-time, keeping all timing consistent.
if (Q.has("sim")) {
  let vt = 0;
  const ost = window.setTimeout.bind(window);
  const SCALE = 50;
  window.setTimeout = (fn, ms = 0, ...a) => {
    const real = Math.max(0, Math.min(64, (ms || 0) / SCALE));
    return ost(() => { vt += Math.max(0, (ms || 0) / SCALE); fn(...a); }, real);
  };
  let lastReal = Date.now();
  window.requestAnimationFrame = (cb) => {
    vt += 16.7;
    const wait = Math.max(0, 4 - (Date.now() - lastReal));
    lastReal = Date.now();
    return ost(() => cb(vt), wait);
  };
  window.performance.now = () => vt;
}

export function maybeRun(game) {
  if (!Q.has("sim")) return;
  run(game, Q);
}

export function run(game, params) {
  const N = parseInt(params.get("sim"), 10) || 20;
  const policy = params.get("policy") || "random";
  const results = [];
  let lastWin = null;

  const origSV = game.showVictory.bind(game);
  game.showVictory = (p, reason, death) => {
    lastWin = { name: p && p.name, reason: reason };
    origSV(p, reason, death);
  };

  const report = () => {
    const wins = results.filter(r => r.win).length;
    const byName = {};
    for (const r of results) byName[r.name] = (byName[r.name] || 0) + 1;
    const turns = results.map(r => r.turns || 0).filter(t => t > 0);
    const avgTurns = turns.length ? Math.round((turns.reduce((a, b) => a + b, 0) / turns.length) * 10) / 10 : 0;
    const summary = JSON.stringify({
      policy, games: results.length, snakeWins: wins,
      pct: results.length ? Math.round((100 * wins) / results.length) : 0,
      winners: byName, avgTurns,
    });
    prog.textContent = summary;
    window.__simDone = true;
    fetch("/collect", { method: "POST", body: summary }).catch(() => {});
  };

  let stuck = 0, lastState = "", ticks = 0;
  const CAP = 20000;
  const prog = document.createElement("div");
  prog.id = "sim-report";
  prog.textContent = "boot";
  document.body.appendChild(prog);
  const tick = () => {
    if (window.__simDone) return;
    if (++ticks > CAP) { report(); return; }
    const _b = visibleButtons();
    if (ticks % 25 === 0) {
      prog.textContent = `t${ticks} state=${game.state} results=${results.length} btns=${_b.length}[${_b.map(b => b.textContent.trim()).join("|")}]`;
      if (ticks % 500 === 0) fetch("/collect", { method: "POST", body: "PROGRESS " + prog.textContent }).catch(() => {});
    }
    if (game.state === "over") {
      stuck = 0;
      results.push(lastWin ? { win: lastWin.name === "SNAKE PLISSKEN", name: lastWin.name, turns: game.turn } : { win: false, name: "?", turns: game.turn });
      lastWin = null;
      if (results.length >= N) { report(); return; }
      game.startSetup("solo");
      return;
    }
    if (game.state !== lastState) { stuck = 0; lastState = game.state; }
    else if (++stuck > 2000) {
      stuck = 0;
      const _bb = visibleButtons();
      results.push({ win: false, name: `STUCK:${game.state}:btns=${_bb.length}[${_bb.map(b => b.textContent.trim().slice(0, 18)).join("|")}]`, turns: game.turn });
      game.startSetup("solo");
      return;
    }

    const btns = visibleButtons();
    if (btns.length) {
      const b = chooseButton(btns, policy);
      if (b) { b.click(); return; }
    }
    if (game.state === "turn-move") {
      const o = chooseMove(game, policy);
      if (o) { game.chooseMove(o); return; }
    }
  };

  game.startSetup("solo");
  setInterval(tick, 20);
}