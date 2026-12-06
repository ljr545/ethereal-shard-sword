import { describe, it, expect } from 'vitest';
import { buildBladeOutline2D, refToWorld, Vec2 } from '../src/sword/blueprint';
import { partitionBladeShards, polygonArea2D } from '../src/sword/shardPartition';

function signedArea2D(poly: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return 0.5 * sum;
}

/**
 * Sutherland-Hodgman convex polygon intersection for independent zero-overlap verification.
 * Both `subject` and `clipper` must be CCW convex polygons.
 */
function intersectConvexPolygons(subject: Vec2[], clipper: Vec2[]): Vec2[] {
  let output = subject.slice();
  const eps = 1e-12;

  for (let i = 0; i < clipper.length; i++) {
    if (output.length === 0) return [];
    const c1 = clipper[i];
    const c2 = clipper[(i + 1) % clipper.length];
    const edgeX = c2.x - c1.x;
    const edgeY = c2.y - c1.y;

    const inside = (p: Vec2) => edgeX * (p.y - c1.y) - edgeY * (p.x - c1.x) >= -eps;
    const intersect = (a: Vec2, b: Vec2): Vec2 => {
      const da = edgeX * (a.y - c1.y) - edgeY * (a.x - c1.x);
      const db = edgeX * (b.y - c1.y) - edgeY * (b.x - c1.x);
      const denom = da - db;
      if (Math.abs(denom) < eps) return { x: a.x, y: a.y };
      const t = da / denom;
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
    };

    const input = output;
    output = [];
    for (let j = 0; j < input.length; j++) {
      const curr = input[j];
      const prev = input[(j + input.length - 1) % input.length];
      const currIn = inside(curr);
      const prevIn = inside(prev);
      if (currIn) {
        if (!prevIn) output.push(intersect(prev, curr));
        output.push(curr);
      } else if (prevIn) {
        output.push(intersect(prev, curr));
      }
    }
  }
  return output;
}

function isPointInsideConvexCCW(p: Vec2, poly: Vec2[], tol = 1e-6): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross < -tol) return false;
  }
  return true;
}

describe('mirrored blade shard partitioner', () => {
  it('generates 25–35 deterministic unique shards covering 100% of blade area with zero gaps and zero overlap', () => {
    const res1 = partitionBladeShards(2026);
    const res2 = partitionBladeShards(2026);
    expect(res1.shards.length).toBeGreaterThanOrEqual(25);
    expect(res1.shards.length).toBeLessThanOrEqual(35);
    expect(res1.shards.map((s) => s.centroid)).toEqual(res2.shards.map((s) => s.centroid));

    const outline = buildBladeOutline2D(12);
    const outlineArea = polygonArea2D(outline);
    const sumArea = res1.shards.reduce((acc, s) => acc + s.area, 0);

    expect(res1.totalArea).toBeCloseTo(outlineArea, 3);
    expect(sumArea).toBeCloseTo(res1.totalArea, 5);
    // Strict relative area match well within 0.5%
    expect(Math.abs(sumArea - outlineArea) / outlineArea).toBeLessThan(0.005);

    for (const shard of res1.shards) {
      expect(shard.polygon.length).toBeGreaterThanOrEqual(3);
      expect(shard.area).toBeGreaterThan(1e-5);
      // Every shard is a substantial non-sliver crystal facet (average area ~0.0155)
      expect(shard.area).toBeGreaterThan(0.002);
      // Strictly CCW winding and finite non-degenerate edges
      expect(signedArea2D(shard.polygon)).toBeCloseTo(shard.area, 6);
      expect(signedArea2D(shard.polygon)).toBeGreaterThan(1e-5);
      for (let i = 0; i < shard.polygon.length; i++) {
        const a = shard.polygon[i];
        const b = shard.polygon[(i + 1) % shard.polygon.length];
        expect(Number.isFinite(a.x) && Number.isFinite(a.y)).toBe(true);
        expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeGreaterThan(1e-6);
        expect(isPointInsideConvexCCW(a, outline, 1e-6)).toBe(true);
      }
    }

    // Strict pairwise zero-overlap check across all shard pairs
    for (let i = 0; i < res1.shards.length; i++) {
      for (let j = i + 1; j < res1.shards.length; j++) {
        const overlap = intersectConvexPolygons(
          res1.shards[i].polygon,
          res1.shards[j].polygon
        );
        const overlapArea = overlap.length >= 3 ? polygonArea2D(overlap) : 0;
        expect(overlapArea).toBeLessThan(1e-7);
      }
    }
  });

  it('includes self-symmetrical upper tip, lower tip, interior spine shards, and strict left-right mirrored pairs', () => {
    const { shards } = partitionBladeShards(2026);
    const topTips = shards.filter((s) => s.role === 'center-tip-top');
    const bottomTips = shards.filter((s) => s.role === 'center-tip-bottom');
    const spineShards = shards.filter((s) => s.role === 'center-spine');
    const leftShards = shards.filter((s) => s.role === 'left');
    const rightShards = shards.filter((s) => s.role === 'right');

    expect(topTips).toHaveLength(1);
    expect(bottomTips).toHaveLength(1);
    expect(spineShards.length).toBeGreaterThanOrEqual(3);
    expect(leftShards.length).toBe(rightShards.length);
    expect(leftShards.length).toBeGreaterThanOrEqual(8);

    // Top tip shard owns the exact top tip vertex; bottom tip shard owns the exact bottom tip vertex
    const topTipVertex = refToWorld(0, 4);
    const bottomTipVertex = refToWorld(0, 276);
    expect(
      topTips[0].polygon.some(
        (p) => Math.hypot(p.x - topTipVertex.x, p.y - topTipVertex.y) < 1e-5
      )
    ).toBe(true);
    expect(
      bottomTips[0].polygon.some(
        (p) => Math.hypot(p.x - bottomTipVertex.x, p.y - bottomTipVertex.y) < 1e-5
      )
    ).toBe(true);

    // Every centerline shard has pairId = null, centroid x ≈ 0, and exact mirror vertex symmetry
    for (const c of [...topTips, ...bottomTips, ...spineShards]) {
      expect(c.pairId).toBeNull();
      expect(c.centroid.x).toBeCloseTo(0, 4);
      for (const p of c.polygon) {
        if (Math.abs(p.x) > 1e-6) {
          const hasMirror = c.polygon.some(
            (q) => Math.abs(q.x + p.x) < 1e-5 && Math.abs(q.y - p.y) < 1e-5
          );
          expect(hasMirror).toBe(true);
        }
      }
    }

    // Every left shard stays in x <= 0 and has an exact mirrored right partner in x >= 0
    for (const l of leftShards) {
      expect(l.pairId).not.toBeNull();
      expect(l.centroid.x).toBeLessThan(0);
      for (const p of l.polygon) {
        expect(p.x).toBeLessThanOrEqual(1e-6);
      }

      const r = rightShards.find((s) => s.pairId === l.pairId);
      expect(r).toBeDefined();
      expect(r!.centroid.x).toBeCloseTo(-l.centroid.x, 4);
      expect(r!.centroid.y).toBeCloseTo(l.centroid.y, 4);
      expect(r!.area).toBeCloseTo(l.area, 4);
      expect(r!.polygon.length).toBe(l.polygon.length);
      for (const p of l.polygon) {
        const hasMirror = r!.polygon.some(
          (q) => Math.abs(q.x + p.x) < 1e-5 && Math.abs(q.y - p.y) < 1e-5
        );
        expect(hasMirror).toBe(true);
      }
    }
  });

  it('ensures every unique shard/pair has a distinct shape signature and extracts deduplicated internal fracture seams', () => {
    const { shards, seams } = partitionBladeShards(2026);
    const uniqueRepresentatives = shards.filter((s) => s.role !== 'right');
    const signatures = uniqueRepresentatives.map(
      (s) => `${s.polygon.length}:${s.area.toFixed(5)}:${s.centroid.y.toFixed(3)}`
    );
    expect(new Set(signatures).size).toBe(uniqueRepresentatives.length);
    expect(seams.length).toBeGreaterThanOrEqual(35);

    const outline = buildBladeOutline2D(12);
    const seenKeys = new Set<string>();
    for (const seam of seams) {
      const len = Math.hypot(seam.b.x - seam.a.x, seam.b.y - seam.a.y);
      expect(len).toBeGreaterThan(1e-5);
      expect(isPointInsideConvexCCW(seam.a, outline, 1e-5)).toBe(true);
      expect(isPointInsideConvexCCW(seam.b, outline, 1e-5)).toBe(true);

      // Canonical undirected key to guarantee no duplicate seams
      const k1 = `${seam.a.x.toFixed(5)},${seam.a.y.toFixed(5)}`;
      const k2 = `${seam.b.x.toFixed(5)},${seam.b.y.toFixed(5)}`;
      const key = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      expect(seenKeys.has(key)).toBe(false);
      seenKeys.add(key);
    }
  });

  it('makes every shard sharp and pointed (no boxy rectangular tiles)', () => {
    const { shards } = partitionBladeShards(2026);
    for (const shard of shards) {
      const poly = shard.polygon;
      let minAngleDeg = 180;
      for (let i = 0; i < poly.length; i++) {
        const prev = poly[(i + poly.length - 1) % poly.length];
        const curr = poly[i];
        const next = poly[(i + 1) % poly.length];
        const ux = prev.x - curr.x;
        const uy = prev.y - curr.y;
        const vx = next.x - curr.x;
        const vy = next.y - curr.y;
        const mag = Math.hypot(ux, uy) * Math.hypot(vx, vy);
        if (mag > 1e-12) {
          const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy) / mag));
          const deg = (Math.acos(cos) * 180) / Math.PI;
          if (deg < minAngleDeg) minAngleDeg = deg;
        }
      }
      // Every shard must have a crisp acute pointed tip (< 58°), never a boxy 90° rectangle
      expect(minAngleDeg).toBeLessThan(58);
    }
  });

  it('stays valid and zero-gap across alternative deterministic seeds', () => {
    const outlineArea = polygonArea2D(buildBladeOutline2D(12));
    for (const seed of [1, 42, 1337]) {
      const res = partitionBladeShards(seed);
      expect(res.shards.length).toBeGreaterThanOrEqual(25);
      expect(res.shards.length).toBeLessThanOrEqual(35);
      expect(Math.abs(res.totalArea - outlineArea) / outlineArea).toBeLessThan(0.005);
      expect(res.shards.filter((s) => s.role === 'center-tip-top')).toHaveLength(1);
      expect(res.shards.filter((s) => s.role === 'center-tip-bottom')).toHaveLength(1);
      expect(res.seams.length).toBeGreaterThanOrEqual(35);
      for (const s of res.shards) {
        expect(s.area).toBeGreaterThan(1e-5);
      }
    }
  });
});
