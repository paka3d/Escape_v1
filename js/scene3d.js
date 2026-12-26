/* ============================================================
   ESCAPE FROM NEW YORK — three.js scene
   The island, bridges, wall and water come from the user's 3D model
   (assets/Escape_NY_GameBoard_v1.glb); the landmark buildings on the
   orange clue tiles come from assets/Escape_NY_Locations_v1.glb (their
   node transforms are board-world coordinates already — mounted as-is).
   Everything else — lights, bridge mine lights + numbers, dice tray,
   helis, pieces, highlights — is generated in code.
   ============================================================ */
import * as THREE from "three";
import { OrbitControls } from "../assets/OrbitControls.js";
import { GLTFLoader } from "../assets/GLTFLoader.js";
import { BOARD, BRIDGES, pieceGroundY } from "./board.js";
import { setupPostFX } from "./postfx.js";
import { HeliAudio } from "./heli-audio.js";

/* ---------- small canvas-texture helpers ---------- */
function makeCanvas(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function roundRectPath(g, x, y, w, h, r) {
  if (typeof g.roundRect === "function") { g.beginPath(); g.roundRect(x, y, w, h, r); return; }
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
/* single knob for in-scene text bubble size (world units per canvas pixel) */
const BUBBLE_SCALE = 0.020;
/* red used to strike out eliminated players' name plates on the board */
const STRIKE_COLOR = "#ff5a4a";
/* How strongly the landmark buildings glow by their own baked textures.
   The night scene lights them dimly otherwise; using each building's
   base-colour map as its emissive map makes them self-lit (bright texture
   areas — windows, plazas — also feed the bloom pass). Raise toward 1.0 for
   a flatter, fully texture-lit look; 0 keeps the old lighting-only look. */
const LANDMARK_EMISSIVE = 0.55;
function textSprite(text, opts = {}) {
  const { size = 44, color = "#f5f7fa", bg = "rgba(8,10,14,0.82)", border = "#d9a520", pad = 18, font = "bold", scale = BUBBLE_SCALE } = opts;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  ctx.font = `${font} ${size}px "Arial Black", Arial, sans-serif`;
  const tw = Math.ceil(ctx.measureText(text).width);
  c.width = tw + pad * 2; c.height = size + pad * 2;
  const g = c.getContext("2d");
  g.fillStyle = bg;
  g.strokeStyle = border; g.lineWidth = 4;
  const r = 14;
  roundRectPath(g, 3, 3, c.width - 6, c.height - 6, r);
  g.fill(); g.stroke();
  g.font = `${font} ${size}px "Arial Black", Arial, sans-serif`;
  g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle";
  g.fillText(text, c.width / 2, c.height / 2 + 2);
  if (opts.strike) {
    // cross the name out: a thick red line through the text
    const tw = g.measureText(text).width;
    g.strokeStyle = STRIKE_COLOR;
    g.lineWidth = Math.max(3, size / 7);
    g.beginPath();
    g.moveTo(c.width / 2 - tw / 2 - 6, c.height / 2 + 2);
    g.lineTo(c.width / 2 + tw / 2 + 6, c.height / 2 + 2);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false });
  const s = new THREE.Sprite(m);
  s.scale.set(c.width * scale, c.height * scale, 1);
  return s;
}
function windowTexture() {
  return makeCanvas(128, 256, (g) => {
    g.fillStyle = "#14171e"; g.fillRect(0, 0, 128, 256);
    for (let y = 8; y < 250; y += 14) {
      for (let x = 8; x < 122; x += 16) {
        const lit = Math.random() < 0.42;
        g.fillStyle = lit ? (Math.random() < 0.75 ? "#ffd97a" : "#8fd0ff") : "#0a0c10";
        g.fillRect(x, y, 9, 7);
      }
    }
  });
}

/* ---------- shared materials ---------- */
const MATS = {};
function initMats(winTex) {
  MATS.steel = new THREE.MeshStandardMaterial({ color: 0x39404d, roughness: 0.6, metalness: 0.5 });
  MATS.gold = new THREE.MeshStandardMaterial({ color: 0xd9a520, roughness: 0.4, metalness: 0.6, emissive: 0x6b4c0c, emissiveIntensity: 0.5 });
  MATS.glass = new THREE.MeshStandardMaterial({ color: 0x9fd7e8, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.55 });
  MATS.mine = new THREE.MeshStandardMaterial({ color: 0x221100, emissive: 0xff7722, emissiveIntensity: 1.5 });
  MATS.hl = new THREE.MeshBasicMaterial({ color: 0x37ff9a, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false });
  MATS.hlWarn = new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false });
  MATS.path = new THREE.MeshBasicMaterial({ color: 0x37ff9a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  MATS.black = new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1 });
}

function pipTexture(value) {
  const PIPS = { 1: [[.5, .5]], 2: [[.3, .3], [.7, .7]], 3: [[.28, .28], [.5, .5], [.72, .72]],
    4: [[.3, .3], [.7, .3], [.3, .7], [.7, .7]], 5: [[.3, .3], [.7, .3], [.5, .5], [.3, .7], [.7, .7]],
    6: [[.3, .25], [.7, .25], [.3, .5], [.7, .5], [.3, .75], [.7, .75]] };
  return makeCanvas(128, 128, (g) => {
    g.fillStyle = "#171a21"; g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "#d9a520"; g.lineWidth = 5;
    g.strokeRect(5, 5, 118, 118);
    g.fillStyle = "#f3d98b";
    for (const [px, py] of PIPS[value]) {
      g.beginPath(); g.arc(px * 128, py * 128, 11, 0, Math.PI * 2); g.fill();
    }
  });
}
const FACE_ORDER = [3, 4, 1, 6, 2, 5]; // +x,-x,+y,-y,+z,-z
const FACE_QUAT = (() => {
  const q = {};
  const up = new THREE.Vector3(0, 1, 0);
  const normals = [new THREE.Vector3(1,0,0), new THREE.Vector3(-1,0,0), new THREE.Vector3(0,1,0),
    new THREE.Vector3(0,-1,0), new THREE.Vector3(0,0,1), new THREE.Vector3(0,0,-1)];
  for (let i = 0; i < 6; i++) {
    const v = FACE_ORDER[i];
    const n = normals[i];
    const dot = n.dot(up);
    if (dot > 0.999) q[v] = new THREE.Quaternion();
    else if (dot < -0.999) q[v] = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    else {
      const axis = new THREE.Vector3().crossVectors(n, up).normalize();
      q[v] = new THREE.Quaternion().setFromAxisAngle(axis, Math.acos(THREE.MathUtils.clamp(dot, -1, 1)));
    }
  }
  return q;
})();

/* Dithered-alpha shader patch for the two baked materials that ship with
   glTF alphaMode = BLEND (East Side, Bellview Hospital). Blending sorts badly
   and reads as see-through bands on the facades; a dithered cutout instead
   discards fragments whose texture alpha falls below a per-pixel dither
   threshold (interleaved-gradient noise). The alpha sampled is the building's
   own base-colour map — the same texture the .png stores it in — so the
   transparency comes straight from the PNG's alpha channel, with no blending
   and no sort artefacts. */
const DITHER_ALPHA_RE = /east.?side|bellview/i;

function patchDitheredAlpha(m) {
  if (!m || m.userData.dithered) return;
  m.userData.dithered = true;
  // dithered cutout runs in the opaque pass: no blending, depth stays exact
  m.transparent = false;
  m.alphaTest = 0;
  m.depthWrite = true;
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = `
      // interleaved-gradient noise -> per-pixel dither threshold in (0,1)
      float landmarkDither(vec2 frag) {
        return fract(52.98224 * fract(dot(frag, vec2(0.06711056, 0.00583715))));
      }
    ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      `#include <map_fragment>
       // dithered alpha: drop texels whose PNG alpha is below the dither threshold
       if (sampledDiffuseColor.a < landmarkDither(gl_FragCoord.xy)) discard;`
    );
  };
  // distinct program cache key, else three.js may share the unpatched program
  m.customProgramCacheKey = () => "landmark-dither";
  m.needsUpdate = true;
}

/* Prepare every landmark building material at mount time:

   · Dithered alpha on the two BLEND materials (East Side, Bellview Hospital) —
     see patchDitheredAlpha().
   · Force OPAQUE on the rest: their glTF alphaMode is OPAQUE and the bakes'
     stray transparent texels are export artefacts; blending would punch holes.
   · Give each material an emissive glow made from its own baked base-colour
     texture: the buildings read as lit from within instead of catching only
     the ambient/moon light. Textures are reused as emissive maps (same sRGB
     colour space), so dark parts of a bake stay dark and bright parts shine. */
function makeLandmarksEmissive(root) {
  let dithered = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if (DITHER_ALPHA_RE.test(m.name || "")) { patchDitheredAlpha(m); dithered++; }
      else if (m.transparent) {              // BLEND alpha artefact — see above
        m.transparent = false;
        m.alphaTest = 0;
        m.needsUpdate = true;
      }
      if (!m.map) continue;                    // only textured building materials
      if (m.emissiveMap === m.map) continue;   // already done (shared material)
      m.emissiveMap = m.map;
      m.emissive.setRGB(1, 1, 1);
      m.emissiveIntensity = LANDMARK_EMISSIVE;
      m.needsUpdate = true;                     // emissive map changes the shader define
    }
  });
  if (!dithered) console.warn("[scene] no BLEND-alpha landmark material matched for dithered alpha (East Side / Bellview Hospital) — check material names in the locations GLB.");
}

/* ---------- piece (player mini) builders ---------- */
function makePieceMesh(colorHex, hat) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.6 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x22252d, roughness: 0.8 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xc9a086, roughness: 0.7 });
  // legs
  for (const sx of [-0.14, 0.14]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.62, 8), darkMat);
    leg.position.set(sx, 0.31, 0); g.add(leg);
  }
  // torso
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.5, 6, 12), bodyMat);
  torso.position.y = 0.95; g.add(torso);
  // arms
  for (const sx of [-0.34, 0.34]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.55, 8), bodyMat);
    arm.position.set(sx, 0.95, 0); arm.rotation.z = sx > 0 ? -0.25 : 0.25; g.add(arm);
  }
  // head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 14), skinMat);
  head.position.y = 1.52; g.add(head);
  // hat variants
  if (hat === "cap") { // Snake — flat cap
    const h = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2.4), darkMat);
    h.position.y = 1.6; h.scale.y = 0.7; g.add(h);
  } else if (hat === "visor") { // Brain — round visor
    const h = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.045, 8, 20), MATS.gold);
    h.position.set(0, 1.54, 0.14); h.rotation.x = Math.PI / 2.4; g.add(h);
  } else if (hat === "cabbie") { // Cabbie — cap with brim
    const h = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.14, 12), new THREE.MeshStandardMaterial({ color: 0x6a4a1f, roughness: 0.8 }));
    h.position.y = 1.68; g.add(h);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.22), darkMat);
    brim.position.set(0, 1.64, 0.2); g.add(brim);
  } else { // Duke — top hat
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 16), darkMat);
    brim.position.y = 1.7; g.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.34, 16), darkMat);
    crown.position.y = 1.88; g.add(crown);
  }
  g.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
  return g;
}

/* ---------- helicopter ---------- */
/* Chopper.glb template, fetched once and cloned per heli. */
let _chopperTemplate = null;
let _chopperLoading = null;
function loadChopperTemplate() {
  if (_chopperTemplate) return Promise.resolve(_chopperTemplate);
  if (_chopperLoading) return _chopperLoading;
  _chopperLoading = fetch("assets/Chopper.glb")
    .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.arrayBuffer(); })
    .then((buf) => new Promise((res, rej) => new GLTFLoader().parse(buf, "", (g) => res(g.scene), rej)))
    .then((scene) => { _chopperTemplate = scene; return scene; })
    .catch((err) => { _chopperLoading = null; throw err; });
  return _chopperLoading;
}

/* ============================================================
   Scene3D
   ============================================================ */
export class Scene3D {
  constructor(container, gltfScene, locScene = null) {
    this.container = container;
    this.board = BOARD;
    this.cells = BOARD.cells;
    this.pieces = new Map();      // playerId -> {group, ring, badge}
    this.anims = [];              // active tweens
    this.pulse = 0;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x04060c);
    scene.fog = new THREE.FogExp2(0x05080f, 0.004);
    this.scene = scene;

    // The board is much wider than the old grid (island ~103u long). The
    // game-start framing is picked per viewport by applyStartCamera():
    // wide screens keep the reference shot (high, near top-down from the south
    // — the island's long axis runs left-to-right, the bridges fan out along
    // the bottom of the screen, dice tray in view); narrow/portrait screens
    // (phones) get an adjusted start angle — see that method.
    // Island bounding box (corners) — used to fit the camera for portrait.
    // The landmark buildings are part of the island's silhouette now, so
    // their box is unioned in too (tall towers must not be cropped).
    const _box = new THREE.Box3().setFromObject(gltfScene);
    if (locScene) {
      locScene.updateMatrixWorld(true);
      _box.union(new THREE.Box3().setFromObject(locScene));
    }
    this._islandCorners = [];
    for (const x of [_box.min.x, _box.max.x])
      for (const y of [_box.min.y, _box.max.y])
        for (const z of [_box.min.z, _box.max.z])
          this._islandCorners.push(new THREE.Vector3(x, y, z));

    const camera = new THREE.PerspectiveCamera(48, container.clientWidth / container.clientHeight, 0.5, 900);
    this.camera = camera;
    this.CAM_TARGET = new THREE.Vector3(-0.9, 0, 5);
    this.CAM_POS = new THREE.Vector3(-3.8, 87.4, 22.9);
    this.applyStartCamera();
    camera.position.copy(this.CAM_POS);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 10;
    controls.maxDistance = 260;
    controls.target.copy(this.CAM_TARGET);
    this.controls = controls;

    // cinematic post-processing: a little bloom, depth of field that blurs
    // the background around the player's piece (strong when the camera is
    // close, the piece itself always stays sharp), and a vignette (js/postfx.js)
    this.postfx = setupPostFX(renderer, scene, camera, () => {
      if (this._focusPieceId === null || this._focusPieceId === undefined) return null;
      const p = this.pieces.get(this._focusPieceId);
      return p ? p.group : null;
    });
    this._focusPieceId = null;

    this.initLights();
    initMats(windowTexture());
    this.buildOcean();
    this.addBoard(gltfScene);
    this.addLandmarks(locScene);
    this.buildBridgeFx();
    this.buildWallLabel();
    this.buildSky();
    this.buildDiceTray();

    // helis — Chopper.glb model, cloned per heli; animated in tick()
    this.helis = [this.makeChopperHeli(0), this.makeChopperHeli(1)];
    this.helis[1].group.scale.setScalar(0.85);
    this.helis.forEach(h => scene.add(h.group));
    // invisible click target per heli — a sphere bigger than the airframe so the
    // patrol birds are easy to click (opacity 0 keeps it out of the picture)
    const heliHitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    this.helis.forEach(h => {
      h.hit = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 8), heliHitMat);
      h.group.add(h.hit);
    });

    // highlight containers
    this.hlGroup = new THREE.Group(); scene.add(this.hlGroup);
    this.pathGroup = new THREE.Group(); scene.add(this.pathGroup);
    this._overlays = { hl: [], path: [] };

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.cellMeshes = this.cells.filter(c => c.mesh).map(c => c.mesh);

    this.clock = new THREE.Clock();
    this._onResize = () => this.resize();
    window.addEventListener("resize", this._onResize);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  initLights() {
    const s = this.scene;
    s.add(new THREE.AmbientLight(0x33415c, 0.85));
    s.add(new THREE.HemisphereLight(0x2a3c66, 0x0a0d12, 0.5));
    const moon = new THREE.DirectionalLight(0xa8c0ff, 1.6);
    moon.position.set(-60, 90, -45);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    moon.shadow.camera.left = -70; moon.shadow.camera.right = 70;
    moon.shadow.camera.top = 70; moon.shadow.camera.bottom = -70;
    moon.shadow.camera.far = 300;
    s.add(moon);
    // warm pool lights spread across the wide island
    const warm1 = new THREE.PointLight(0xffc37a, 90, 80, 2);
    warm1.position.set(-8, 8, 0);
    const warm2 = new THREE.PointLight(0xffc37a, 90, 80, 2);
    warm2.position.set(42, 8, 0);
    s.add(warm1, warm2);
    // cool fill from the opposite side — lifts the shadowed faces of the island
    const fill = new THREE.DirectionalLight(0x6f8ac8, 0.7);
    fill.position.set(80, 60, 55);
    s.add(fill);
  }

  buildOcean() {
    // Large open-water plane under the model's own water sheet (top at y=-0.65),
    // matching its dark tone so the seam disappears.
    const water = new THREE.Mesh(
      new THREE.PlaneGeometry(600, 600),
      new THREE.MeshStandardMaterial({ color: 0x000509, roughness: 0.32, metalness: 0.2 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = -0.66;
    water.receiveShadow = true;
    this.scene.add(water);
  }

  /* Mount the user's board model and wire each tile node to a cell. */
  addBoard(gltfScene) {
    this.gltfScene = gltfScene;
    this.scene.add(gltfScene);
    gltfScene.updateMatrixWorld(true);
    for (const c of this.cells) {
      const node = gltfScene.getObjectByName(c.g);
      if (node) {
        c.node = node;
        c.mesh = node.isMesh ? node : null;
      }
    }
    const missing = this.cells.filter(c => !c.mesh);
    if (missing.length) console.warn("[scene] tiles not found in model:", missing.map(c => c.g).join(", "));
  }

  /* Mount the landmark building models (assets/Escape_NY_Locations_v1.glb).
     Their node transforms are board-world coordinates already (the models
     were placed against the board in Blender), so the scene is added as-is.
     The P1–P4 standing anchors were collected by board.js analyzeLocations()
     and stored on the matching cells (cell.anchors) — piece placement reads
     them via pieceStandPos(). */
  addLandmarks(locScene) {
    this.landmarkScene = locScene || null;
    if (!locScene) {
      console.warn("[scene] no landmark building model loaded — pieces will stand at landmark tile centres.");
      return;
    }
    makeLandmarksEmissive(locScene);
    this.scene.add(locScene);
    locScene.updateMatrixWorld(true);
  }

  /* Where a piece with the given numeric player id stands on a cell.
     Landmark (orange) cells carry the building's P1–P4 anchor points, so a
     piece never ends up inside the landmark building — each player id owns
     one anchor (id 0 → P1, 1 → P2, …), which also keeps pieces apart when
     several of them share a tile. Every other cell stands at its centre.
     The height is always the cell's own ground level (pieceGroundY), so
     pieces sit on the tile surface exactly as before. */
  pieceStandPos(cellIndex, slot = 0) {
    const c = this.cells[cellIndex];
    const anchors = c && c.anchors;
    if (anchors && anchors.length) {
      const s = ((Number.isFinite(slot) ? slot : 0) % anchors.length + anchors.length) % anchors.length;
      const p = anchors[s];
      return new THREE.Vector3(p[0], pieceGroundY(c), p[2]);
    }
    return new THREE.Vector3(c.x, pieceGroundY(c), c.z);
  }

  /* Bridge mine lights (same blinking orange beacons as before) + the yellow
     bridge numbers, placed on each bridge's road centerline. */
  buildBridgeFx() {
    this.bridgeFx = new THREE.Group();
    this.scene.add(this.bridgeFx);
    const sphereGeo = new THREE.SphereGeometry(0.13, 8, 8);
    for (const b of BRIDGES) {
      b.lights = [];
      for (const p of b.lightsPos) {
        const l = new THREE.Mesh(sphereGeo, MATS.mine.clone());
        l.position.set(p[0], p[1], p[2]);
        this.bridgeFx.add(l);
        b.lights.push(l);
      }
      // yellow bridge number at the island end of the road
      const num = textSprite(String(b.id), { size: 84, pad: 14, color: "#ffe14d", border: "#d9a520", bg: "rgba(5,7,12,0.8)" });
      num.position.set(b.numPos[0], b.numPos[1], b.numPos[2]);
      this.bridgeFx.add(num);
      b.numSprite = num;
      const sub = textSprite("MINES ACTIVE", { size: 15, pad: 6, color: "#ffb020", border: "#5a3c08", bg: "rgba(5,7,12,0.6)" });
      sub.position.set(b.numPos[0], b.numPos[1] - 1.5, b.numPos[2]);
      this.bridgeFx.add(sub);
      b.subSprite = sub;
    }
  }

  /* Green label next to the containment wall, identifying it.
     Placed over the water just outside the wall's south shore (the wall edge
     runs at z≈24 there), so it reads clearly from the default camera. */
  buildWallLabel() {
    const label = textSprite("CONTAINMENT WALL", {
      size: 34, pad: 14, color: "#39d97a", border: "#2f9e63", bg: "rgba(3,10,6,0.75)"
    });
    label.position.set(-12, 2.4, 27.8);
    this.scene.add(label);
  }

  buildSky() {
    // stars
    const n = 900;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const r = 260 + Math.random() * 120;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.random() * Math.PI * 0.45;
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = r * Math.cos(ph);
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xbfd0ff, size: 0.9, sizeAttenuation: true, transparent: true, opacity: 0.8 }));
    this.scene.add(stars);
    // moon
    const moon = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 20),
      new THREE.MeshBasicMaterial({ color: 0xdfe9ff }));
    moon.position.set(-120, 130, -160);
    this.scene.add(moon);
  }

  buildDiceTray() {
    const tray = new THREE.Group();
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 0.5, 24), MATS.steel);
    base.position.y = 0.25;
    base.receiveShadow = true;
    tray.add(base);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.16, 8, 32), MATS.gold);
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.5;
    tray.add(rim);
    const label = textSprite("DICE TRAY — EVERY ROLL HAPPENS HERE", { size: 18, pad: 8, scale: BUBBLE_SCALE, color: "#ffd97a" });
    label.position.y = 2.2;
    tray.add(label);
    // Below Bridge 3, in the open water past the containment wall — off the
    // board itself, yet on the default camera side so every roll is visible.
    // (Bridge 3 crosses at x≈-23.4, z≈17.8→24.2; the wall ends at z≈24.6.)
    tray.position.set(-23.5, -0.65, 30);
    this.scene.add(tray);
    this.trayPos = tray.position.clone();
    this.trayPos.y = tray.position.y + 0.6;

    // two dice
    this.dice = [];
    for (let i = 0; i < 2; i++) {
      const mats = FACE_ORDER.map(v => new THREE.MeshStandardMaterial({ map: pipTexture(v), roughness: 0.5 }));
      const d = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 1.1), mats);
      d.castShadow = true;
      d.visible = false;
      this.scene.add(d);
      this.dice.push(d);
    }
  }

  /* ---------- pieces ---------- */
  addPiece(id, colorHex, name, hat) {
    const g = new THREE.Group();
    const body = makePieceMesh(colorHex, hat);
    g.add(body);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.95, 32),
      new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03;
    g.add(ring);
    const plateOpts = { size: 20, pad: 8, scale: BUBBLE_SCALE, color: "#" + new THREE.Color(colorHex).getHexString() };
    const plate = textSprite(name, plateOpts);
    plate.position.y = 2.5;
    g.add(plate);
    const badge = textSprite("★ PRESIDENT / TAPE", { size: 16, pad: 6, scale: BUBBLE_SCALE, color: "#ffd97a", border: "#ffd97a" });
    badge.position.y = 3.4;
    badge.visible = false;
    g.add(badge);
    this.scene.add(g);
    this.pieces.set(id, { group: g, ring, badge, body, plate, plateText: name, plateOpts });
    return this.pieces.get(id);
  }
  setPiecePos(id, cellIndex, y) {
    const p = this.pieces.get(id);
    if (!p) return;
    const pos = this.pieceStandPos(cellIndex, typeof id === "number" ? id : 0);
    if (y === undefined) y = pos.y;
    p.group.position.set(pos.x, y, pos.z);
  }
  setActive(id) {
    for (const [pid, p] of this.pieces) {
      p.ring.visible = (pid === id);
      if (pid === id) p.ring.material.opacity = 1;
    }
  }
  /* Which piece the depth of field should focus on — the player's game
     piece on the board (the game sets this at turn start). */
  setFocusPiece(id) {
    this._focusPieceId = (this.pieces.has(id)) ? id : null;
  }
  setBadge(id, visible) {
    const p = this.pieces.get(id);
    if (p) p.badge.visible = visible;
  }
  /* Cross out an eliminated player's name plate on the board (solo: the CPU
     bosses) so it is obvious at a glance that they are no longer active. */
  setPieceOut(id) {
    const p = this.pieces.get(id);
    if (!p || p.plateOut) return;
    p.plateOut = true;
    const struck = textSprite(p.plateText, { ...p.plateOpts, strike: true });
    struck.position.copy(p.plate.position);
    const oldMap = p.plate.material.map;
    p.group.remove(p.plate);
    p.plate.material.dispose();
    if (oldMap) oldMap.dispose();
    p.group.add(struck);
    p.plate = struck;
  }

  /* ---------- highlighting ----------
     Tiles are irregular polygons, so highlights are thin copies of the tile's
     own geometry, lifted just above its top face. */
  _setOverlay(key, indices, mat, group, lift) {
    for (const m of this._overlays[key]) if (m.parent) m.parent.remove(m);
    this._overlays[key] = [];
    for (const i of indices) {
      const c = this.cells[i];
      if (!c || !c.mesh) continue;
      const m = new THREE.Mesh(c.mesh.geometry, mat);
      m.matrixAutoUpdate = false;
      c.node.updateWorldMatrix(true, false);
      m.matrix.copy(c.node.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(0, lift, 0));
      m.renderOrder = 5;
      group.add(m);
      this._overlays[key].push(m);
    }
  }
  setHighlights(indices, mode = "ok") {
    this._setOverlay("hl", indices, mode === "ok" ? MATS.hl : MATS.hlWarn, this.hlGroup, 0.06);
  }
  setPath(cellIndices) {
    this._setOverlay("path", cellIndices, MATS.path, this.pathGroup, 0.05);
  }
  /* Board variation: a blacked-out tile collapses into a black slab. */
  markRemoved(cells) {
    for (const c of cells) {
      c.removed = true;
      if (c.node) {
        c.node.scale.y = 0.22;
        if (c.mesh && c.mesh.material) c.mesh.material = MATS.black;
      }
      // a few black chunks around the collapsed slab
      const topY = c.nodeY + (c.ytop - c.nodeY) * 0.22;
      for (let k = 0; k < 4; k++) {
        const s = 0.18 + ((c.index * 31 + k * 17) % 10) * 0.02;
        const chunk = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.8, s), MATS.black);
        chunk.position.set(c.x + (Math.sin(c.index * 7.3 + k * 2.1) * 0.7), topY + s * 0.3, c.z + (Math.cos(c.index * 5.1 + k * 3.7) * 0.7));
        chunk.rotation.y = c.index + k;
        this.scene.add(chunk);
      }
      // hazard sign: marks the blacked-out block as a dead end
      const sign = textSprite("DEAD END", { size: 16, pad: 6, scale: BUBBLE_SCALE * 0.9, color: "#ff8080", border: "#ff5a4a" });
      sign.position.set(c.x, topY + 1.7, c.z);
      this.scene.add(sign);
    }
  }
  flashCell(cellIndex, color = 0xff4444) {
    const c = this.cells[cellIndex];
    const light = new THREE.PointLight(color, 60, 14, 2);
    light.position.set(c.x, c.ytop + 3, c.z);
    this.scene.add(light);
    this.anims.push({ t: 0, dur: 0.6, update: (dt, now, k) => { light.intensity = 60 * (1 - k); }, end: () => this.scene.remove(light) });
  }

  /* Big finisher flash for an ending encounter (win = green, loss = red):
     a strong burst of light over the tile, a shockwave ring expanding
     across the street, and the tile itself glowing in the result color.
     Runs ~2.4 s through the shared anim system. */
  cellFinale(cellIndex, color = 0xff3333) {
    const c = this.cells[cellIndex];
    if (!c) return;
    const group = new THREE.Group();
    this.scene.add(group);

    // strong point light over the tile — sharp spike, then a decaying double pulse
    const light = new THREE.PointLight(color, 0, 34, 2);
    light.position.set(c.x, c.ytop + 2.5, c.z);
    group.add(light);

    // shockwave ring expanding across the surface
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.85, 1.0, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(c.x, c.ytop + 0.1, c.z);
    ring.renderOrder = 6;
    group.add(ring);

    // the tile itself glowing in the result color (a copy of its own geometry,
    // lifted just off the surface — the GLB material is left untouched)
    let tint = null;
    if (c.mesh) {
      const tintMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
      tint = new THREE.Mesh(c.mesh.geometry, tintMat);
      tint.matrixAutoUpdate = false;
      c.node.updateWorldMatrix(true, false);
      tint.matrix.copy(c.node.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(0, 0.1, 0));
      tint.renderOrder = 7;
      group.add(tint);
    }

    this.anims.push({
      t: 0, dur: 2.4,
      update: (dt, now, k) => {
        const spike = Math.exp(-k * 6.5);
        const pulse = 0.3 * Math.exp(-k * 2.2) * (0.55 + 0.45 * Math.sin(k * 26));
        light.intensity = 150 * Math.max(0, spike + pulse);
        const rk = Math.min(1, k * 1.5);
        const s = 1 + rk * 9;
        ring.scale.set(s, s, 1);
        ringMat.opacity = 0.9 * (1 - rk) * Math.min(1, k * 10);
        if (tint) {
          const inK = Math.min(1, k * 8);
          const outK = Math.max(0, 1 - (k - 0.45) / 0.55);
          tint.material.opacity = 0.5 * inK * outK;
        }
        return false;
      },
      end: () => {
        this.scene.remove(group);
        ring.geometry.dispose();
        ringMat.dispose();
        if (tint) tint.material.dispose();
      },
    });
  }

  /* Depth of field: focus on the player's piece; the closer the camera,
     the stronger (shallow, creamy) the focus gets. */
  updatePostFX(dt) {
    const fx = this.postfx;
    if (!fx) return;
    let target = null;
    if (this._focusPieceId !== null) {
      const p = this.pieces.get(this._focusPieceId);
      if (p) target = p.group.position;
    }
    if (!target) target = this.controls.target; // no piece yet (title screen)
    const dist = this.camera.position.distanceTo(target);
    // 1 when the camera is right on top of the piece, 0 at a wide view
    // (the controls clamp the camera to a 10-unit minimum distance)
    const closeness = 1 - THREE.MathUtils.smoothstep(dist, 16, 42);
    fx.setDof(dist, closeness, dt);
  }

  /* ---------- camera ---------- */
  /* Pick the "home" framing for the current viewport. Called at startup and
     again on every resize (so ⌂ CAMERA always restores a view that fits the
     screen, whatever orientation the device is in):

     · wide / landscape — the reference framing: high, near top-down from the
       south; the island's long axis runs across the screen, the bridges fan
       out along the bottom, the dice tray is in view.

     · narrow / portrait (phones, tablets held tall) — the island is ~103u
       long and only ~49u deep, so it can never fit a tall frame seen from
       the south. The camera swings around to the west side instead: the
       island's long axis then runs top-to-bottom (north tip up, like a map),
       still high (like the desktop reference) so the board stays readable.
       The distance is solved by projection: pull back until every corner of
       the island's bounding box lands inside 95% of the frame, for THIS
       aspect ratio (perspective makes the far corners wider, so a plain
       bounding-sphere fit is not enough on the narrowest phones). */
  applyStartCamera() {
    const aspect = this.container.clientWidth / Math.max(1, this.container.clientHeight);
    const TARGET = new THREE.Vector3(-0.9, 0, 5);
    if (aspect >= 1.25) {
      this.camera.fov = 48;
      this.CAM_TARGET.copy(TARGET);
      this.CAM_POS.set(-3.8, 87.4, 22.9);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      return;
    }
    const fov = 52;
    this.camera.fov = fov;
    const phi = THREE.MathUtils.degToRad(-65.4); // camera west-south of the island
    const el  = THREE.MathUtils.degToRad(78);    // near top-down, like the desktop reference
    const dir = new THREE.Vector3(
      Math.sin(phi) * Math.cos(el),
      Math.sin(el),
      Math.cos(phi) * Math.cos(el)
    );
    let dist = (60 / Math.tan(fov * Math.PI / 360)) * 1.05; // bounding-sphere start
    const corners = this._islandCorners || [];
    const v = new THREE.Vector3();
    for (let i = 0; i < 6; i++) {
      this.CAM_TARGET.copy(TARGET);
      this.CAM_POS.copy(TARGET).addScaledVector(dir, dist);
      this.camera.position.copy(this.CAM_POS);
      this.camera.aspect = aspect;
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld(); // project() needs matrixWorldInverse
      let m = 0;
      for (const c of corners) {
        v.copy(c).project(this.camera);
        m = Math.max(m, Math.abs(v.x), Math.abs(v.y));
      }
      if (!m || m <= 0.95) break;
      dist = Math.min(260, dist * (m / 0.95)); // stay inside controls.maxDistance (260)
    }
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  flyToCell(cellIndex, dist = 30) {
    const c = this.cells[cellIndex];
    const target = new THREE.Vector3(c.x, c.ytop, c.z);
    const camPos = new THREE.Vector3(c.x - 14, dist * 0.75, c.z + dist * 0.7);
    this._camTween = { t: 0, dur: 0.9, fromT: this.controls.target.clone(), toT: target, fromC: this.camera.position.clone(), toC: camPos };
  }
  resetCamera() {
    this._camTween = { t: 0, dur: 1.0, fromT: this.controls.target.clone(), toT: this.CAM_TARGET.clone(),
      fromC: this.camera.position.clone(), toC: this.CAM_POS.clone() };
  }
  /* Stop any in-progress camera animation so the view stays exactly where it is. */
  cancelCameraTween() {
    if (this._camTween) this._camTween = null;
  }

  /* ---------- interaction ---------- */
  raycastCell(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.cellMeshes, false);
    if (!hits.length) return -1;
    const hit = hits[0].object;
    const c = this.cells.find(cc => cc.mesh === hit || cc.node === hit);
    return c ? c.index : -1;
  }

  /* Index of the patrol helicopter under the pointer, or -1. The invisible
     hit spheres are big enough to click comfortably at any camera distance. */
  raycastHelis(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.helis.map(h => h.hit), false);
    if (!hits.length) return -1;
    return this.helis.findIndex(h => h.hit === hits[0].object);
  }

  /* ---------- animations ---------- */
  animatePiece(id, cellIndices, speed = 5, onDone) {
    const p = this.pieces.get(id);
    if (!p) { onDone && onDone(); return; }
    const slot = typeof id === "number" ? id : 0;
    const pts = cellIndices.map(i => this.pieceStandPos(i, slot));
    pts.unshift(p.group.position.clone());
    let seg = 0, segT = 0;
    const segDur = 1 / speed;
    const anim = { t: 0, dur: segDur * (pts.length - 1), update: (dt) => {
      segT += dt;
      while (seg < pts.length - 1 && segT >= segDur) { segT -= segDur; seg++; }
      const a = pts[Math.min(seg, pts.length - 1)], b = pts[Math.min(seg + 1, pts.length - 1)];
      const k = Math.min(segT / segDur, 1);
      p.group.position.lerpVectors(a, b, k);
      p.group.position.y = a.y + Math.sin(k * Math.PI) * 0.5;
      if (seg >= pts.length - 1 && k >= 1) {
        p.group.position.copy(b); p.group.position.y = b.y;
        return true;
      }
      return false;
    }};
    this.anims.push(anim);
    anim.onDone = onDone;
  }

  rollDice(id, values, onDone) {
    // Always roll at the fixed tray (off to the side of the board) so the player
    // can always see the result, no matter where the piece is.
    const base = this.trayPos.clone();
    const spots = [base.clone().add(new THREE.Vector3(-1.6, 0, 1.6)), base.clone().add(new THREE.Vector3(1.5, 0, 1.7))];
    const endQuats = values.map(v => FACE_QUAT[v].clone());
    const d1 = this.dice[0], d2 = this.dice[1];
    d1.visible = d2.visible = true;
    const spin = [new THREE.Vector3(7, 9, 5), new THREE.Vector3(-8, 6, -7)];
    const dice = [d1, d2];
    const start = performance.now() / 1000;
    const dur = 1.1;
    const anim = { t: 0, dur, update: (dt, t) => {
      const k = Math.min((t - start) / dur, 1);
      dice.forEach((d, i) => {
        const lift = Math.sin(k * Math.PI) * 4.5;
        d.position.copy(spots[i]).add(new THREE.Vector3(0, 0.7 + lift, 0));
        if (k < 0.75) {
          d.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dt * spin[i].y));
        } else {
          const blend = (k - 0.75) / 0.25;
          d.quaternion.slerp(endQuats[i], blend * 0.5);
        }
      });
      if (k >= 1) {
        dice.forEach((d, i) => { d.position.copy(spots[i]).add(new THREE.Vector3(0, 0.7, 0)); d.quaternion.copy(endQuats[i]); });
        return true;
      }
      return false;
    }};
    this.anims.push(anim);
    anim.onDone = onDone;
  }

  hideDice() { this.dice.forEach(d => d.visible = false); }

  /* ---------- helicopters ---------- */
  /* One patrol heli built from the Chopper.glb template (fetched once, cloned
     per heli). The clone is wrapped in a yaw pivot so the model's nose (which
     points along -Z in its own space) faces +X, matching the flight code's
     heading formula. Rotor spin axes are read off the geometry (the thin axis
     of each rotor mesh), the red lights blink per-heli out of phase, and the
     spotlight cone gets the dithered-alpha treatment plus a yaw sweep pivot. */
  makeChopperHeli(i) {
    const g = new THREE.Group();
    const h = { group: g, rotor: null, tRotor: null, red: null, conePivot: null,
      phase: i * 2.1, rotorAxis: "z", tRotorAxis: "x" };
    loadChopperTemplate().then((tpl) => {
      const clone = tpl.clone(true);
      const pivot = new THREE.Group();
      pivot.rotation.y = -Math.PI / 2; // nose -Z -> +X
      pivot.add(clone);
      g.add(pivot);
      clone.updateMatrixWorld(true);
      const find = (re) => { let f = null; clone.traverse((o) => { if (!f && re.test(o.name || "")) f = o; }); return f; };
      h.rotor = find(/^Main_Rotor$/i);
      h.tRotor = find(/^Back_Rotor$/i);
      h.red = find(/^Red_Lights$/i);
      const cone = find(/^SpotLight_Cone$/i);
      // spin axis = the geometry's thin axis (blades span two axes, thin in one)
      const thinAxis = (o) => {
        if (!o || !o.isMesh || !o.geometry) return null;
        o.geometry.computeBoundingBox();
        const s = o.geometry.boundingBox.getSize(new THREE.Vector3());
        return "xyz"[[s.x, s.y, s.z].indexOf(Math.min(s.x, s.y, s.z))];
      };
      h.rotorAxis = thinAxis(h.rotor) || "z";
      h.tRotorAxis = thinAxis(h.tRotor) || "x";
      // per-heli material clone so the two red lights blink out of phase
      if (h.red) h.red.traverse((o) => { if (o.isMesh && o.material) o.material = o.material.clone(); });
      // spotlight cone: plain blended transparency — the glTF's own alphaMode
      // (the dithered cutout read noisy on it) — plus a yaw sweep pivot for the
      // scanning motion
      if (cone) {
        const cp = new THREE.Group();
        if (cone.parent) cone.parent.add(cp);
        cp.add(cone);
        h.conePivot = cp;
      }
      clone.traverse((o) => { if (o.isMesh && o !== cone) o.castShadow = true; });
    }).catch((err) => console.warn("[scene] Chopper.glb failed to load — helicopters stay invisible:", err));
    return h;
  }

  /* ---------- frame loop ---------- */
  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.controls.update();
    this.pulse += dt;

    // helis — slow patrol along the waterway, hugging the ring of open water
    // just outside the containment wall (wall spans x ±51.7, z ±24.6), skimming
    // low to scan the water for small boats trying to cross and escape
    this.helis.forEach((h, i) => {
      // concentric patrol rings over the water, outside the containment wall and
      // clear of each other (different radii + heights) — no collisions
      const rx = i ? 60 : 56;   // keeps ~4–8u of clearance off the wall
      const rz = i ? 33 : 29;
      const sp = i ? -0.13 : 0.16; // slower than before
      const a = t * sp + i * 2.1;
      h.group.position.set(1.6 + Math.cos(a) * rx, 9 + i * 3 + Math.sin(t * 0.5 + i) * 0.5, Math.sin(a) * rz);
      const dx = -Math.sin(a) * rx * Math.sign(sp), dz = Math.cos(a) * rz * Math.sign(sp);
      h.group.rotation.y = Math.atan2(-dz, dx);
      if (h.rotor) h.rotor.rotation[h.rotorAxis] += dt * 22;
      if (h.tRotor) h.tRotor.rotation[h.tRotorAxis] += dt * 30;
      if (h.red) h.red.visible = ((t * 1.4 + h.phase) % 1) < 0.55; // blink on/off
      if (h.conePivot) h.conePivot.rotation.y = Math.sin(t * 0.45 + h.phase) * 0.35; // scanning sweep
    });
    // bridge mine lights blink
    BRIDGES.forEach((b, bi) => { (b.lights || []).forEach((l, i) => { l.material.emissiveIntensity = (Math.sin(t * 5 + i + bi) > 0) ? 2.2 : 0.3; }); });

    // active piece ring pulse
    for (const [, p] of this.pieces) {
      if (p.ring.visible) {
        const s = 1 + Math.sin(t * 4) * 0.06;
        p.ring.scale.set(s, s, 1);
        p.ring.material.opacity = 0.65 + Math.sin(t * 4) * 0.25;
      }
    }
    // highlight pulse
    this.hlGroup.children.forEach(m => { m.material.opacity = (m.material.color.getHex() === 0x37ff9a ? 0.28 : 0.34) + Math.sin(t * 5) * 0.12; });
    // camera tween
    if (this._camTween) {
      const tw = this._camTween;
      tw.t += dt / tw.dur;
      const k = Math.min(tw.t, 1);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      this.controls.target.lerpVectors(tw.fromT, tw.toT, e);
      this.camera.position.lerpVectors(tw.fromC, tw.toC, e);
      if (k >= 1) this._camTween = null;
    }

    // cinematic post-processing: DOF strength from the camera's distance
    // to the player's piece, then bloom + vignette (see js/postfx.js)
    this.updatePostFX(dt);

    // helicopter rotor sound — louder when the camera is near, with the
    // Doppler pitch shift as the helis fly around the island
    HeliAudio.update(this.camera.position, this.helis, dt);

    // animations
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i];
      a.t += dt;
      const k = Math.min(a.t / a.dur, 1);
      if (a.update) {
        const done = a.update(dt, performance.now() / 1000, k);
        if (done || k >= 1) {
          if (a.end) a.end();
          if (a.onDone) a.onDone();
          this.anims.splice(i, 1);
        }
      } else if (k >= 1) {
        if (a.end) a.end();
        if (a.onDone) a.onDone();
        this.anims.splice(i, 1);
      }
    }

    if (this.postfx) this.postfx.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    const saved = this.camera.position.clone();
    this.applyStartCamera(); // re-home the reset view for the new aspect
    this.camera.position.copy(saved); // …but keep the live view (the portrait fit loop
                                     //  writes the home position onto the real camera)
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.postfx) this.postfx.setSize(w, h);
  }
}
