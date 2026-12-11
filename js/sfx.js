/* ============================================================
   ESCAPE FROM NEW YORK — encounter finisher sound effects
   Synthesized with the Web Audio API (no asset files needed):
     Sfx.ding() — a bright "ding-ding" for a WON encounter
     Sfx.thud() — a heavy, dull thud for a LOST encounter
   Both respect the game's mute toggle (Music.muted).
   ============================================================ */
import { Music } from "./music.js";

let ctx = null;
let master = null;

function ensure() {
  if (ctx) {
    if (ctx.state === "suspended") ctx.resume().catch(() => { /* retry on a later gesture */ });
    return ctx;
  }
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  master = ctx.createGain();
  master.gain.value = 1;
  master.connect(ctx.destination);
  if (ctx.state === "suspended") ctx.resume().catch(() => { /* ignore */ });
  return ctx;
}

/* Encounters triggered by the CPU don't come from a user gesture, so park a
   listener that (re)starts the context on the next click/keypress. */
const unlock = () => {
  ensure();
  window.removeEventListener("pointerdown", unlock);
  window.removeEventListener("keydown", unlock);
};
window.addEventListener("pointerdown", unlock);
window.addEventListener("keydown", unlock);

/* One oscillator with a fast attack and exponential decay (optional pitch
   slide — used for the thud's falling "oomph"). */
function tone(freq, { at = 0, peak = 0.3, decay = 0.5, slideTo = null } = {}) {
  const t0 = ctx.currentTime + at;
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + decay);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(peak, t0 + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
  o.connect(g); g.connect(master);
  o.start(t0); o.stop(t0 + decay + 0.05);
}

/* Short filtered noise burst — the impact transient of the thud. */
function noiseBurst({ peak = 0.4, decay = 0.1, cutoff = 300 } = {}) {
  const t0 = ctx.currentTime;
  const len = Math.max(1, Math.floor(ctx.sampleRate * (decay + 0.05)));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = cutoff;
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + decay);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t0);
}

export const Sfx = {
  /* WON encounter — a bright, rising "ding-ding". */
  ding() {
    if (Music.muted || !ensure()) return;
    tone(784, { peak: 0.3, decay: 0.5 });        // G5 strike
    tone(1568, { peak: 0.1, decay: 0.32 });      // shimmer
    tone(1046.5, { at: 0.16, peak: 0.32, decay: 0.75 }); // G5 → C6 rise
    tone(2093, { at: 0.16, peak: 0.09, decay: 0.45 });
  },

  /* LOST encounter — a heavy, dull thud. */
  thud() {
    if (Music.muted || !ensure()) return;
    noiseBurst({ peak: 0.4, decay: 0.1, cutoff: 260 });
    tone(95, { peak: 0.5, decay: 0.38, slideTo: 38 });
    tone(58, { at: 0.02, peak: 0.25, decay: 0.5 });
  },
};
