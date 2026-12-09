/**
 * A pothole as a 3D crater, sized from the report's photo check (or typical
 * values when there is no photo). Ported from the web app's img2three engine:
 * the same seeded height field, now with only physically grounded numbers
 * (volume, asphalt mass) and no invented prices.
 */
import * as THREE from 'three';

export const GRID = 48;

/** Typical layers of an Indian bituminous road (IRC:37 style), top down. */
export const LAYERS = [
  { name: 'Surface course (bituminous concrete)', toCm: 4.5, color: 0x2b2b30 },
  { name: 'Binder course (dense bituminous macadam)', toCm: 10, color: 0x45454c },
  { name: 'Base (wet mix macadam)', toCm: 18, color: 0x7a4a1c },
  { name: 'Sub-base (granular)', toCm: 40, color: 0x9a5a2a },
] as const;

export interface PotholeSize { widthM: number; lengthM: number; depthCm: number; measured: boolean }

/** Size from the AI photo check when there is one, else a typical pothole. */
export function sizeFrom(ai: { estimatedWidthM?: number; estimatedDepthCm?: number } | null | undefined): PotholeSize {
  const w = Number(ai?.estimatedWidthM);
  const d = Number(ai?.estimatedDepthCm);
  if (w > 0 && d > 0) {
    const widthM = Math.min(4, Math.max(0.2, w));
    return { widthM: Math.round(widthM * 100) / 100, lengthM: Math.round(Math.min(4, Math.max(0.2, widthM * 0.8)) * 100) / 100, depthCm: Math.round(Math.min(35, Math.max(1, d)) * 10) / 10, measured: true };
  }
  return { widthM: 0.6, lengthM: 0.5, depthCm: 6, measured: false };
}

function hash(x: number, y: number, seed: number) {
  const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 43.12) * 43758.5453;
  return n - Math.floor(n);
}

function noise(x: number, y: number, seed: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return hash(ix, iy, seed) * (1 - u) * (1 - v) + hash(ix + 1, iy, seed) * u * (1 - v)
    + hash(ix, iy + 1, seed) * (1 - u) * v + hash(ix + 1, iy + 1, seed) * u * v;
}

/**
 * Normalised depth (0 = road surface, 1 = deepest point) on a GRID x GRID
 * patch that spans 1.6x the crater, so a strip of road shows around it.
 * The same seed (report id) always gives the same shape.
 */
export function heightField(seed: number, roughness = 0.6): number[][] {
  const rows: number[][] = [];
  for (let r = 0; r < GRID; r++) {
    const row: number[] = [];
    const ny = ((r / (GRID - 1)) * 2 - 1) * 1.6;
    for (let c = 0; c < GRID; c++) {
      const nx = ((c / (GRID - 1)) * 2 - 1) * 1.6;
      const a = Math.atan2(ny, nx);
      const warp = 1 + roughness * 0.3 * (Math.sin(a * 3 + seed) * 0.5 + Math.cos(a * 5 - seed * 1.7) * 0.35 + Math.sin(a * 8 + seed * 0.5) * 0.15);
      const d = Math.hypot(nx, ny) * warp;
      if (d >= 1) {
        row.push(0);
      } else {
        const bowl = Math.pow(1 - d * d, 1.3);
        const rough = noise(c * 0.3, r * 0.3, seed + 7) * 0.22 * roughness + noise(c * 0.7, r * 0.7, seed + 19) * 0.1;
        row.push(Math.min(1, Math.max(0, bowl * 0.88 + bowl * rough)));
      }
    }
    rows.push(row);
  }
  return rows;
}

/** Hot-mix asphalt is about 2.35 kg per litre once compacted; add 15% for compaction and waste. */
const ASPHALT_KG_PER_L = 2.35 * 1.15;

export function quantities(field: number[][], size: PotholeSize, waterPct = 0) {
  const cellM2 = ((size.widthM * 1.6) / GRID) * ((size.lengthM * 1.6) / GRID);
  const depthM = size.depthCm / 100;
  let m3 = 0, waterM3 = 0;
  const waterLevel = 1 - waterPct / 100; // normalised depth of the water surface
  for (const row of field) {
    for (const v of row) {
      m3 += v * depthM * cellM2;
      if (v > waterLevel) waterM3 += (v - waterLevel) * depthM * cellM2;
    }
  }
  const litres = Math.max(0.5, Math.round(m3 * 10000) / 10);
  return {
    litres,
    waterLitres: Math.round(waterM3 * 10000) / 10,
    asphaltKg: Math.round(litres * ASPHALT_KG_PER_L),
    layer: LAYERS.find(l => size.depthCm <= l.toCm) ?? LAYERS[LAYERS.length - 1],
  };
}

function layerColor(depthCm: number) {
  return new THREE.Color((LAYERS.find(l => depthCm <= l.toCm) ?? LAYERS[LAYERS.length - 1]).color);
}

/** The crater, a strip of road around it, lane paint, and a water surface. */
export function buildScene(field: number[][], size: PotholeSize) {
  const group = new THREE.Group();
  const w = size.widthM * 1.6, l = size.lengthM * 1.6;
  const depth = size.depthCm / 100;

  const geo = new THREE.PlaneGeometry(w, l, GRID - 1, GRID - 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors: number[] = [];
  const asphalt = new THREE.Color(0x3a3a40);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.floor(i / GRID), c = i % GRID;
    const v = field[r][c];
    pos.setY(i, -v * depth);
    const col = v > 0.02 ? layerColor(v * size.depthCm) : asphalt.clone();
    const grit = 0.9 + hash(r, c, 3) * 0.2; // aggregate speckle
    colors.push(col.r * grit, col.g * grit, col.b * grit);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const crater = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  group.add(crater);

  // Repair stages: the same surface with the hole filled up to a level. Base layer
  // leaves room for the surface course; surfacing fills it flush with fresh asphalt.
  const fills = new Map<string, THREE.Mesh>();
  const makeFill = (topY: number, color: number) => {
    const g = geo.clone();
    const p = g.attributes.position;
    const cols: number[] = [];
    const fresh = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const filled = y < topY;
      p.setY(i, Math.max(y, topY) + 0.0015);
      const grit = 0.9 + hash(Math.floor(i / GRID), i % GRID, 7) * 0.2;
      if (filled) cols.push(fresh.r * grit, fresh.g * grit, fresh.b * grit);
      else cols.push(colors[i * 3], colors[i * 3 + 1], colors[i * 3 + 2]);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }));
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  };
  fills.set('base_layer', makeFill(-Math.min(depth * 0.35, 0.045), 0x8a6a48));
  const surfaced = makeFill(0, 0x1c1c21);
  fills.set('surface_layer', surfaced);
  fills.set('completed', surfaced);

  // Side walls of the cut-away slab, so the layers read in section.
  const slabDepth = Math.max(depth * 1.4, 0.2);
  LAYERS.forEach((layer, i) => {
    const top = i === 0 ? 0 : LAYERS[i - 1].toCm / 100;
    const bottom = Math.min(layer.toCm / 100, slabDepth);
    if (top >= slabDepth) return;
    const h = bottom - top, y = -(top + bottom) / 2;
    const mat = new THREE.MeshStandardMaterial({ color: layer.color, roughness: 1 });
    // Four outward-facing walls per layer: front, back, left, right.
    const walls: [number, number, number, number][] = [
      [w, 0, l / 2, 0], [w, 0, -l / 2, Math.PI], [l, w / 2, 0, Math.PI / 2], [l, -w / 2, 0, -Math.PI / 2],
    ];
    for (const [len, x, z, rot] of walls) {
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(len, h), mat);
      wall.position.set(x, y, z);
      wall.rotation.y = rot;
      group.add(wall);
    }
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshStandardMaterial({ color: 0x5c3a1e }));
  floor.rotateX(Math.PI / 2);
  floor.position.y = -slabDepth;
  group.add(floor);

  // Dashed lane line along one edge.
  // Paint scales with the patch, so on a small pothole it stays at the edge
  // instead of lying across the hole.
  const dashLen = Math.min(0.3, w * 0.22), dashW = Math.min(0.08, l * 0.045);
  for (let x = -w / 2 + dashLen * 0.2; x < w / 2; x += dashLen * 1.7) {
    const len = Math.min(dashLen, w / 2 - x);
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(len, dashW), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    dash.rotateX(-Math.PI / 2);
    dash.position.set(x + len / 2, 0.002, -l / 2 + dashW * 1.5);
    group.add(dash);
  }

  const water = new THREE.Mesh(
    new THREE.CircleGeometry(0.5, 48),
    new THREE.MeshStandardMaterial({ color: 0x5a7f9a, transparent: true, opacity: 0.72, roughness: 0.15, metalness: 0.1 }),
  );
  water.rotateX(-Math.PI / 2);
  water.scale.set(size.widthM * 0.98, size.lengthM * 0.98, 1);
  water.visible = false;
  group.add(water);

  const setWater = (pct: number) => {
    water.visible = pct > 0;
    // Water fills from the bottom; its surface sits (1 - pct) of the way down, and the
    // disc shrinks with depth because the bowl narrows.
    const level = 1 - pct / 100;
    water.position.y = -level * depth + 0.001;
    // 0.85: the crater's rim is irregular, so a full-size disc would spill onto the road.
    const shrink = 0.85 * Math.sqrt(Math.max(0.05, pct / 100));
    water.scale.set(size.widthM * shrink, size.lengthM * shrink, 1);
  };

  /** Show the hole as it is at a repair stage (null or an early stage: still open). */
  const setStage = (stage: string | null) => {
    const fill = stage ? fills.get(stage) : undefined;
    fills.forEach(m => { m.visible = false; });
    if (fill) fill.visible = true;
    crater.visible = !fill;
    if (fill) water.visible = false;
  };

  return { group, setWater, setStage, span: Math.max(w, l) };
}
