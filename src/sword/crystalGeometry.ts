import * as THREE from 'three';
import {
  Vec2,
  SWORD_UNIT_SCALE,
  buildBladeOutline2D,
  getBladeHalfWidthAtRefY,
  refToWorld,
} from './blueprint';
import { SeamSegment2D } from './shardPartition';

const MAX_SPINE_HALF_THICKNESS = 0.036;
const EDGE_HALF_THICKNESS = 0.003;
const SEAM_SURFACE_OFFSET = 0.0015;
const REF_ZERO_WORLD_Y = refToWorld(0, 0).y;
const BODY_MAX_HALF_WIDTH_WORLD = getBladeHalfWidthAtRefY(158) * SWORD_UNIT_SCALE;

const EPS = 1e-8;
const TRI_AREA_EPS = 1e-12;

interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

function pushTriangle(out: number[], a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): void {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const acz = c.z - a.z;

  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  if (nx * nx + ny * ny + nz * nz < TRI_AREA_EPS * TRI_AREA_EPS) {
    return;
  }

  out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

function buildFlatGeometry(positions: number[]): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  // Deterministic world-scale planar UVs so micro-crystal normal & roughness maps tile evenly
  const vertCount = positions.length / 3;
  const uvs = new Float32Array(vertCount * 2);
  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3 + 0];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    uvs[i * 2 + 0] = (x + z * 0.75) * 3.2;
    uvs[i * 2 + 1] = y * 1.4;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function signedArea2D(poly: Vec2[]): number {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

function computePolygonCentroid2D(poly: Vec2[]): Vec2 {
  const n = poly.length;
  if (n === 0) return { x: 0, y: 0 };
  const area2 = 2 * signedArea2D(poly);
  if (Math.abs(area2) < 1e-14) {
    let sx = 0;
    let sy = 0;
    for (const p of poly) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / n, y: sy / n };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  const denom = 3 * area2;
  const rx = cx / denom;
  return {
    x: Math.abs(rx) < 1e-10 ? 0 : rx,
    y: cy / denom,
  };
}

function dedupePolygon2D(poly: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of poly) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > EPS) {
      out.push(p);
    }
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= EPS) {
      out.pop();
    }
  }
  return out;
}

/**
 * Clips a CCW convex polygon against x <= 0 (`side === -1`) or x >= 0 (`side === 1`).
 */
function clipConvexByCenterline(poly: Vec2[], side: -1 | 1): Vec2[] {
  const isInside = (p: Vec2): boolean => (side === -1 ? p.x <= EPS : p.x >= -EPS);
  const intersectZeroX = (a: Vec2, b: Vec2): Vec2 => {
    const dx = b.x - a.x;
    if (Math.abs(dx) < 1e-15) {
      return { x: 0, y: a.y };
    }
    const t = Math.max(0, Math.min(1, -a.x / dx));
    return { x: 0, y: a.y + t * (b.y - a.y) };
  };

  const out: Vec2[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const currIn = isInside(curr);
    const nextIn = isInside(next);

    if (currIn && nextIn) {
      out.push({ x: Math.abs(curr.x) < EPS ? 0 : curr.x, y: curr.y });
    } else if (currIn && !nextIn) {
      out.push({ x: Math.abs(curr.x) < EPS ? 0 : curr.x, y: curr.y });
      out.push(intersectZeroX(curr, next));
    } else if (!currIn && nextIn) {
      out.push(intersectZeroX(curr, next));
    }
  }

  const cleaned = dedupePolygon2D(out);
  return cleaned.length >= 3 && Math.abs(signedArea2D(cleaned)) > 1e-11 ? cleaned : [];
}

/**
 * Inserts exact x = 0 split points into a CCW perimeter loop wherever an edge crosses x = 0,
 * keeping perimeter side-wall vertices 1-to-1 aligned with centerline-split front/back faces.
 */
function insertCenterlinePerimeterVertices(poly: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    out.push({ x: Math.abs(a.x) < EPS ? 0 : a.x, y: a.y });
    if ((a.x < -EPS && b.x > EPS) || (a.x > EPS && b.x < -EPS)) {
      const t = -a.x / (b.x - a.x);
      out.push({ x: 0, y: a.y + t * (b.y - a.y) });
    }
  }
  return dedupePolygon2D(out);
}

/**
 * Faceted diamond cross-section blade half-thickness at world (x, y):
 * crisp central spine ridge (0.036 on the parallel body) sloping linearly to a sharp
 * thin edge (0.003) at |x| = halfWidth(y), tapering smoothly to 0 at both upper and lower tips.
 */
export function bladeHalfThicknessAt(x: number, y: number): number {
  const refY = (REF_ZERO_WORLD_Y - y) / SWORD_UNIT_SCALE;
  const halfWidthWorld = getBladeHalfWidthAtRefY(refY) * SWORD_UNIT_SCALE;
  if (halfWidthWorld <= 1e-7) {
    return 0;
  }

  const widthRatio = Math.min(1, halfWidthWorld / BODY_MAX_HALF_WIDTH_WORLD);
  const edgeFraction = Math.min(1, Math.abs(x) / halfWidthWorld);
  return (
    widthRatio *
    (MAX_SPINE_HALF_THICKNESS * (1 - edgeFraction) + EDGE_HALF_THICKNESS * edgeFraction)
  );
}

/**
 * Builds a closed 3D faceted crystal shard volume from a CCW 2D polygon.
 * Centerline shards crossing x = 0 are split cleanly along x = 0 so the front/back diamond ridge
 * is razor-crisp and matches `buildSeamlessBladeGeometry()` surface-for-surface.
 * All vertices are shifted by -centroid so the shard mesh can sit at (centroid.x, centroid.y, 0)
 * and rotate naturally around its own center in nebula mode.
 */
export function buildBladeShardGeometry(polygon: Vec2[]): THREE.BufferGeometry {
  const ccw = signedArea2D(polygon) < 0 ? polygon.slice().reverse() : polygon.slice();
  const centroid = computePolygonCentroid2D(ccw);

  const hasNegX = ccw.some((p) => p.x < -EPS);
  const hasPosX = ccw.some((p) => p.x > EPS);
  const crossesCenterline = hasNegX && hasPosX;

  const facePolygons: Vec2[][] = crossesCenterline
    ? [clipConvexByCenterline(ccw, -1), clipConvexByCenterline(ccw, 1)].filter(
        (sub) => sub.length >= 3
      )
    : [ccw];

  const perimeter = crossesCenterline ? insertCenterlinePerimeterVertices(ccw) : ccw;
  const positions: number[] = [];

  const toLocalFront = (p: Vec2): Vec3Tuple => ({
    x: p.x - centroid.x,
    y: p.y - centroid.y,
    z: bladeHalfThicknessAt(p.x, p.y),
  });

  const toLocalBack = (p: Vec2): Vec3Tuple => ({
    x: p.x - centroid.x,
    y: p.y - centroid.y,
    z: -bladeHalfThicknessAt(p.x, p.y),
  });

  // Front (+Z) and back (-Z) faceted diamond surfaces
  for (const sub of facePolygons) {
    const v0F = toLocalFront(sub[0]);
    const v0B = toLocalBack(sub[0]);
    for (let i = 1; i < sub.length - 1; i++) {
      const viF = toLocalFront(sub[i]);
      const vnF = toLocalFront(sub[i + 1]);
      pushTriangle(positions, v0F, viF, vnF);

      const viB = toLocalBack(sub[i]);
      const vnB = toLocalBack(sub[i + 1]);
      pushTriangle(positions, v0B, vnB, viB);
    }
  }

  // Watertight perimeter side walls (outward-facing normals for CCW perimeter a -> b)
  const m = perimeter.length;
  for (let i = 0; i < m; i++) {
    const a = perimeter[i];
    const b = perimeter[(i + 1) % m];
    const aF = toLocalFront(a);
    const bF = toLocalFront(b);
    const aB = toLocalBack(a);
    const bB = toLocalBack(b);

    pushTriangle(positions, aF, aB, bB);
    pushTriangle(positions, aF, bB, bF);
  }

  return buildFlatGeometry(positions);
}

/**
 * Builds the unified closed 3D faceted outer blade shell in world coordinates,
 * sharing the exact `buildBladeOutline2D(12)` silhouette, central diamond ridge at x = 0,
 * and `bladeHalfThicknessAt(x, y)` thickness profile.
 */
export function buildSeamlessBladeGeometry(): THREE.BufferGeometry {
  const outline = buildBladeOutline2D(12);

  // outline[0] is top tip (0, yTop); walking forward visits -X side down to bottom tip (min y)
  let bottomIdx = 0;
  for (let i = 1; i < outline.length; i++) {
    if (outline[i].y < outline[bottomIdx].y) {
      bottomIdx = i;
    }
  }

  interface BladeStation {
    y: number;
    halfWidth: number;
  }

  const stations: BladeStation[] = [];
  for (let i = 0; i <= bottomIdx; i++) {
    const pt = outline[i];
    stations.push({
      y: pt.y,
      halfWidth: Math.abs(pt.x),
    });
  }

  const positions: number[] = [];

  const makePoint = (x: number, y: number, signZ: 1 | -1): Vec3Tuple => ({
    x,
    y,
    z: signZ * bladeHalfThicknessAt(x, y),
  });

  const last = stations.length - 1;
  const topTip: Vec3Tuple = { x: 0, y: stations[0].y, z: 0 };
  const botTip: Vec3Tuple = { x: 0, y: stations[last].y, z: 0 };

  // Upper tip cap (station 0 -> station 1)
  {
    const s1 = stations[1];
    const l1F = makePoint(-s1.halfWidth, s1.y, 1);
    const c1F = makePoint(0, s1.y, 1);
    const r1F = makePoint(s1.halfWidth, s1.y, 1);
    const l1B = makePoint(-s1.halfWidth, s1.y, -1);
    const c1B = makePoint(0, s1.y, -1);
    const r1B = makePoint(s1.halfWidth, s1.y, -1);

    pushTriangle(positions, topTip, l1F, c1F);
    pushTriangle(positions, topTip, c1F, r1F);
    pushTriangle(positions, topTip, c1B, l1B);
    pushTriangle(positions, topTip, r1B, c1B);
    pushTriangle(positions, topTip, l1B, l1F);
    pushTriangle(positions, topTip, r1F, r1B);
  }

  // Interior bands between consecutive non-tip stations
  for (let i = 1; i < last - 1; i++) {
    const upper = stations[i];
    const lower = stations[i + 1];

    const uLF = makePoint(-upper.halfWidth, upper.y, 1);
    const uCF = makePoint(0, upper.y, 1);
    const uRF = makePoint(upper.halfWidth, upper.y, 1);
    const uLB = makePoint(-upper.halfWidth, upper.y, -1);
    const uCB = makePoint(0, upper.y, -1);
    const uRB = makePoint(upper.halfWidth, upper.y, -1);

    const lLF = makePoint(-lower.halfWidth, lower.y, 1);
    const lCF = makePoint(0, lower.y, 1);
    const lRF = makePoint(lower.halfWidth, lower.y, 1);
    const lLB = makePoint(-lower.halfWidth, lower.y, -1);
    const lCB = makePoint(0, lower.y, -1);
    const lRB = makePoint(lower.halfWidth, lower.y, -1);

    // Front-left bevel
    pushTriangle(positions, uCF, uLF, lLF);
    pushTriangle(positions, uCF, lLF, lCF);
    // Front-right bevel
    pushTriangle(positions, uRF, uCF, lCF);
    pushTriangle(positions, uRF, lCF, lRF);

    // Back-left bevel
    pushTriangle(positions, uCB, lLB, uLB);
    pushTriangle(positions, uCB, lCB, lLB);
    // Back-right bevel
    pushTriangle(positions, uRB, lCB, uCB);
    pushTriangle(positions, uRB, lRB, lCB);

    // Left outer blade edge
    pushTriangle(positions, uLF, uLB, lLB);
    pushTriangle(positions, uLF, lLB, lLF);
    // Right outer blade edge
    pushTriangle(positions, lRF, lRB, uRB);
    pushTriangle(positions, lRF, uRB, uRF);
  }

  // Lower tip cap (station last - 1 -> bottom tip)
  {
    const sPrev = stations[last - 1];
    const lF = makePoint(-sPrev.halfWidth, sPrev.y, 1);
    const cF = makePoint(0, sPrev.y, 1);
    const rF = makePoint(sPrev.halfWidth, sPrev.y, 1);
    const lB = makePoint(-sPrev.halfWidth, sPrev.y, -1);
    const cB = makePoint(0, sPrev.y, -1);
    const rB = makePoint(sPrev.halfWidth, sPrev.y, -1);

    pushTriangle(positions, cF, lF, botTip);
    pushTriangle(positions, rF, cF, botTip);
    pushTriangle(positions, cB, botTip, lB);
    pushTriangle(positions, rB, botTip, cB);
    pushTriangle(positions, lF, lB, botTip);
    pushTriangle(positions, botTip, rB, rF);
  }

  return buildFlatGeometry(positions);
}

/**
 * Builds front and back 3D line segments hugging the blade surface at ±(z + 0.0015)
 * for crisp, zero-z-fighting internal fracture seam flash rendering.
 */
export function buildSeamFlashGeometry(seams: SeamSegment2D[]): THREE.BufferGeometry {
  const positions = new Float32Array(seams.length * 4 * 3);
  let ptr = 0;

  for (const seam of seams) {
    const za = bladeHalfThicknessAt(seam.a.x, seam.a.y) + SEAM_SURFACE_OFFSET;
    const zb = bladeHalfThicknessAt(seam.b.x, seam.b.y) + SEAM_SURFACE_OFFSET;

    // Front face segment
    positions[ptr++] = seam.a.x;
    positions[ptr++] = seam.a.y;
    positions[ptr++] = za;
    positions[ptr++] = seam.b.x;
    positions[ptr++] = seam.b.y;
    positions[ptr++] = zb;

    // Back face segment
    positions[ptr++] = seam.a.x;
    positions[ptr++] = seam.a.y;
    positions[ptr++] = -za;
    positions[ptr++] = seam.b.x;
    positions[ptr++] = seam.b.y;
    positions[ptr++] = -zb;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Builds a true 8-triangular-face sharp 3D octahedron with non-indexed flat-shaded normals
 * (24 vertices).
 * - `axis === 'y'` (hilt): upper tip at `+innerLen`, lower tip at `-outerLen`, waist in XZ plane.
 * - `axis === 'x'` (guard shards): inner tip at `-innerLen`, outer tip at `+outerLen`, waist in YZ plane.
 */
export function buildOctahedronGeometry(
  innerLen: number,
  outerLen: number,
  waistRadius: number,
  axis: 'y' | 'x' = 'y'
): THREE.BufferGeometry {
  const positions: number[] = [];

  if (axis === 'y') {
    const top: Vec3Tuple = { x: 0, y: innerLen, z: 0 };
    const bottom: Vec3Tuple = { x: 0, y: -outerLen, z: 0 };
    const w0: Vec3Tuple = { x: waistRadius, y: 0, z: 0 };
    const w1: Vec3Tuple = { x: 0, y: 0, z: waistRadius };
    const w2: Vec3Tuple = { x: -waistRadius, y: 0, z: 0 };
    const w3: Vec3Tuple = { x: 0, y: 0, z: -waistRadius };

    // 4 upper faces (outward CCW)
    pushTriangle(positions, top, w1, w0);
    pushTriangle(positions, top, w2, w1);
    pushTriangle(positions, top, w3, w2);
    pushTriangle(positions, top, w0, w3);

    // 4 lower faces (outward CCW)
    pushTriangle(positions, bottom, w0, w1);
    pushTriangle(positions, bottom, w1, w2);
    pushTriangle(positions, bottom, w2, w3);
    pushTriangle(positions, bottom, w3, w0);
  } else {
    const inner: Vec3Tuple = { x: -innerLen, y: 0, z: 0 };
    const outer: Vec3Tuple = { x: outerLen, y: 0, z: 0 };
    const w0: Vec3Tuple = { x: 0, y: waistRadius, z: 0 };
    const w1: Vec3Tuple = { x: 0, y: 0, z: waistRadius };
    const w2: Vec3Tuple = { x: 0, y: -waistRadius, z: 0 };
    const w3: Vec3Tuple = { x: 0, y: 0, z: -waistRadius };

    // 4 outer long-tip faces (+X, outward CCW)
    pushTriangle(positions, outer, w0, w1);
    pushTriangle(positions, outer, w1, w2);
    pushTriangle(positions, outer, w2, w3);
    pushTriangle(positions, outer, w3, w0);

    // 4 inner short-base faces (-X, outward CCW)
    pushTriangle(positions, inner, w1, w0);
    pushTriangle(positions, inner, w2, w1);
    pushTriangle(positions, inner, w3, w2);
    pushTriangle(positions, inner, w0, w3);
  }

  return buildFlatGeometry(positions);
}
