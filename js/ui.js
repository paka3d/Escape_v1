/* ============================================================
   ESCAPE FROM NEW YORK — DOM/UI helpers
   ============================================================ */
export const U = {
  /* set by the game: per-player log colors. In solo, `soloHuman` is the human
     player — only their lines are colored (Snake = green), all other lines are
     neutral white so the log stays consistent. */
  actors: [],
  soloHuman: null,

  $(sel, root = document) { return root.querySelector(sel); },
  $all(sel, root = document) { return Array.from(root.querySelectorAll(sel)); },

  el(tag, attrs = {}, children = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined) e.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c === null || c === undefined) continue;
      e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return e;
  },

  show(sel) { U.$(sel).classList.remove("hidden"); },
  hide(sel) { U.$(sel).classList.add("hidden"); },

  log(msg, cls = "") {
    const box = U.$("#log");
    if (!box) return;
    let html = String(msg);
    let actor = null;
    for (const p of U.actors) {
      if (html.includes(p.name)) { actor = p; break; }
    }
    let color = null;
    if (actor) {
      if (U.soloHuman) {
        // Solo: only the human's lines are colored (Snake = green);
        // CPU lines and their name spans stay neutral white.
        if (actor.human) color = actor.color;
        cls = "";
        const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        for (const p of U.actors) {
          if (p.human) continue;
          // strip the WHOLE colored <span> (not just its opening half), so no
          // dangling </span> is left behind in the log line
          html = html.replace(new RegExp(`<span\\s+style=\"color:[^\"]*\">\\s*${esc(p.name)}\\s*</span>`, "g"), p.name);
        }
      } else {
        color = actor.color; // hot-seat: every player's lines in their own color
      }
    } else {
      cls = ""; // neutral events (deck shuffle, system messages) stay white
    }
    const line = U.el("div", { class: `logline ${cls}`.trim(), html });
    if (color) line.style.color = color;
    box.appendChild(line);
    while (box.children.length > 120) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  },

  clearLog() { const b = U.$("#log"); if (b) b.innerHTML = ""; },

  /* card rendering (pure CSS, no images) */
  cardClass(card) {
    if (card.type === "encounter") return "card-encounter";
    if (card.type === "special") return card.group === "ends" ? "card-ends" : "card-royal";
    if (card.type === "clue") {
      if (card.group === "president-clue" || card.group === "tape-clue") return "card-clue";
      if (card.group === "map") return "card-map";
      if (card.group === "car") return "card-car";
      if (card.group === "weapon") return "card-weapon";
    }
    return "card-equip";
  },
  cardTag(card) {
    if (card.type === "encounter") return "ENCOUNTER";
    if (card.type === "special") return "SPECIAL";
    if (card.type === "clue") return card.group === "weapon" ? "WEAPON" : card.group === "car" ? "VEHICLE" : card.group === "map" ? "MAP" : "CLUE";
    return "EQUIPMENT";
  },
  cardBody(card) {
    const lines = [];
    if (card.locations) {
      // the location chips say it all — the old "find the location both clue
      // cards name…" hint was removed to keep clue cards short
      lines.push(`<div class="clue-loc">${card.locations.map(l => `<span>${l}</span>`).join("<i>·</i>")}</div>`);
    }
    if (card.avoid !== undefined) {
      const a = card.avoid === null ? "—" : card.avoid;
      const b = card.befriend === null ? "—" : (typeof card.befriend === "string" ? "4+*" : card.befriend);
      const c = card.combat === null ? "—" : card.combat;
      lines.push(`<div class="statrow"><span>AVOID &gt; ${a}</span><span>BEFRIEND &gt; ${b}</span><span>FIGHT &gt; ${c}</span></div>`);
      if (card.special === "duke") lines.push(`<div class="dim">* Offer a MAC-10 or Pistol, then roll 4 or greater.</div>`);
    }
    if (card.weapon) lines.push(`<div class="statrow"><span>COMBAT +${card.weapon}</span>${card.consumable ? "<span>ONE USE</span>" : ""}</div>`);
    if (card.text) lines.push(`<div class="cbody">${card.text}</div>`);
    if (card.name === "CAR") lines.push(`<div class="dim">Drive straight to any main clue location — once per turn. It busts through dead ends. Never hold more than one.</div>`);
    return lines.join("") || `<div class="cbody">${card.text || ""}</div>`;
  },
  /* Fuel meter for car cards: ten segments = ten drives; Cabbie's cab is ∞.
     Lives on the card face (hand tile + click-through modal) so the tank is
     always visible where the car card lives. */
  gasRow(card) {
    if (card.group !== "car" && card.special !== "cabbie") return "";
    const unlimited = card.special === "cabbie";
    const gas = unlimited ? 10 : Math.max(0, Math.min(10, card.gas ?? 10));
    let cells = "";
    for (let i = 0; i < 10; i++) {
      cells += `<span class="gas-cell${i < gas ? " on" : ""}${gas <= 3 && i < gas ? " low" : ""}"></span>`;
    }
    const lbl = unlimited ? "GAS ∞ — UNLIMITED" : `GAS ${gas}/10`;
    return `<div class="card-gas">${cells}<span class="gas-lbl">${lbl}</span></div>`;
  },

  cardEl(card, opts = {}) {
    // Bridge maps and the President/Tape clue cards drop the branding footer —
    // they read cleaner without it.
    const noFoot = card.group === "map" || card.group === "president-clue" || card.group === "tape-clue";
    const face = U.el("div", {
      class: `card ${U.cardClass(card)} ${opts.small ? "card-sm" : ""} ${opts.compact ? "card-compact" : ""} ${noFoot ? "card-nofoot" : ""}`,
      html: `
        <div class="card-tag">${U.cardTag(card)}</div>
        <div class="card-name">${card.name}</div>
        <div class="card-body">${U.cardBody(card)}</div>
        ${U.gasRow(card)}
        <div class="card-foot">ESCAPE FROM NEW YORK</div>`,
    });
    if (opts.onClick) face.addEventListener("click", opts.onClick);
    return face;
  },

  diceEl(value) {
    const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
    let html = "";
    for (let i = 0; i < 9; i++) html += `<span class="pip ${PIPS[value].includes(i) ? "on" : ""}"></span>`;
    return U.el("div", { class: "die", html });
  },
  diceRow(values) {
    const row = U.el("div", { class: "dice-row" });
    for (const v of values) row.appendChild(U.diceEl(v));
    return row;
  },

  modal(title, bodyEl, buttons = []) {
    const m = U.$("#modal-root");
    m.innerHTML = "";
    const box = U.el("div", { class: "modal-box", html: `<div class="modal-title">${title}</div>` });
    if (bodyEl) box.appendChild(bodyEl);
    if (buttons.length) {
      const bar = U.el("div", { class: "modal-buttons" });
      for (const b of buttons) bar.appendChild(b);
      box.appendChild(bar);
    }
    const back = U.el("div", { class: "modal-backdrop" });
    back.appendChild(box);
    m.appendChild(back);
    return { back, box, close() { m.innerHTML = ""; } };
  },
};
