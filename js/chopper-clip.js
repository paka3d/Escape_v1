/* ============================================================
   ESCAPE FROM NEW YORK — chopper clip easter egg
   Clicking a patrol helicopter in the 3D view plays
   assets/chopper_Screen_Render0001-0524.mp4 in the lower-right of the
   screen together with assets/Escape_choppers.mp3 (the clip is silent —
   the mp3 is its soundtrack). Once BOTH have played, the video and the
   sound fade out together. Clicking a helicopter again replays the whole
   sequence from the top.
   ============================================================ */
import { Music } from "./music.js";

const FADE_MS = 900; // video opacity + audio volume fade-out length

export const ChopperClip = {
  _wrap: null, _video: null, _audio: null,
  _raf: null, _fading: false, _started: false,
  _videoEnded: false, _audioEnded: false,

  init() {
    if (this._started) return;
    this._started = true;
    this._wrap = document.getElementById("chopper-clip");
    this._video = document.getElementById("chopper-video");
    this._audio = document.getElementById("chopper-audio");
    if (!this._wrap || !this._video || !this._audio) return;
    const ended = (which) => {
      if (which === "v") this._videoEnded = true; else this._audioEnded = true;
      if (this._videoEnded && this._audioEnded && !this._fading) this._fadeOut();
    };
    this._video.addEventListener("ended", () => ended("v"));
    this._video.addEventListener("error", () => ended("v"));
    this._audio.addEventListener("ended", () => ended("a"));
    this._audio.addEventListener("error", () => ended("a"));
  },

  /* Start (or restart) the clip: video + sound from the top, fade cancelled. */
  play() {
    this.init();
    if (!this._wrap) return;
    this._cancelFade();
    this._wrap.classList.remove("hidden");
    this._wrap.style.transition = "none";
    this._wrap.style.opacity = "1";
    void this._wrap.offsetWidth; // reflow so the next fade-out animates
    this._wrap.style.transition = "";
    this._videoEnded = this._audioEnded = false;
    this._seek(this._video);
    this._play(this._video);
    this._seek(this._audio);
    this._audio.volume = Music.muted ? 0 : 1; // honour the top-bar mute toggle
    this._play(this._audio);
  },

  /* Hard stop (game over): hide and silence everything. */
  stop() {
    this._cancelFade();
    if (this._wrap) this._wrap.classList.add("hidden");
    this._wrap && (this._wrap.style.opacity = "");
    this._silence();
  },

  _seek(el) { try { el.currentTime = 0; } catch (e) { /* not seekable yet */ } },
  _play(el) { const p = el.play(); if (p && p.catch) p.catch(() => { /* autoplay blocked — retried on the next gesture */ }); },
  _silence() {
    try { this._audio.pause(); this._audio.currentTime = 0; } catch (e) { /* */ }
    try { this._video.pause(); } catch (e) { /* */ }
  },
  _cancelFade() {
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }
    this._fading = false;
  },

  /* Video and sound fade out together once both sources have played. */
  _fadeOut() {
    this._fading = true;
    const t0 = performance.now();
    const vol0 = this._audio.volume;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / FADE_MS);
      this._wrap.style.opacity = String(1 - k);
      try { this._audio.volume = vol0 * (1 - k); } catch (e) { /* */ }
      if (k < 1) { this._raf = requestAnimationFrame(step); return; }
      this._raf = null;
      this._fading = false;
      this._wrap.classList.add("hidden");
      this._wrap.style.opacity = "";
      this._silence();
    };
    this._raf = requestAnimationFrame(step);
  },
};