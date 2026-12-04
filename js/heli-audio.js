/* ============================================================
   ESCAPE FROM NEW YORK — helicopter rotor sound
   One looping source per patrol helicopter, mixed relative to the
   camera:
   - distance falloff — heard louder when the camera is near a
     helicopter, quiet (then inaudible) when it is far away
   - Doppler effect — the pitch rises as a helicopter flies toward
     the camera and drops as it flies away. The radial velocity
     shifts the playbackRate (exaggerated a bit so the shift is
     clearly audible at these world speeds).
   Starts from the game's first user gesture (so the browser allows
   the AudioContext) and fades out when the game ends.
   ============================================================ */

const SPEED_OF_SOUND = 343; // m/s — world units are treated as meters
const EXAGGERATION = 4;    // radial-velocity multiplier so the pitch shift is audible
const MAX_DIST = 90;       // beyond this a helicopter is inaudible
const BASE_VOL = 0.18;     // per-heli gain at close range (kept subtle under the music)

const HeliAudio = {
  _ctx: null,
  _master: null,
  _buffer: null,
  _loading: null,
  _srcs: [],        // one {source, gain, prev} per helicopter
  _count: 2,
  _active: false,
  _muted: false,

  /* on = start/stop the ambience. Start is called from a user gesture
     (clicking PLAY), which is what lets the browser run the AudioContext. */
  setActive(on, heliCount) {
    this._active = on;
    if (heliCount) this._count = heliCount;
    if (on) {
      this._ensure();
      this._setMaster(this._muted ? 0 : 1); // undo a previous fade-out
    } else {
      this._setMaster(0); // short fade-out
    }
  },

  setMuted(muted) {
    this._muted = muted;
    if (this._active) this._setMaster(muted ? 0 : 1);
  },

  /* Called every frame: camera world position, the heli group array, dt. */
  update(cameraPos, helis, dt) {
    if (!this._active || !this._ctx || !this._buffer || !this._srcs.length) return;
    const t = this._ctx.currentTime;
    for (let i = 0; i < this._srcs.length; i++) {
      const s = this._srcs[i];
      const h = helis && helis[i];
      if (!h || !h.group) continue;
      const pos = h.group.position;

      // --- Doppler: pitch shift from the velocity along the heli→camera line
      let rate = 1;
      if (s.prev) {
        if (dt > 1e-4) {
          const vx = (pos.x - s.prev.x) / dt,
                vy = (pos.y - s.prev.y) / dt,
                vz = (pos.z - s.prev.z) / dt;
          const px = cameraPos.x - pos.x,
                py = cameraPos.y - pos.y,
                pz = cameraPos.z - pos.z;
          const d = Math.sqrt(px * px + py * py + pz * pz) || 1;
          const vr = (vx * px + vy * py + vz * pz) / d;  // + = closing on the camera
          rate = SPEED_OF_SOUND / (SPEED_OF_SOUND - vr * EXAGGERATION);
          if (rate > 1.7) rate = 1.7;
          if (rate < 0.6) rate = 0.6;
        }
        s.prev.copy(pos);
      } else {
        s.prev = pos.clone();
      }

      // --- distance falloff (louder when the camera is near)
      const d = cameraPos.distanceTo(pos);
      const g = Math.max(0, 1 - d / MAX_DIST);
      s.gain.gain.setTargetAtTime(BASE_VOL * g * g, t, 0.08);
      s.source.playbackRate.setTargetAtTime(rate, t, 0.06);
    }
  },

  /* ---------- internals ---------- */
  _setMaster(target) {
    if (!this._ctx || !this._master) return;
    const t = this._ctx.currentTime;
    this._master.gain.cancelScheduledValues(t);
    this._master.gain.setTargetAtTime(target, t, 0.12);
  },

  _ensure() {
    if (this._ctx) {
      this._ctx.resume().catch(() => { /* retry on a later gesture */ });
      if (this._buffer) this._rebuild();
      return; // still decoding — the promise below rebuilds when ready
    }
    try {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) { console.warn("[heli-audio] Web Audio not available"); return; }
      const ctx = new Ctor();
      this._ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this._muted ? 0 : 1;
      master.connect(ctx.destination);
      this._master = master;
      if (ctx.state === "suspended") ctx.resume().catch(() => { /* ignore */ });
      this._loading = fetch("assets/Heli_sound.mp3")
        .then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error("HTTP " + r.status))))
        .then(buf => ctx.decodeAudioData(buf))
        .then(decoded => {
          this._buffer = decoded;
          this._loading = null;
          if (this._active) this._rebuild();
        })
        .catch(err => {
          console.warn("[heli-audio] helicopter sound unavailable:", err);
          this._loading = null;
        });
    } catch (err) {
      console.warn("[heli-audio] could not start:", err);
      this._ctx = null;
    }
  },

  _rebuild() {
    for (const s of this._srcs) {
      try { s.source.stop(); } catch (e) { /* never started */ }
      s.source.disconnect();
      s.gain.disconnect();
    }
    this._srcs = [];
    const ctx = this._ctx;
    for (let i = 0; i < this._count; i++) {
      const source = ctx.createBufferSource();
      source.buffer = this._buffer;
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain);
      gain.connect(this._master);
      // offset each loop so the two helis don't throb in perfect sync
      source.start(0, Math.random() * this._buffer.duration * 0.6);
      this._srcs.push({ source, gain, prev: null });
    }
  },
};

export { HeliAudio };
