import {
  Vec2,
  buildBladeOutline2D,
  getBladeHalfWidthAtRefY,
  refToWorld,
} from './blueprint';

export type ShardRole =
  | 'center-tip-top'
  | 'center-tip-bottom'
  | 'center-spine'
  | 'left'
  | 'right';

export interface BladeShard2D {
  id: string;
  role: ShardRole;
  pairId: string | null;
  polygon: Vec2[];
  centroid: Vec2;
  area: number;
}

export interface SeamSegment2D {
  a: Vec2;
  b: Vec2;
}

export interface BladePartitionResult {
  shards: BladeShard2D[];
  seams: SeamSegment2D[];
  totalArea: number;
}

const CENTERLINE_SNAP_EPS = 1e-10;
const DEFAULT_SEED = 2026;

/**
 * Deterministic Mulberry32 PRNG returning values in [0, 1).
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function signedPolygonArea2D(poly: Vec2[]): number {
  const n = poly.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

/**
 * Returns the unsigned area of a simple 2D polygon via the shoelace formula.
 */
export function polygonArea2D(poly: Vec2[]): number {
  return Math.abs(signedPolygonArea2D(poly));
}

function polygonCentroid2D(poly: Vec2[]): Vec2 {
  const n = poly.length;
  if (n === 0) return { x: 0, y: 0 };
  const area2 = 2 * signedPolygonArea2D(poly);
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
  return { x: cx / denom, y: cy / denom };
}

function snapCenterlineCoord(p: Vec2): Vec2 {
  return {
    x: Math.abs(p.x) < CENTERLINE_SNAP_EPS ? 0 : p.x,
    y: p.y,
  };
}

function mirrorX(p: Vec2): Vec2 {
  return snapCenterlineCoord({ x: -p.x, y: p.y });
}

function clonePt(p: Vec2): Vec2 {
  return { x: p.x, y: p.y };
}

function edgeKey(a: Vec2, b: Vec2): string {
  const k1 = `${a.x.toFixed(6)},${a.y.toFixed(6)}`;
  const k2 = `${b.x.toFixed(6)},${b.y.toFixed(6)}`;
  return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
}

function ensureCCW(poly: Vec2[]): Vec2[] {
  const cleaned = poly.map((p) => snapCenterlineCoord(p));
  return signedPolygonArea2D(cleaned) < 0 ? cleaned.slice().reverse() : cleaned;
}

/**
 * Deterministically partitions the exact convex `v16` blade outline (`buildBladeOutline2D(12)`)
 * into 31 razor-sharp, strictly left-right mirrored, zero-gap, zero-overlap 2D crystal splinters
 * (sharp diamond tips, sandwiched acute centerline diamonds, and elongated acute blade-dagger pairs)
 * and extracts every deduplicated internal fracture seam segment.
 */
export function partitionBladeShards(seed = DEFAULT_SEED): BladePartitionResult {
  const rand = mulberry32(seed);
  const range = (min: number, max: number) => min + (max - min) * rand();

  // Extract exact v16 lower Bezier stations from buildBladeOutline2D(12) so outer coverage is 100.00% exact
  const outline = buildBladeOutline2D(12);
  let bottomIdx = 0;
  for (let i = 1; i < outline.length; i++) {
    if (outline[i].y < outline[bottomIdx].y) {
      bottomIdx = i;
    }
  }
  // Walking backward from outline.length -> bottomIdx visits the right (+X) side from top to bottom
  // Right-side lower Bezier vertices start at refY = 208 down to refY = 276 (13 vertices: indices 0..12)
  const rightAll: Vec2[] = [outline[0]];
  for (let i = outline.length - 1; i >= bottomIdx; i--) {
    rightAll.push(outline[i]);
  }
  // rightAll = [top(4), corner1(48), corner2(108), bez0(208), bez1, ..., bez12(276)]
  const C0 = clonePt(rightAll[0]); // (0, 4)
  const R1 = clonePt(rightAll[1]); // (7, 48)
  const R2 = clonePt(rightAll[2]); // (10, 108)
  const lowerBezierRight = rightAll.slice(3); // length 13: index 0 is (10, 208), index 12 is (0, 276)
  const R5 = clonePt(lowerBezierRight[0]); // (10, 208)

  // Irregular seeded right-edge stations along parallel blade (y ∈ [108, 208])
  const edgeRightAt = (refY: number): Vec2 => refToWorld(getBladeHalfWidthAtRefY(refY), refY);
  const R3 = edgeRightAt(144 + range(-3.5, 3.5));
  const R4 = edgeRightAt(176 + range(-3.5, 3.5));
  const bezSplitIdx = 5; // t = 5/12 (~refY = 241.9)
  const R6 = clonePt(lowerBezierRight[bezSplitIdx]);

  // Staggered centerline spine vertices (strictly interleaved with outer edge vertices for steep sharp diagonals)
  const C1 = refToWorld(0, 67 + range(-3.0, 3.0));
  const C2 = refToWorld(0, 100 + range(-3.0, 3.0));
  const C3 = refToWorld(0, 136 + range(-3.0, 3.0));
  const C4 = refToWorld(0, 169 + range(-3.0, 3.0));
  const C5 = refToWorld(0, 212 + range(-2.0, 2.0));
  const C6 = refToWorld(0, 234 + range(-1.8, 1.8));

  // Interior sharp kite vertices for the 3 sandwiched centerline diamonds (strictly inside each diamond band)
  const M1 = refToWorld(4.8 + range(-0.7, 0.7), 119 + range(-2.5, 2.5));
  const M2 = refToWorld(5.1 + range(-0.7, 0.7), 191 + range(-2.5, 2.5));
  const M3 = refToWorld(4.3 + range(-0.5, 0.5), 223 + range(-1.5, 1.5));

  const shards: BladeShard2D[] = [];
  let pairCounter = 0;

  const pushShard = (id: string, role: ShardRole, pairId: string | null, rawPoly: Vec2[]): void => {
    const polygon = ensureCCW(rawPoly.map(clonePt));
    const area = polygonArea2D(polygon);
    const centroid = snapCenterlineCoord(polygonCentroid2D(polygon));
    shards.push({ id, role, pairId, polygon, centroid, area });
  };

  const pushMirroredPair = (rightPoly: Vec2[]): void => {
    const pairId = `pair-${pairCounter}`;
    const rightCCW = ensureCCW(rightPoly.map(clonePt));
    const leftCCW = ensureCCW(rightCCW.map(mirrorX));
    pushShard(`shard-left-${pairCounter}`, 'left', pairId, leftCCW);
    pushShard(`shard-right-${pairCounter}`, 'right', pairId, rightCCW);
    pairCounter += 1;
  };

  // 1. Razor-sharp self-symmetrical upper spear-tip diamond
  pushShard('shard-center-tip-top', 'center-tip-top', null, [C0, mirrorX(R1), C1, R1]);

  // 2. Band 1 — Upper bevel steep diagonal pair (R1(48) -> R2(108), C1(~67) -> C2(~100))
  // Steep diagonal C1 -> R2 yields two razor-sharp elongated daggers
  pushMirroredPair([R1, C1, R2]);
  pushMirroredPair([C1, C2, R2]);

  // 3. Band 2 — Upper-mid sharp diamond band (C2 -> C3, R2 -> R3, interior M1)
  pushShard('shard-center-spine-0', 'center-spine', null, [C2, mirrorX(M1), C3, M1]);
  pushMirroredPair([R2, C2, M1]);
  pushMirroredPair([R2, M1, R3]);
  pushMirroredPair([M1, C3, R3]);

  // 4. Band 3 — Mid-blade opposite-slant steep diagonal pair (R3 -> R4, C3 -> C4)
  // Diagonal R3 -> C4 alternates fracture direction so shards feel organically shattered
  pushMirroredPair([R3, C3, C4]);
  pushMirroredPair([R3, C4, R4]);

  // 5. Band 4 — Lower-mid sharp diamond band (C4 -> C5, R4 -> R5(208), interior M2)
  pushShard('shard-center-spine-1', 'center-spine', null, [C4, mirrorX(M2), C5, M2]);
  pushMirroredPair([R4, C4, M2]);
  pushMirroredPair([R4, M2, R5]);
  pushMirroredPair([M2, C5, R5]);

  // 6. Band 5 — Smooth lower Bezier diamond band (C5 -> C6, R5(bez0) -> R6(bez5), interior M3)
  pushShard('shard-center-spine-2', 'center-spine', null, [C5, mirrorX(M3), C6, M3]);
  pushMirroredPair([R5, C5, M3]);
  // Outer curve shard hugs exact lower Bezier segments bez0..bez5 with razor-sharp inner apex at M3
  const lowerOuterCurveShard: Vec2[] = [M3];
  for (let i = bezSplitIdx; i >= 0; i--) {
    lowerOuterCurveShard.push(lowerBezierRight[i]);
  }
  pushMirroredPair(lowerOuterCurveShard);
  pushMirroredPair([M3, C6, R6]);

  // 7. Razor-sharp self-symmetrical lower fang tip (C6 -> smooth Bezier arc -> bottom tip -> mirrored arc)
  const bottomTipPoly: Vec2[] = [C6];
  for (let i = bezSplitIdx; i < lowerBezierRight.length; i++) {
    bottomTipPoly.push(mirrorX(lowerBezierRight[i]));
  }
  for (let i = lowerBezierRight.length - 2; i >= bezSplitIdx; i--) {
    bottomTipPoly.push(lowerBezierRight[i]);
  }
  pushShard('shard-center-tip-bottom', 'center-tip-bottom', null, bottomTipPoly);

  // Extract deduplicated internal fracture seams: any edge shared by two shards is an internal seam
  const edgeCounts = new Map<string, { a: Vec2; b: Vec2; count: number }>();
  for (const shard of shards) {
    const poly = shard.polygon;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const key = edgeKey(a, b);
      const entry = edgeCounts.get(key);
      if (entry) {
        entry.count += 1;
      } else {
        edgeCounts.set(key, { a: clonePt(a), b: clonePt(b), count: 1 });
      }
    }
  }

  const seams: SeamSegment2D[] = [];
  for (const entry of edgeCounts.values()) {
    if (entry.count >= 2) {
      seams.push({ a: entry.a, b: entry.b });
    }
  }

  const totalArea = shards.reduce((acc, s) => acc + s.area, 0);

  return {
    shards,
    seams,
    totalArea,
  };
}
