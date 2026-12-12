import fs from 'node:fs';
import path from 'node:path';
import {
  buildBladeOutline2D,
  getGuardShardSpecs,
  getHiltSpec,
  getBladeHalfWidthAtRefY,
  refToWorld,
  SWORD_UNIT_SCALE,
} from '../src/sword/blueprint.ts';
import { partitionBladeShards } from '../src/sword/shardPartition.ts';
import { bladeHalfThicknessAt } from '../src/sword/crystalGeometry.ts';

const outline = buildBladeOutline2D(12);
const partition = partitionBladeShards(2026);
const hilt = getHiltSpec();
const guards = getGuardShardSpecs();

const payload = {
  scale: SWORD_UNIT_SCALE,
  bladeTopY: refToWorld(0, 4).y,
  bladeBottomY: refToWorld(0, 276).y,
  outline2D: outline,
  outlineWithThickness: outline.map((p) => ({
    x: p.x,
    y: p.y,
    halfZ: bladeHalfThicknessAt(p.x, p.y),
  })),
  spineStations: (() => {
    // Sample vertical centerline stations matching outline
    const ys = Array.from(new Set(outline.map((p) => Number(p.y.toFixed(6))))).sort((a, b) => b - a);
    return ys.map((y) => {
      const refY = (refToWorld(0, 0).y - y) / SWORD_UNIT_SCALE;
      return {
        y,
        halfW: getBladeHalfWidthAtRefY(refY) * SWORD_UNIT_SCALE,
        spineHalfZ: bladeHalfThicknessAt(0, y),
        edgeHalfZ: bladeHalfThicknessAt(getBladeHalfWidthAtRefY(refY) * SWORD_UNIT_SCALE, y),
      };
    });
  })(),
  hilt,
  guards,
  shards: partition.shards.map((s) => ({
    id: s.id,
    role: s.role,
    pairId: s.pairId,
    centroid: s.centroid,
    area: s.area,
    polygon: s.polygon.map((p) => ({
      x: p.x,
      y: p.y,
      halfZ: bladeHalfThicknessAt(p.x, p.y),
    })),
  })),
  seams: partition.seams.map((seg) => ({
    a: { x: seg.a.x, y: seg.a.y, halfZ: bladeHalfThicknessAt(seg.a.x, seg.a.y) },
    b: { x: seg.b.x, y: seg.b.y, halfZ: bladeHalfThicknessAt(seg.b.x, seg.b.y) },
  })),
};

const outPath = path.resolve('assets', 'sword_blueprint.json');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
console.log(
  `[blueprint] Exported ${payload.shards.length} shards, ${payload.seams.length} seams, ${payload.guards.length} guards -> ${outPath}`
);
