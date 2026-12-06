import { describe, it, expect } from 'vitest';
import {
  bladeHalfThicknessAt,
  buildOctahedronGeometry,
  buildBladeShardGeometry,
  buildSeamlessBladeGeometry,
  buildSeamFlashGeometry,
} from '../src/sword/crystalGeometry';
import { partitionBladeShards } from '../src/sword/shardPartition';
import {
  getGuardShardSpecs,
  getBladeHalfWidthAtRefY,
  refToWorld,
  SWORD_UNIT_SCALE,
} from '../src/sword/blueprint';

describe('3D crystal geometry builders', () => {
  it('builds a true 8-triangular-face octahedron with exact top/bottom/waist bounds (y and x axes)', () => {
    const hiltGeom = buildOctahedronGeometry(0.24, 1.04, 0.11, 'y');
    const hiltPos = hiltGeom.getAttribute('position');
    expect(hiltPos.count).toBe(24); // 8 faces * 3 non-indexed vertices for razor-sharp facets
    hiltGeom.computeBoundingBox();
    expect(hiltGeom.boundingBox!.max.y).toBeCloseTo(0.24, 4);
    expect(hiltGeom.boundingBox!.min.y).toBeCloseTo(-1.04, 4);
    expect(hiltGeom.boundingBox!.max.x).toBeCloseTo(0.11, 4);
    expect(hiltGeom.boundingBox!.min.x).toBeCloseTo(-0.11, 4);
    expect(hiltGeom.boundingBox!.max.z).toBeCloseTo(0.11, 4);
    expect(hiltGeom.boundingBox!.min.z).toBeCloseTo(-0.11, 4);
    hiltGeom.dispose();

    const guardSpec = getGuardShardSpecs()[0];
    const guardGeom = buildOctahedronGeometry(
      guardSpec.innerLength,
      guardSpec.outerLength,
      guardSpec.waistRadius,
      'x'
    );
    const guardPos = guardGeom.getAttribute('position');
    expect(guardPos.count).toBe(24);
    guardGeom.computeBoundingBox();
    expect(guardGeom.boundingBox!.min.x).toBeCloseTo(-guardSpec.innerLength, 5);
    expect(guardGeom.boundingBox!.max.x).toBeCloseTo(guardSpec.outerLength, 5);
    expect(guardGeom.boundingBox!.max.y).toBeCloseTo(guardSpec.waistRadius, 5);
    expect(guardGeom.boundingBox!.min.y).toBeCloseTo(-guardSpec.waistRadius, 5);
    expect(guardGeom.boundingBox!.max.z).toBeCloseTo(guardSpec.waistRadius, 5);
    expect(guardGeom.boundingBox!.min.z).toBeCloseTo(-guardSpec.waistRadius, 5);
    guardGeom.dispose();
  });

  it('defines a diamond-ridge blade half-thickness profile tapering to sharp edges and zero at tips', () => {
    const midY = refToWorld(0, 158).y;
    const midHalfW = getBladeHalfWidthAtRefY(158) * SWORD_UNIT_SCALE;

    const spineZ = bladeHalfThicknessAt(0, midY);
    const halfZ = bladeHalfThicknessAt(midHalfW * 0.5, midY);
    const edgeZ = bladeHalfThicknessAt(midHalfW, midY);
    const leftEdgeZ = bladeHalfThicknessAt(-midHalfW, midY);

    expect(spineZ).toBeCloseTo(0.036, 4);
    expect(edgeZ).toBeCloseTo(0.003, 4);
    expect(leftEdgeZ).toBeCloseTo(edgeZ, 6);
    // Linear diamond slope from central spine to edge
    expect(halfZ).toBeCloseTo(0.5 * (spineZ + edgeZ), 5);

    // Smooth taper to 0 at both upper and lower tips
    expect(bladeHalfThicknessAt(0, refToWorld(0, 4).y)).toBeCloseTo(0, 6);
    expect(bladeHalfThicknessAt(0, refToWorld(0, 276).y)).toBeCloseTo(0, 6);
  });

  it('builds valid closed 3D meshes for every blade shard, unified shell, and seam lines without NaN', () => {
    const { shards, seams } = partitionBladeShards(2026);
    for (const shard of shards) {
      const g = buildBladeShardGeometry(shard.polygon);
      const pos = g.getAttribute('position');
      const norm = g.getAttribute('normal');
      expect(pos.count).toBeGreaterThanOrEqual(18);
      expect(pos.count % 3).toBe(0);
      expect(norm.count).toBe(pos.count);

      for (let i = 0; i < pos.count * 3; i++) {
        expect(Number.isFinite(pos.array[i])).toBe(true);
        expect(Number.isFinite(norm.array[i])).toBe(true);
      }

      // Centerline shards must be split cleanly along x = 0 so their front/back ridge reaches full spine z
      if (shard.role === 'center-spine') {
        let hasSpineVertex = false;
        for (let i = 0; i < pos.count; i++) {
          const wx = pos.getX(i) + shard.centroid.x;
          const wy = pos.getY(i) + shard.centroid.y;
          const wz = Math.abs(pos.getZ(i));
          if (Math.abs(wx) < 1e-5 && wz > 0.01) {
            expect(wz).toBeCloseTo(bladeHalfThicknessAt(0, wy), 5);
            hasSpineVertex = true;
          }
        }
        expect(hasSpineVertex).toBe(true);
      }

      g.dispose();
    }

    const shell = buildSeamlessBladeGeometry();
    const shellPos = shell.getAttribute('position');
    expect(shellPos.count).toBeGreaterThan(60);
    expect(shellPos.count % 3).toBe(0);
    for (let i = 0; i < shellPos.count * 3; i++) {
      expect(Number.isFinite(shellPos.array[i])).toBe(true);
    }
    // Verify shell spine ridge height matches bladeHalfThicknessAt
    shell.computeBoundingBox();
    expect(shell.boundingBox!.max.z).toBeCloseTo(0.036, 4);
    expect(shell.boundingBox!.min.z).toBeCloseTo(-0.036, 4);
    shell.dispose();

    const lines = buildSeamFlashGeometry(seams);
    const linePos = lines.getAttribute('position');
    expect(linePos.count).toBe(seams.length * 4); // front & back faces
    for (let i = 0; i < linePos.count * 3; i++) {
      expect(Number.isFinite(linePos.array[i])).toBe(true);
    }
    lines.dispose();
  });
});
