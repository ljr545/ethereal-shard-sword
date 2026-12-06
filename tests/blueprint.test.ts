import { describe, it, expect } from 'vitest';
import {
  SWORD_UNIT_SCALE,
  refToWorld,
  getBladeHalfWidthAtRefY,
  buildBladeOutline2D,
  getHiltSpec,
  getGuardShardSpecs,
} from '../src/sword/blueprint';

describe('v16 sword blueprint', () => {
  it('maintains exact v16 vertical split (blade 272, gap 22, hilt 128)', () => {
    const bladeTop = refToWorld(0, 4).y;
    const bladeBottom = refToWorld(0, 276).y;
    const hilt = getHiltSpec();
    const bladeLen = bladeTop - bladeBottom;
    const gapLen = bladeBottom - hilt.topY;
    const hiltLen = hilt.topY - hilt.bottomY;
    const total = bladeLen + gapLen + hiltLen;
    expect(SWORD_UNIT_SCALE).toBeCloseTo(0.01, 6);
    expect(total).toBeCloseTo(4.22, 4);
    expect(bladeLen / total).toBeCloseTo(272 / 422, 3);
    expect(gapLen / total).toBeCloseTo(22 / 422, 3);
    expect(hiltLen / total).toBeCloseTo(128 / 422, 3);
  });

  it('has equal-width parallel blade body and outward-convex two-stage upper tip', () => {
    expect(getBladeHalfWidthAtRefY(108)).toBeCloseTo(10, 5);
    expect(getBladeHalfWidthAtRefY(158)).toBeCloseTo(10, 5);
    expect(getBladeHalfWidthAtRefY(208)).toBeCloseTo(10, 5);
    // Outward-convex check at y=48: linear chord from (10,108) to (0,4) is 4.23, v16 corner is 7 (> 4.23 and <= 10)
    const corner = getBladeHalfWidthAtRefY(48);
    expect(corner).toBeCloseTo(7, 5);
    expect(corner).toBeGreaterThan((10 * (48 - 4)) / (108 - 4));
    expect(corner).toBeLessThanOrEqual(10);
    expect(getBladeHalfWidthAtRefY(4)).toBeCloseTo(0, 5);
    expect(getBladeHalfWidthAtRefY(276)).toBeCloseTo(0, 5);
    // Smooth lower tip stays strictly inside (0, 10) and monotonically tapers down
    const lowerMid1 = getBladeHalfWidthAtRefY(230);
    const lowerMid2 = getBladeHalfWidthAtRefY(255);
    expect(lowerMid1).toBeLessThan(10);
    expect(lowerMid1).toBeGreaterThan(lowerMid2);
    expect(lowerMid2).toBeGreaterThan(0);
  });

  it('produces a closed, strictly mirrored 2D blade outline with smooth lower tip', () => {
    const pts = buildBladeOutline2D(12);
    expect(pts.length).toBeGreaterThan(20);
    for (const p of pts) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
    const maxX = Math.max(...pts.map((p) => p.x));
    const minX = Math.min(...pts.map((p) => p.x));
    expect(maxX + minX).toBeCloseTo(0, 5);

    // Positive signed area confirms CCW winding in standard +Y-up world coordinates
    let signedArea2 = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      signedArea2 += a.x * b.y - b.x * a.y;
    }
    expect(signedArea2).toBeGreaterThan(0);

    // Every non-zero-x vertex has an exact mirror partner (-x, y)
    for (const p of pts) {
      if (Math.abs(p.x) > 1e-6) {
        const hasMirror = pts.some(
          (q) => Math.abs(q.x + p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6
        );
        expect(hasMirror).toBe(true);
      }
    }
  });

  it('pins hilt 1:4.3 upper:lower ratio and 6 disconnected tangent-splayed +X guard octahedra', () => {
    const hilt = getHiltSpec();
    const upper = hilt.topY - hilt.waistY;
    const lower = hilt.waistY - hilt.bottomY;
    expect(lower / upper).toBeCloseTo(104 / 24, 2);
    expect(hilt.waistHalfWidth).toBeCloseTo(11 * 0.01, 4);

    const guards = getGuardShardSpecs();
    expect(guards).toHaveLength(6);
    const expectedDegs = [-10, 20, 50, 78, 102, 126];
    guards.forEach((g, idx) => {
      expect(g.index).toBe(idx);
      expect(g.position.x).toBeGreaterThan(hilt.waistHalfWidth);
      expect(g.outerLength).toBeGreaterThan(g.innerLength * 3);
      expect(g.innerLength).toBeCloseTo(7.6 * SWORD_UNIT_SCALE, 5);
      expect(g.outerLength).toBeCloseTo(28.5 * SWORD_UNIT_SCALE, 5);
      expect(g.waistRadius).toBeCloseTo(5.1 * SWORD_UNIT_SCALE, 5);
      expect(g.rotationRad).toBeCloseTo((-expectedDegs[idx] * Math.PI) / 180, 5);
    });
    // Verify no adjacent guard centers collapse onto each other
    for (let i = 0; i < guards.length - 1; i++) {
      const dx = guards[i + 1].position.x - guards[i].position.x;
      const dy = guards[i + 1].position.y - guards[i].position.y;
      expect(Math.hypot(dx, dy)).toBeGreaterThan(0.18);
    }
  });
});
