import { describe, it, expect } from 'vitest';
import { createSwordRig } from '../src/sword/swordAssembly';
import { getGuardShardSpecs, getHiltSpec } from '../src/sword/blueprint';

describe('sword assembly and nebula animation', () => {
  it('builds named hierarchy (BladeShards 25–35, GuardShards 6, Hilt 1) with clean exportGroup isolation', () => {
    const rig = createSwordRig(2026);
    expect(rig.bladeShardsGroup.name).toBe('BladeShards');
    expect(rig.guardShardsGroup.name).toBe('GuardShards');
    expect(rig.hiltMesh.name).toBe('Hilt');
    expect(rig.seamlessBladeMesh.name).toBe('SeamlessBladeShell');
    expect(rig.seamFlashLines.name).toBe('SeamFlashLines');

    expect(rig.bladeShardsGroup.children.length).toBeGreaterThanOrEqual(25);
    expect(rig.bladeShardsGroup.children.length).toBeLessThanOrEqual(35);
    expect(rig.guardShardsGroup.children).toHaveLength(6);

    // exportGroup must contain ONLY BladeShards, GuardShards, and Hilt
    const exportNames = rig.exportGroup.children.map((c) => c.name).sort();
    expect(exportNames).toEqual(['BladeShards', 'GuardShards', 'Hilt']);
    expect(rig.exportGroup.getObjectByName('SeamlessBladeShell')).toBeUndefined();
    expect(rig.exportGroup.getObjectByName('SeamFlashLines')).toBeUndefined();

    // SeamlessBladeShell and SeamFlashLines live as siblings under root outside exportGroup
    expect(rig.root.children).toContain(rig.exportGroup);
    expect(rig.root.children).toContain(rig.seamlessBladeMesh);
    expect(rig.root.children).toContain(rig.seamFlashLines);

    // Verify exact v16 hilt placement & guard transforms at rest
    const hiltSpec = getHiltSpec();
    expect(rig.hiltMesh.position.x).toBeCloseTo(0, 5);
    expect(rig.hiltMesh.position.y).toBeCloseTo(hiltSpec.waistY, 5);
    expect(rig.hiltMesh.position.z).toBeCloseTo(0, 5);

    const guardSpecs = getGuardShardSpecs();
    guardSpecs.forEach((spec, idx) => {
      const gMesh = rig.guardShardsGroup.children[idx];
      expect(gMesh.position.x).toBeCloseTo(spec.position.x, 5);
      expect(gMesh.position.y).toBeCloseTo(spec.position.y, 5);
      expect(gMesh.position.z).toBeCloseTo(0, 5);
      expect(gMesh.rotation.z).toBeCloseTo(spec.rotationRad, 5);
      expect(gMesh.scale.x).toBeCloseTo(spec.scale, 5);
      expect(gMesh.scale.y).toBeCloseTo(spec.scale, 5);
      expect(gMesh.scale.z).toBeCloseTo(spec.scale, 5);
    });

    rig.dispose();
  });

  it('switches cleanly between seamless rest pose and rotating crystal nebula while keeping hilt anchored', () => {
    const rig = createSwordRig(2026);

    const hiltRestY = rig.hiltMesh.position.y;
    const shard0Rest = rig.bladeShardsGroup.children[0].position.clone();
    const guard0Rest = rig.guardShardsGroup.children[0].position.clone();

    // At disperse = 0: seamless shell visible, individual blade shards hidden to avoid internal refraction ghosting
    rig.update(0.016, 0, 0);
    expect(rig.seamlessBladeMesh.visible).toBe(true);
    expect(rig.bladeShardsGroup.visible).toBe(false);
    expect(rig.bladeShardsGroup.children[0].position.distanceTo(shard0Rest)).toBeCloseTo(0, 4);
    expect(rig.guardShardsGroup.children[0].position.distanceTo(guard0Rest)).toBeCloseTo(0, 4);

    // At disperse = 1: shards and guards scatter into 3D nebula, seamless shell hidden, hilt stays near rest anchor
    rig.update(0.5, 1, 0);
    expect(rig.seamlessBladeMesh.visible).toBe(false);
    expect(rig.bladeShardsGroup.visible).toBe(true);
    expect(rig.bladeShardsGroup.children[0].position.distanceTo(shard0Rest)).toBeGreaterThan(0.25);
    expect(rig.guardShardsGroup.children[0].position.distanceTo(guard0Rest)).toBeGreaterThan(0.2);
    expect(Math.abs(rig.hiltMesh.position.y - hiltRestY)).toBeLessThan(0.06);

    // Nebula continues slowly orbiting over time
    const shard0AtT1 = rig.bladeShardsGroup.children[0].position.clone();
    rig.update(0.5, 1, 0);
    const shard0AtT2 = rig.bladeShardsGroup.children[0].position.clone();
    expect(shard0AtT2.distanceTo(shard0AtT1)).toBeGreaterThan(0.01);

    // Seam flash uniform tracks flashIntensity
    rig.update(0.016, 0, 0.85);
    expect(rig.materials.seamFlash.uniforms.uFlash.value).toBeCloseTo(0.85, 4);
    expect(rig.seamFlashLines.visible).toBe(true);

    rig.update(0.016, 0, 0);
    expect(rig.materials.seamFlash.uniforms.uFlash.value).toBeCloseTo(0, 4);
    expect(rig.seamFlashLines.visible).toBe(false);

    rig.dispose();
  });
});
