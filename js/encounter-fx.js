/* ============================================================
   ESCAPE FROM NEW YORK — encounter finisher FX
   When an encounter ends, the board shows it clearly at the spot where it
   happened:
     - a strong colored flash on the tile (Scene3D.cellFinale)
     - big "ENCOUNTER WON" (green) / "ENCOUNTER LOST" (red) text that fades
       in and out over the encounter area for a few seconds, tracked to the
       cell's screen position so it stays pinned to the board while the
       camera moves
     - a "ding" on a win, a "thud" on a loss (see js/sfx.js)
   A human player's WIN shows the stamp in 2D at the top of the screen only
   when a dispense modal (collect clues) is about to open and would hide the
   board; a win with no clue card or item dispensed pins the stamp over the
   player's spot on the 3D board. Losses and CPU banners stay on the board.
   ============================================================ */
import * as THREE from "three";
import { Sfx } from "./sfx.js";

const BANNER_MS = 3000; // matches the CSS animation length (@keyframes encBanner)

export class EncounterFX {
  constructor(scene) {
    this.scene = scene;
    this.root = document.createElement("div");
    this.root.id = "fx-root";
    document.body.appendChild(this.root);
  }

  /* outcome: "win" | "loss" · sound: play the ding/thud (kept quiet for
     CPU encounters so a human player can tell their own results apart).
     screen: place the banner in 2D at the top of the screen (above any open
     modal) instead of pinning it to the board cell. */
  finale(cellIndex, outcome, sound = true, screen = false) {
    const c = this.scene.cells[cellIndex];
    if (!c) return;
    const win = outcome === "win";
    this.scene.cellFinale(cellIndex, win ? 0x37ff9a : 0xff3b30);
    this.banner(c, win, screen);
    if (sound) (win ? Sfx.ding() : Sfx.thud());
  }

  /* Big fading text pinned above the encounter cell (3D-projected) or, in
     screen mode, fixed at the top of the viewport. */
  banner(cell, win, screen = false) {
    const el = document.createElement("div");
    el.className = "enc-banner " + (win ? "win" : "lose") + (screen ? " screen" : "");
    el.textContent = win ? "ENCOUNTER WON" : "ENCOUNTER LOST";
    this.root.appendChild(el);

    let raf = null, onResize = null;
    if (screen) {
      // 2D placement: centred above the open modal's top edge (or the top of
      // the viewport when no modal is up) — never behind it
      const place = () => {
        const box = document.querySelector(".modal-backdrop .modal-box");
        const r = box ? box.getBoundingClientRect() : null;
        el.style.left = "50%";
        el.style.top = (r ? Math.max(24, r.top - 26) : 24) + "px";
      };
      place();
      setTimeout(place, 0); // the collect-clues modal may open right after this
      onResize = place;
      window.addEventListener("resize", onResize);
    } else {
      // A little above the tile's top surface, so it reads as floating over the
      // encounter area rather than standing on the street.
      const world = new THREE.Vector3(cell.x, cell.ytop + 3.4, cell.z);
      const v = new THREE.Vector3();
      const place = () => {
        v.copy(world).project(this.scene.camera);
        const behind = !isFinite(v.x) || !isFinite(v.y) || v.z > 1 || v.z < -1;
        const w = this.scene.renderer.domElement.clientWidth;
        const h = this.scene.renderer.domElement.clientHeight;
        el.style.visibility = behind ? "hidden" : "visible";
        el.style.left = (v.x * 0.5 + 0.5) * w + "px";
        el.style.top = (-v.y * 0.5 + 0.5) * h + "px";
      };
      const loop = () => { place(); raf = requestAnimationFrame(loop); };
      loop();
    }
    const kill = () => {
      if (raf) cancelAnimationFrame(raf);
      if (onResize) window.removeEventListener("resize", onResize);
      el.remove();
    };
    el.addEventListener("animationend", kill);
    setTimeout(kill, BANNER_MS + 400); // safety net if animationend is missed
  }
}