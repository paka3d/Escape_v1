/* ============================================================
   ESCAPE FROM NEW YORK — background music
   Title screen: the intro theme, looped.
   During play: the main loop track.
   "GAME ENDS IN 3 TURNS": the endgame track takes over, looped
   until the game is over. Mute state persists.
   ============================================================ */
import { HeliAudio } from "./heli-audio.js";

const LS_KEY = "escape-ny-muted";

const TRACK_DEFS = {
  title:   { src: "assets/Escape_intro_1.mp3",      volume: 0.5 },
  game:    { src: "assets/Escape_NY_1_LOOP.mp3",    volume: 0.5 },
  endgame: { src: "assets/Escape_last_3_turns.mp3", volume: 0.5 },
};

function makeTrack(def) {
  const a = new Audio(def.src);
  a.loop = true;
  a.volume = def.volume;
  a.preload = "auto";
  return a;
}

const TRACKS = Object.fromEntries(Object.entries(TRACK_DEFS).map(([k, d]) => [k, makeTrack(d)]));
const ALL = Object.values(TRACKS);

let muted = false;
try { muted = localStorage.getItem(LS_KEY) === "1"; } catch (e) { /* ignore */ }
for (const a of ALL) a.muted = muted;

let current = null; // "title" | "game" | "endgame" | null

const JAZZ_SRC = "assets/escape_jazz.mp3";

export const Music = {
  get muted() { return muted; },

  /* Play the given track (looping), switching away from the others.
     Safe to call repeatedly — it only (re)starts the paused one. */
  play(which) {
    const next = TRACKS[which];
    if (!next) return;
    if (current !== which) {
      current = which;
      for (const a of ALL) if (a !== next) { a.pause(); a.currentTime = 0; }
    }
    if (next.paused) {
      next.muted = muted;
      const p = next.play();
      if (p && p.catch) p.catch(() => { /* autoplay blocked — the unlock listener retries */ });
    }
  },

  /* Title-screen music: start the intro loop now. Browsers block autoplay
     before the first user gesture, so the first click or key press retries. */
  startTitle() {
    this.play("title");
    const unlock = () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      this.play("title");
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
  },

  /* In-game loop (call from a user gesture) */
  start() {
    this.play("game");
    HeliAudio.setMuted(muted); // keep the helicopter ambience in sync
  },

  /* "GAME ENDS IN 3 TURNS" — the endgame track takes over the main loop. */
  startEndgame() {
    this.play("endgame");
  },

  /* Stop everything (game over) */
  stop() {
    current = null;
    for (const a of ALL) { a.pause(); a.currentTime = 0; }
  },

  /* One-shot sting for the tape-switch fake-out. Honours the mute toggle. */
  jazz() {
    if (muted) return;
    try {
      const a = new Audio(JAZZ_SRC);
      a.loop = false;
      a.volume = 0.7;
      a.play().catch(() => { /* autoplay blocked — the sting is a flourish, skip it */ });
    } catch (e) { /* no audio support — ignore */ }
  },

  /* Toggle mute; returns the new muted state */
  toggleMute() {
    muted = !muted;
    HeliAudio.setMuted(muted);
    for (const a of ALL) a.muted = muted;
    try { localStorage.setItem(LS_KEY, muted ? "1" : "0"); } catch (e) { /* ignore */ }
    if (!muted) this.play(current || "title"); // unmute resumes whatever should be sounding
    return muted;
  },
};