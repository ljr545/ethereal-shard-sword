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
 * into 100 razor-sharp, strictly left-right mirrored, zero-gap, zero-overlap 2D crystal splinters
 * (1 upper spear tip + 1 lower fang tip + 6 centerline spine diamonds + 46 mirrored left/right pairs)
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
  const rightAll: Vec2[] = [outline[0]];
  for (let i = outline.length - 1; i >= bottomIdx; i--) {
    rightAll.push(outline[i]);
  }
  // rightAll = [top(4), corner1(48), corner2(108), bez0(208), bez1, ..., bez12(276)]
  const C0 = clonePt(rightAll[0]); // (0, 4)
  const R_CORNER1 = clonePt(rightAll[1]); // (7, 48)
  const R_CORNER2 = clonePt(rightAll[2]); // (10, 108)
  const lowerBezierRight = rightAll.slice(3); // length 13: bez[0]=(10,208) .. bez[12]=(0,276)

  const edgeRightAt = (refY: number): Vec2 => refToWorld(getBladeHalfWidthAtRefY(refY), refY);

  // 14 right-edge stations (preserving exact outline corners at 48, 108, and lower Bezier vertices)
  const R0 = edgeRightAt(28 + range(-1.2, 1.2));
  const R1 = R_CORNER1; // exact (7, 48)
  const R2 = edgeRightAt(68 + range(-1.8, 1.8));
  const R3 = edgeRightAt(88 + range(-1.8, 1.8));
  const R4 = R_CORNER2; // exact (10, 108)
  const R5 = edgeRightAt(124 + range(-1.8, 1.8));
  const R6 = edgeRightAt(142 + range(-1.8, 1.8));
  const R7 = edgeRightAt(158 + range(-1.8, 1.8));
  const R8 = edgeRightAt(176 + range(-1.8, 1.8));
  const R9 = edgeRightAt(192 + range(-1.8, 1.8));
  const bez0 = 0; // (10, 208)
  const bez1 = 3; // ~227
  const bez2 = 6; // ~246
  const bez3 = 8; // ~257

  // 14 staggered centerline spine vertices (interleaved with right-edge stations for steep acute fractures)
  const C1 = refToWorld(0, 40 + range(-1.2, 1.2));
  const C2 = refToWorld(0, 56 + range(-1.4, 1.4));
  const C3 = refToWorld(0, 76 + range(-1.4, 1.4));
  const C4 = refToWorld(0, 94 + range(-1.4, 1.4));
  const C5 = refToWorld(0, 114 + range(-1.4, 1.4));
  const C6 = refToWorld(0, 130 + range(-1.4, 1.4));
  const C7 = refToWorld(0, 150 + range(-1.4, 1.4));
  const C8 = refToWorld(0, 166 + range(-1.4, 1.4));
  const C9 = refToWorld(0, 186 + range(-1.4, 1.4));
  const C10 = refToWorld(0, 202 + range(-1.4, 1.4));
  const C11 = refToWorld(0, 220 + range(-1.2, 1.2));
  const C12 = refToWorld(0, 234 + range(-1.1, 1.1));
  const C13 = refToWorld(0, 250 + range(-1.0, 1.0));
  const C14 = refToWorld(0, 260 + range(-0.8, 0.8));

  const shards: BladeShard2D[] = [];
  let pairCounter = 0;
  let spineCounter = 0;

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

  /**
   * Compute an interior point strictly inside convex quad (ca, ra, rb, cb) via bilinear weights
   * u in (0, 1) along X (center -> edge) and v in (0, 1) along Y (top -> bottom).
   */
  const quadInterior = (ca: Vec2, ra: Vec2, rb: Vec2, cb: Vec2, u: number, v: number): Vec2 => {
    const topX = ca.x + (ra.x - ca.x) * u;
    const topY = ca.y + (ra.y - ca.y) * u;
    const botX = cb.x + (rb.x - cb.x) * u;
    const botY = cb.y + (rb.y - cb.y) * u;
    return {
      x: topX + (botX - topX) * v,
      y: topY + (botY - topY) * v,
    };
  };

  /**
   * Emits a 7-shard Diamond Band: 1 self-symmetric centerline diamond + 3 mirrored side pairs.
   * `outerChain` walks from top-right vertex down to bottom-right vertex along the exact blade edge.
   */
  const pushDiamondBand = (ca: Vec2, cb: Vec2, outerChain: Vec2[], uFactor = 0.36): void => {
    const ra = outerChain[0];
    const rb = outerChain[outerChain.length - 1];
    const u = uFactor + range(-0.04, 0.04);
    const v = 0.5 + range(-0.06, 0.06);
    // Keep M.y strictly between ca.y and cb.y so the center diamond [ca, mirror(M), cb, M] stays strictly convex
    const rawM = quadInterior(ca, ra, rb, cb, u, v);
    const minY = Math.min(ca.y, cb.y);
    const maxY = Math.max(ca.y, cb.y);
    const padY = (maxY - minY) * 0.22;
    const M: Vec2 = {
      x: rawM.x,
      y: Math.max(minY + padY, Math.min(maxY - padY, rawM.y)),
    };

    pushShard(`shard-center-spine-${spineCounter++}`, 'center-spine', null, [ca, mirrorX(M), cb, M]);
    pushMirroredPair([ra, ca, M]);
    const outerShard: Vec2[] = [M];
    for (let i = outerChain.length - 1; i >= 0; i--) {
      outerShard.push(outerChain[i]);
    }
    pushMirroredPair(outerShard);
    pushMirroredPair([M, cb, rb]);
  };

  /**
   * Emits an 8-shard Quad-Split Band: 4 mirrored acute crystal splinters meeting at interior point M.
   */
  const pushQuadSplitBand = (ca: Vec2, cb: Vec2, outerChain: Vec2[], uFactor = 0.46): void => {
    const ra = outerChain[0];
    const rb = outerChain[outerChain.length - 1];
    const M = quadInterior(ca, ra, rb, cb, uFactor + range(-0.05, 0.05), 0.5 + range(-0.07, 0.07));
    pushMirroredPair([ra, ca, M]);
    pushMirroredPair([ca, cb, M]);
    pushMirroredPair([M, cb, rb]);
    const outerShard: Vec2[] = [M];
    for (let i = outerChain.length - 1; i >= 0; i--) {
      outerShard.push(outerChain[i]);
    }
    pushMirroredPair(outerShard);
  };

  // 1. Upper spear-tip diamond (1 shard)
  pushShard('shard-center-tip-top', 'center-tip-top', null, [C0, mirrorX(R0), C1, R0]);

  // 2. Thirteen alternating Quad-Split (8 shards) & Diamond (7 shards) bands = 7*8 + 6*7 = 98 shards
  pushQuadSplitBand(C1, C2, [R0, R1], 0.44);
  pushDiamondBand(C2, C3, [R1, R2], 0.35);
  pushQuadSplitBand(C3, C4, [R2, R3], 0.46);
  pushDiamondBand(C4, C5, [R3, R4], 0.35);
  pushQuadSplitBand(C5, C6, [R4, R5], 0.46);
  pushDiamondBand(C6, C7, [R5, R6], 0.34);
  pushQuadSplitBand(C7, C8, [R6, R7], 0.46);
  pushDiamondBand(C8, C9, [R7, R8], 0.34);
  pushQuadSplitBand(C9, C10, [R8, R9], 0.46);
  pushDiamondBand(C10, C11, [R9, lowerBezierRight[bez0]], 0.34);
  pushQuadSplitBand(C11, C12, lowerBezierRight.slice(bez0, bez1 + 1), 0.45);
  pushDiamondBand(C12, C13, lowerBezierRight.slice(bez1, bez2 + 1), 0.34);
  pushQuadSplitBand(C13, C14, lowerBezierRight.slice(bez2, bez3 + 1), 0.44);

  // 3. Lower fang tip hugging exact remaining Bezier vertices bez3..bez12 (1 shard)
  // Total = 1 + 98 + 1 = 100 shards
  const bottomTipPoly: Vec2[] = [C14];
  for (let i = bez3; i < lowerBezierRight.length; i++) {
    bottomTipPoly.push(mirrorX(lowerBezierRight[i]));
  }
  for (let i = lowerBezierRight.length - 2; i >= bez3; i--) {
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
