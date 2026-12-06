import { describe, it, expect } from 'vitest';
import { createSwordRig } from '../src/sword/swordAssembly';
import { buildCleanExportScene } from '../src/scene/glbExporter';

describe('clean live-pose GLB export builder', () => {
  it('exports strictly BladeShards, GuardShards, and Hilt at live pose and strips runtime VFX', () => {
    const rig = createSwordRig(2026);
    rig.update(0.5, 0.8, 0.9); // dispersed + flashing

    const clean = buildCleanExportScene(rig);
    const childNames = clean.children.map((c) => c.name).sort();
    expect(childNames).toEqual(['BladeShards', 'GuardShards', 'Hilt']);

    const exportedBladeGroup = clean.getObjectByName('BladeShards')!;
    expect(exportedBladeGroup.visible).toBe(true);
    expect(exportedBladeGroup.children.length).toBe(rig.bladeShardsGroup.children.length);
    expect(
      exportedBladeGroup.children[0].position.distanceTo(rig.bladeShardsGroup.children[0].position)
    ).toBeCloseTo(0, 5);

    const exportedGuardGroup = clean.getObjectByName('GuardShards')!;
    expect(exportedGuardGroup.visible).toBe(true);
    expect(exportedGuardGroup.children).toHaveLength(6);

    const exportedHilt = clean.getObjectByName('Hilt')!;
    expect(exportedHilt.visible).toBe(true);

    // Must never leak VFX, edge-highlight overlays, or duplicate seamless shell
    expect(clean.getObjectByName('SeamlessBladeShell')).toBeUndefined();
    expect(clean.getObjectByName('SeamFlashLines')).toBeUndefined();
    expect(clean.getObjectByName('CrystalEdgeHighlight')).toBeUndefined();
    rig.dispose();
  });

  it('forces BladeShards visible in exported scene even when assembled (where live shards group is hidden behind seamless shell)', () => {
    const rig = createSwordRig(2026);
    rig.update(0.016, 0, 0);
    expect(rig.bladeShardsGroup.visible).toBe(false);

    const clean = buildCleanExportScene(rig);
    const exportedBladeGroup = clean.getObjectByName('BladeShards')!;
    expect(exportedBladeGroup.visible).toBe(true);
    // Original live rig visibility must remain untouched
    expect(rig.bladeShardsGroup.visible).toBe(false);
    rig.dispose();
  });
});
