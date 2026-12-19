/* ============================================================
   ESCAPE FROM NEW YORK — board definition
   The board is the 3D model in assets/Escape_NY_GameBoard_v1.glb.
   It is loaded and analyzed at startup:
     · tiles are classified by MATERIAL NAME — Red / White / Park / Orange
     · orange tiles map to game locations by NODE NAME (see LOCATION_ALIASES)
     · adjacency is computed from the top-face outline of each tile
       (boundary edges that nearly touch another tile's boundary = adjacent)
     · the 4 bridges are found by node name; their road centerline is
       derived from the road mesh, used for the mine lights + numbers
   Re-exporting a new board GLB "just works" as long as the tile
   materials keep those names and the orange tiles keep recognizable
   landmark names.

   The landmark buildings that stand on the orange clue tiles live in a
   second model, assets/Escape_NY_Locations_v1.glb (loadLocations()).
   Its node transforms are board-world coordinates already (the models
   were placed against the board in Blender), so its scene is mounted
   as-is. Each building carries four empty children named "…_P1" …
   "…_P4" marking where player pieces stand on the tile, outside the
   building; they are collected here as world-space anchors on the
   matching cells (cell.anchors).
   ============================================================ */
import * as THREE from "three";
import { GLTFLoader } from "../assets/GLTFLoader.js";

const BOARD_URL = "assets/Escape_NY_GameBoard_v1.glb";
const LOCATIONS_URL = "assets/Escape_NY_Locations_v1.glb";

export const CELL = {
  COST: { R: 3, O: 2, W: 1, G: 1 },
};

/* Canonical location names (the game's language — used by cards, log, pieces)
   and the node-name aliases accepted for each (compared after stripping all
   non-alphanumeric characters and lowercasing). */
const LOCATION_ALIASES = [
  ["N.Y.S.E.",            ["nyse", "nysec"]],
  ["WORLD TRADE",         ["worldtrade", "worldtradecenter", "wtc"]],
  ["CITY HALL",           ["cityhall"]],
  ["EAST SIDE",           ["eastside"]],
  ["HOSPITAL",            ["bellviewhospital", "hospital", "bellview"]],
  ["U.N.",                ["un", "unitednations"]],
  ["POLICE HQ",           ["policehq", "policeheadquarters", "police"]],
  ["EMPIRE STATE B.",     ["empirestate", "empirestateb", "empirestatebuilding", "empire"]],
  ["LIBRARY",             ["library", "publiclibrary"]],
  ["ROCKEFELLER CENTER",  ["rockefellercenter", "rockefeller", "rockefellerplaza", "plane061"]],
  ["GRAND CENTRAL",       ["grandcentral", "grandcentralstation", "grandcentralterminal"]],
  ["MADISON SQ. GARDEN",  ["madisonsqgarden", "madisongarden", "madisonsquaregarden"]],
  ["TIMES SQUARE",        ["timessquare", "timsquare", "timestsquare"]],
  ["COLISEUM",            ["coliseum", "colosseum"]],
  ["LINCOLN CENTER",      ["lincolncenter"]],
  ["MET. MUSEUM OF ART",  ["metmuseumofart", "metmuseum"]],
  ["GUGGENHEIM MUSEUM",   ["guggenheimmuseum", "guggenheim"]],
  ["N.Y.U",               ["nyu"]],
];
function normName(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]/g, "").replace("orange", "");
}
function canonFor(nodeName) {
  const n = normName(nodeName);
  for (const [canon, aliases] of LOCATION_ALIASES) {
    if (aliases.includes(n)) return canon;
  }
  // loose fallback (substrings of a sensible length) — keeps re-named tiles working
  for (const [canon, aliases] of LOCATION_ALIASES) {
    for (const a of aliases) {
      if (a.length >= 5 && n.includes(a)) return canon;
      if (n.length >= 5 && a.includes(n)) return canon;
    }
  }
  return null;
}

/* Loose node-name → canonical-location matcher for the locations GLB:
   building node names carry export decoration ("NYSE_Building_UV_bake",
   "The MET Museum Of Art_UV_Bake", "Bellview_Hospital_UV_Bake", …), so
   exact alias matching is not enough. The longest alias contained in the
   normalized name wins; the minimum length of 2 keeps the short names
   "U.N." / "N.Y.U" working. Returns the canonical name or null. */
function canonForNodeName(nodeName) {
  const n = normName(nodeName);
  if (!n) return null;
  let best = null, bestLen = 0;
  for (const [canon, aliases] of LOCATION_ALIASES) {
    for (const a of aliases) {
      if (a.length >= 2 && n.includes(a) && a.length > bestLen) { best = canon; bestLen = a.length; }
    }
  }
  return best;
}

/* ================= geometry helpers (WORLD space, XZ plane) ================= */
const EDGE_TOL = 0.02;   // vertex snap tolerance when counting shared edges (world units)
const ADJ_TOL  = 0.25;   // boundary points this close (world units) count as adjacent
const TOP_DZ   = 0.02;   // "top face" = triangles within this of the max Y (min)

function edgeKey(pu, pv) {
  const a1 = Math.round(pu[0] / EDGE_TOL), a2 = Math.round(pu[2] / EDGE_TOL);
  const b1 = Math.round(pv[0] / EDGE_TOL), b2 = Math.round(pv[2] / EDGE_TOL);
  const k1 = a1 + "," + a2, k2 = b1 + "," + b2;
  return k1 < k2 ? k1 + "|" + k2 : k2 + "|" + k1;
}

/* Extract the top-face boundary of a tile mesh, in WORLD space.
   `w` maps a local [x,y,z] vertex to world [x,y,z] (usually matrixWorld).

   Some tiles carry 3D buildings/towers on top (WTC, Empire State, ...). For
   those the "tile top" is NOT the highest point — it is the ground plate the
   neighbors sit on. We find it as the HIGHEST horizontal level whose surface
   area is a substantial fraction of the largest horizontal level: a tower top
   has a small area, the tile plate has the full footprint.

   Returns { boundary: [[x,z],[x,z],...segments], bbox, cx, cz, ytop } —
   all values in world coordinates. */
function tileTop(mesh, w) {
  const pos = mesh.geometry.getAttribute("position");
  const idx = mesh.geometry.index;
  const n = pos.count;
  const pts = new Array(n);
  let ymin = Infinity;
  for (let i = 0; i < n; i++) {
    const p = w([pos.getX(i), pos.getY(i), pos.getZ(i)]);
    pts[i] = p;
    if (p[1] < ymin) ymin = p[1];
  }
  const nTri = idx ? idx.count / 3 : n / 3;
  const tris = [];
  for (let k = 0; k < nTri; k++) {
    let a, b, c;
    if (idx) { a = idx.getX(k * 3); b = idx.getX(k * 3 + 1); c = idx.getX(k * 3 + 2); }
    else { a = k * 3; b = k * 3 + 1; c = k * 3 + 2; }
    tris.push([a, b, c]);
  }
  const LEVEL = 0.02; // horizontal-level quantization (world units)
  // group horizontal triangles by their level; sum area per level
  const levelArea = new Map();
  const triLevel = new Array(tris.length).fill(null);
  for (let k = 0; k < tris.length; k++) {
    const [a, b, c] = tris[k];
    const la = Math.round(pts[a][1] / LEVEL), lb = Math.round(pts[b][1] / LEVEL), lc = Math.round(pts[c][1] / LEVEL);
    if (la !== lb || lb !== lc) continue; // not horizontal
    const A = pts[a], B = pts[b], C = pts[c];
    const area = 0.5 * Math.abs((B[0] - A[0]) * (C[2] - A[2]) - (C[0] - A[0]) * (B[2] - A[2]));
    levelArea.set(la, (levelArea.get(la) || 0) + area);
    triLevel[k] = la;
  }
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const p of pts) {
    if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
    if (p[2] < minz) minz = p[2]; if (p[2] > maxz) maxz = p[2];
  }
  if (!levelArea.size) {
    // degenerate: no horizontal faces — best effort
    let ytop = -Infinity; for (const p of pts) if (p[1] > ytop) ytop = p[1];
    return { boundary: [], bbox: [minx, maxx, minz, maxz], cx: (minx + maxx) / 2, cz: (minz + maxz) / 2, ytop };
  }
  let maxLevelArea = 0;
  for (const area of levelArea.values()) if (area > maxLevelArea) maxLevelArea = area;
  // highest level carrying a real share of the board footprint = the tile plate
  let topIdx = null;
  for (const [la, area] of levelArea) {
    if (area >= 0.4 * maxLevelArea && (topIdx === null || la > topIdx)) topIdx = la;
  }
  // fp noise can split one plate across two adjacent levels — include them all
  const plateLevels = new Set([topIdx]);
  for (const [la, area] of levelArea) {
    if (area >= 0.25 * maxLevelArea && Math.abs(la - topIdx) <= 2) plateLevels.add(la);
  }
  const ytop = topIdx * LEVEL;
  // count edges within the plate's triangles: count 1 = boundary edge
  const edgeMap = new Map();
  for (let k = 0; k < tris.length; k++) {
    if (!plateLevels.has(triLevel[k])) continue;
    const [a, b, c] = tris[k];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      if (u === v) continue;
      const key = edgeKey(pts[u], pts[v]);
      let e = edgeMap.get(key);
      if (!e) { e = { count: 0, seg: [[pts[u][0], pts[u][2]], [pts[v][0], pts[v][2]]] }; edgeMap.set(key, e); }
      e.count++;
    }
  }
  const boundary = [];
  for (const e of edgeMap.values()) if (e.count === 1) boundary.push(e.seg);
  // center of the plate outline (not the whole tower)
  let sx = 0, sz = 0, sc = 0;
  for (const seg of boundary) {
    for (const p of seg) { sx += p[0]; sz += p[1]; sc++; }
  }
  if (!sc) for (const k of tris) { for (const vi of tris[k]) { sx += pts[vi][0]; sz += pts[vi][2]; sc++; } }
  return { boundary, bbox: [minx, maxx, minz, maxz], cx: sx / (sc || 1), cz: sz / (sc || 1), ytop };
}

/* Densely sample the boundary for the proximity test */
function sampleBoundary(boundary, step = 0.3) {
  const out = [];
  for (const [A, B] of boundary) {
    const dx = B[0] - A[0], dz = B[1] - A[1];
    const L = Math.hypot(dx, dz);
    const m = Math.max(1, Math.round(L / step));
    for (let k = 0; k < m; k++) {
      const f = k / m;
      out.push([A[0] + dx * f, A[1] + dz * f]);
    }
  }
  return out;
}
function segDist2(px, pz, A, B) {
  const dx = B[0] - A[0], dz = B[1] - A[1];
  const L2 = dx * dx + dz * dz;
  if (L2 === 0) return (px - A[0]) ** 2 + (pz - A[1]) ** 2;
  const t = Math.max(0, Math.min(1, ((px - A[0]) * dx + (pz - A[1]) * dz) / L2));
  const qx = A[0] + t * dx, qz = A[1] + t * dz;
  return (px - qx) ** 2 + (pz - qz) ** 2;
}
function boundariesTouch(a, b) {
  const TH2 = ADJ_TOL * ADJ_TOL;
  for (const [px, pz] of a.samples) {
    for (const seg of b.boundary) {
      if (segDist2(px, pz, seg[0], seg[1]) < TH2) return true;
    }
  }
  return false;
}
/* Adjacency in WORLD space (tiles may carry arbitrary node scale/rotation).
   Returns plain arrays of neighbor indices so game code can use
   .length / .includes / .filter / .some directly. */
function buildAdjacency(tiles) {
  const adj = tiles.map(() => []);
  for (let i = 0; i < tiles.length; i++) {
    const a = tiles[i];
    for (let j = i + 1; j < tiles.length; j++) {
      const b = tiles[j];
      // bboxes may be separated by a small gap (streets) and still be adjacent —
      // only skip when they are farther apart than the adjacency tolerance
      if (a.bbox[0] > b.bbox[1] + ADJ_TOL || b.bbox[0] > a.bbox[1] + ADJ_TOL ||
          a.bbox[2] > b.bbox[3] + ADJ_TOL || b.bbox[2] > a.bbox[3] + ADJ_TOL) continue;
      if (boundariesTouch(a, b) || boundariesTouch(b, a)) {
        adj[i].push(j); adj[j].push(i);
      }
    }
  }
  adj.forEach(a => a.sort((x, y) => x - y));
  return adj;
}
function components(adj) {
  const seen = new Set();
  const comps = [];
  for (let s = 0; s < adj.length; s++) {
    if (seen.has(s)) continue;
    const st = [s]; seen.add(s); const c = [];
    while (st.length) {
      const x = st.pop(); c.push(x);
      for (const y of adj[x]) if (!seen.has(y)) { seen.add(y); st.push(y); }
    }
    comps.push(c);
  }
  return comps;
}

/* ================= board singleton ================= */
export const BOARD = {
  loaded: false,
  url: BOARD_URL,
  cells: [],        // tile cell objects (see analyzeBoard)
  neighbors: [],    // current adjacency (filtered after removals)
  adjacency: [],    // static adjacency from the model
  byXY: {},         // name/node-name -> cell index (compat lookup)
  bridges: [],      // {id, label, approach, axis, roadY, lightsPos, numPos}
  locations: [],    // canonical names of the orange spaces
  landmarks: {},     // canonical name -> { node, anchors } (locations GLB)
  island: null,     // {cx, cz, bbox}
};
export const BRIDGES = BOARD.bridges;

export function pieceGroundY(c) {
  const top = c.removed ? c.nodeY + (c.ytop - c.nodeY) * 0.22 : c.ytop;
  return top + 0.02;
}

/* ================= GLB analysis ================= */
const TILE_MATERIALS = { Red: "R", White: "W", Park: "G", Orange: "O" };

function analyzeBoard(root) {
  const tiles = [];
  let skippedTileMat = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const matName = o.material && o.material.name;
    if (!TILE_MATERIALS[matName]) return;
    // Tiles are top-level nodes of the board. A tile-material sub-mesh nested
    // inside another object (e.g. terrain dressing) is not a playable tile.
    if (o.parent !== root) { skippedTileMat++; return; }
    const geo = o.geometry;
    if (!geo || !geo.getAttribute) return;
    const type = TILE_MATERIALS[matName];
    const canon = type === "O" ? canonFor(o.name) : null;
    o.updateWorldMatrix(true, false);
    // All analysis happens in WORLD space via matrixWorld, so the result is
    // immune to node scale/rotation (some tiles in the export are small
    // meshes with large non-uniform scales).
    const M = o.matrixWorld.elements;
    const w = (p) => [
      M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12],
      M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13],
      M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14],
    ];
    const top = tileTop(o, w);
    const t = {
      g: o.name,
      name: canon,
      type,
      landmark: type === "O" && !!canon,
      cost: CELL.COST[type],
      x: top.cx,
      z: top.cz,
      ytop: top.ytop,
      nodeY: o.position.y,
      bbox: top.bbox,
      node: o,
      mesh: o,
      removed: false,
    };
    t.samples = sampleBoundary(top.boundary);
    t.boundary = top.boundary;
    tiles.push(t);
  });

  // warnings for locations that did not map
  const seenCanons = new Set();
  for (const t of tiles) {
    if (t.type === "O") {
      if (!t.name) console.warn(`[board] orange tile "${t.g}" could not be matched to a location — it will be a plain clue space. Rename it (e.g. "HOSPITAL ( Orange )") to fix.`);
      else if (seenCanons.has(t.name)) console.warn(`[board] duplicate location "${t.name}" (tile "${t.g}") — keeping the first one.`);
      if (t.name) seenCanons.add(t.name);
    }
  }
  // stable, readable ordering: by node name
  tiles.sort((a, b) => (a.g < b.g ? -1 : a.g > b.g ? 1 : 0));
  const adjFinal = buildAdjacency(tiles);
  const comps = components(adjFinal);
  if (comps.length > 1) console.warn(`[board] board graph has ${comps.length} components (sizes: ${comps.map(c => c.length).join(", ")}) — some tiles may be unreachable.`);

  const cells = tiles.map((t, i) => {
    const c = {
      index: i,
      g: t.g,
      name: t.name,
      type: t.type,
      landmark: t.landmark,
      cost: t.cost,
      x: t.x,
      z: t.z,
      ytop: t.ytop,
      nodeY: t.nodeY,
      bbox: t.bbox,
      node: t.node,
      mesh: t.mesh,
      removed: false,
      bridge: null,
    };
    return c;
  });
  const byXY = {};
  for (const c of cells) {
    byXY[c.g] = c.index;
    if (c.name) byXY[c.name] = c.index;
  }

  // ---- bridges (mutate the existing array so the exported BRIDGES alias stays valid) ----
  const bridges = BOARD.bridges;
  bridges.length = 0;
  const allBridgeNodes = [];
  root.traverse((o) => {
    const m = /^Bridge[_\.\s]*(\d+)/i.exec(o.name || "");
    if (m && o.children && o.children.length) allBridgeNodes.push({ id: parseInt(m[1], 10), node: o, label: `BRIDGE ${m[1]}` });
  });
  // drop nested matches (e.g. a "Bridge_1" group AND its "Bridge_1" child mesh):
  // keep only the outermost node of each bridge
  const isDescendant = (a, b) => {
    let n = a.node.parent;
    while (n) { if (n === b.node) return true; n = n.parent; }
    return false;
  };
  let bridgeNodes = allBridgeNodes.filter(b => !allBridgeNodes.some(o => o !== b && isDescendant(b, o)));
  if (!bridgeNodes.length) bridgeNodes = root.children.filter(c => /bridge/i.test(c.name || "")).map((n, k) => ({ id: k + 1, node: n, label: `BRIDGE ${k + 1}` }));
  bridgeNodes.sort((a, b) => a.id - b.id);

  for (const b of bridgeNodes) {
    // road child: the one with a material named "yol" (or a "road" in its name)
    let road = null;
    for (const ch of b.node.children) {
      const r = findRoadMesh(ch);
      if (r) { road = r; break; }
      if (/road/i.test(ch.name || "")) road = ch; // fallback: the road group
    }
    if (!road) road = b.node.children[b.node.children.length - 1];
    if (!road) continue;
    const roadInfo = roadCenterline(road);
    if (!roadInfo) continue;
    const { a, bEnd, roadY } = roadInfo;
    // approach tile = tile closest to the bridge
    const mid = [(a[0] + bEnd[0]) / 2, (a[1] + bEnd[1]) / 2];
    let approach = 0, best = Infinity;
    cells.forEach((c, i) => {
      const dx = Math.max(c.bbox[0] - mid[0], 0, mid[0] - c.bbox[1]);
      const dz = Math.max(c.bbox[2] - mid[1], 0, mid[1] - c.bbox[3]);
      const d = Math.hypot(dx, dz);
      if (d < best) { best = d; approach = i; }
    });
    const islandEnd = (Math.hypot(a[0] - cells[approach].x, a[1] - cells[approach].z) <=
                       Math.hypot(bEnd[0] - cells[approach].x, bEnd[1] - cells[approach].z)) ? a : bEnd;
    const farEnd = islandEnd === a ? bEnd : a;
    const lightsPos = [];
    for (let k = 1; k <= 8; k++) {
      const f = k / 9;
      lightsPos.push([islandEnd[0] + (farEnd[0] - islandEnd[0]) * f, roadY + 0.2, islandEnd[1] + (farEnd[1] - islandEnd[1]) * f]);
    }
    bridges.push({
      id: b.id,
      label: b.label,
      g: b.node.name,
      approach,
      axis: [islandEnd, farEnd],
      roadY,
      lightsPos,
      numPos: [islandEnd[0], roadY + 2.6, islandEnd[1]],
    });
    cells[approach].bridge = bridges[bridges.length - 1];
  }
  bridges.forEach(b => { if (b.approach !== undefined && cells[b.approach]) cells[b.approach].bridge = b; });

  // ---- island extent ----
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const c of cells) {
    if (c.bbox[0] < minx) minx = c.bbox[0];
    if (c.bbox[1] > maxx) maxx = c.bbox[1];
    if (c.bbox[2] < minz) minz = c.bbox[2];
    if (c.bbox[3] > maxz) maxz = c.bbox[3];
  }

  const locations = [...new Set(cells.filter(c => c.landmark).map(c => c.name))].sort();

  Object.assign(BOARD, {
    loaded: true,
    cells, neighbors: adjFinal, adjacency: adjFinal, byXY, locations,
    island: { cx: (minx + maxx) / 2, cz: (minz + maxz) / 2, bbox: [minx, maxx, minz, maxz] },
  });

  console.info(`[board] ${cells.length} tiles (R ${cells.filter(c=>c.type==="R").length} · W ${cells.filter(c=>c.type==="W").length} · G ${cells.filter(c=>c.type==="G").length} · O ${cells.filter(c=>c.type==="O").length}), ${locations.length} locations, ${bridges.length} bridges.`);
  return BOARD;
}

/* Find the road-surface mesh (material "yol") anywhere under the given object. */
function findRoadMesh(o) {
  if (o.isMesh) {
    const mn = Array.isArray(o.material) ? o.material.map(m => m.name) : (o.material ? [o.material.name] : []);
    if (mn.includes("yol")) return o;
  }
  for (const ch of o.children || []) {
    const r = findRoadMesh(ch);
    if (r) return r;
  }
  return null;
}

/* Road centerline via PCA of the road mesh's vertices (world space). */
function roadCenterline(roadObj) {
  // If handed a group, prefer its road-surface mesh ("yol"), else the first mesh.
  let roadMesh = null;
  if (roadObj.isMesh) roadMesh = roadObj;
  else if (roadObj.traverse) {
    roadMesh = findRoadMesh(roadObj) || null;
    if (!roadMesh) roadObj.traverse((o) => { if (!roadMesh && o.isMesh && o.geometry) roadMesh = o; });
  }
  if (!roadMesh || !roadMesh.geometry) return null;
  const pos = roadMesh.geometry.getAttribute("position");
  if (!pos) return null;
  roadMesh.updateWorldMatrix(true, false);
  const M = roadMesh.matrixWorld.elements;
  const n = pos.count;
  let mx = 0, mz = 0;
  const wx = new Float64Array(n), wy = new Float64Array(n), wz = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const X = M[0] * x + M[4] * y + M[8] * z + M[12];
    const Y = M[1] * x + M[5] * y + M[9] * z + M[13];
    const Z = M[2] * x + M[6] * y + M[10] * z + M[14];
    wx[i] = X; wy[i] = Y; wz[i] = Z;
    mx += X; mz += Z;
  }
  mx /= n; mz /= n;
  let sxx = 0, szz = 0, sxz = 0;
  let roadY = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = wx[i] - mx, dz = wz[i] - mz;
    sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
    if (wy[i] > roadY) roadY = wy[i];
  }
  const tr = sxx + szz, det = sxx * szz - sxz * sxz;
  const d = Math.sqrt(Math.max(tr * tr - 4 * det, 0));
  const lam = (tr + d) / 2;
  let vx, vz;
  if (Math.abs(sxz) > 1e-9) { vx = (lam - szz) / sxz; vz = 1; }
  else { vx = sxx >= szz ? 1 : 0; vz = sxx >= szz ? 0 : 1; }
  const L = Math.hypot(vx, vz); vx /= L; vz /= L;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = (wx[i] - mx) * vx + (wz[i] - mz) * vz;
    if (p < lo) lo = p;
    if (p > hi) hi = p;
  }
  return {
    a: [mx + vx * lo, mz + vz * lo],
    bEnd: [mx + vx * hi, mz + vz * hi],
    roadY,
  };
}

/* ================= loader ================= */
let _loading = null;
export function loadBoard() {
  if (BOARD.loaded) return Promise.resolve({ scene: _gltfScene });
  if (_loading) return _loading;
  _loading = (async () => {
    const buf = await (await fetch(BOARD_URL)).arrayBuffer();
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => loader.parse(buf, "", resolve, reject));
    analyzeBoard(gltf.scene);
    _gltfScene = gltf.scene;
    return { scene: gltf.scene };
  })().catch((err) => {
    _loading = null;
    throw err;
  });
  return _loading;
}
let _gltfScene = null;

/* ================= location landmark buildings =================
   assets/Escape_NY_Locations_v1.glb holds one building model per main
   clue location. The models were placed against the board in Blender, so
   their node transforms are board-world coordinates already: the scene is
   mounted into the main scene as-is (see Scene3D.addLandmarks).

   Each building node carries four empty children named "…_P1" … "…_P4" —
   the artist-marked standing spots on the orange tile, outside the building
   footprint. analyzeLocations() collects them as world-space anchors and
   stores them on the matching board cells (cell.anchors), so player pieces
   never end up inside a landmark building when they move on to the tile.
   Naming convention (for future re-exports): the building node name must
   contain a recognizable location alias (canonForNodeName), and its P-child
   names must end in P1…P4. */

const P_CHILD_RE = /_?P([1-4])$/i;

function analyzeLocations(root) {
  root.updateMatrixWorld(true);
  const byCanon = new Map();   // canonical location -> { node, anchors: [{n, p}] }
  const unmatchedNodes = [];

  root.traverse((o) => {
    const m = P_CHILD_RE.exec(o.name || "");
    if (!m) return;
    // walk up to the building node (nearest ancestor that is a mesh)
    let b = o.parent;
    while (b && !b.isMesh) b = b.parent;
    const canon = b ? canonForNodeName(b.name) : null;
    if (!canon) { unmatchedNodes.push(o.name); return; }
    let entry = byCanon.get(canon);
    if (!entry) { entry = { node: b, anchors: [] }; byCanon.set(canon, entry); }
    const wp = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    entry.anchors.push({ n: parseInt(m[1], 10), p: wp });
  });

  // attach the anchors to the matching board cells
  const landmarks = {};
  let matchedCells = 0;
  for (const c of BOARD.cells) {
    if (!c.landmark || !c.name) continue;
    const entry = byCanon.get(c.name);
    if (entry) {
      c.anchors = entry.anchors
        .slice()
        .sort((a, b) => a.n - b.n)
        .map(a => [a.p.x, a.p.y, a.p.z]);
      landmarks[c.name] = entry;
      matchedCells++;
    } else {
      console.warn(`[locations] no landmark building found for location "${c.name}" — pieces will stand at the tile centre there.`);
    }
  }
  // buildings that matched no board location are still mounted (they are in
  // board-world space) but carry no usable anchors — warn so re-exports stay clean
  for (const [canon, entry] of byCanon) {
    if (!BOARD.cells.some(c => c.landmark && c.name === canon)) {
      console.warn(`[locations] building "${entry.node.name}" matches location "${canon}", but the board has no orange tile for it — its P anchors are ignored.`);
    }
  }
  if (unmatchedNodes.length) {
    console.warn(`[locations] ${unmatchedNodes.length} P-marker node(s) could not be matched to a location: ${unmatchedNodes.join(", ")}`);
  }

  Object.assign(BOARD, { landmarks });
  console.info(`[locations] ${byCanon.size} landmark buildings, ${matchedCells} orange tiles with piece anchors.`);
  return BOARD;
}

let _loadingLocations = null;
export function loadLocations() {
  if (_loadingLocations) return _loadingLocations;
  _loadingLocations = (async () => {
    const buf = await (await fetch(LOCATIONS_URL)).arrayBuffer();
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => loader.parse(buf, "", resolve, reject));
    analyzeLocations(gltf.scene);
    return gltf.scene;
  })().catch((err) => {
    _loadingLocations = null;
    throw err;
  });
  return _loadingLocations;
}

/* Compat: game.js calls buildCells() at construction time (after loadBoard()). */
export function buildCells() {
  if (!BOARD.loaded) throw new Error("Board not loaded yet — call loadBoard() first.");
  return BOARD;
}

