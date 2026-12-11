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
     CPU encounters so the human can tell their own results apart). */
  finale(cellIndex, outcome, sound = true) {
    const c = this.scene.cells[cellIndex];
    if (!c) return;
    const win = outcome === "win";
    this.scene.cellFinale(cellIndex, win ? 0x37ff9a : 0xff3b30);
    this.banner(c, win);
    if (sound) (win ? Sfx.ding() : Sfx.thud());
  }

  /* Big fading text pinned above the encounter cell. */
  banner(cell, win) {
    const el = document.createElement("div");
    el.className = "enc-banner " + (win ? "win" : "lose");
    el.textContent = win ? "ENCOUNTER WON" : "ENCOUNTER LOST";
    this.root.appendChild(el);

    // A little above the tile's top surface, so it reads as floating over the
    // encounter area rather than standing on the street.
    const world = new THREE.Vector3(cell.x, cell.ytop + 3.4, cell.z);
    const v = new THREE.Vector3();
    let raf = null;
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
    const kill = () => { if (raf) cancelAnimationFrame(raf); el.remove(); };
    el.addEventListener("animationend", kill);
    setTimeout(kill, BANNER_MS + 400); // safety net if animationend is missed
  }
}
