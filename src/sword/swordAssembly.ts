import * as THREE from 'three';
import { getGuardShardSpecs, getHiltSpec } from './blueprint';
import { partitionBladeShards } from './shardPartition';
import {
  buildBladeShardGeometry,
  buildOctahedronGeometry,
  buildSeamlessBladeGeometry,
  buildSeamFlashGeometry,
} from './crystalGeometry';
import { createSwordMaterials, SwordMaterialSet } from './swordMaterials';
import { BvhCrystalContext, createBvhCrystalContext } from './bvhCrystalMaterial';

export interface SwordRig {
  root: THREE.Group;
  exportGroup: THREE.Group;
  bladeShardsGroup: THREE.Group;
  guardShardsGroup: THREE.Group;
  hiltMesh: THREE.Mesh;
  seamlessBladeMesh: THREE.Mesh;
  seamFlashLines: THREE.LineSegments;
  materials: SwordMaterialSet;
  crystalContext: BvhCrystalContext;
  update(dt: number, disperseAmount: number, flashIntensity: number): void;
  dispose(): void;
}

interface NebulaParticleEntry {
  mesh: THREE.Mesh;
  restPos: THREE.Vector3;
  restRot: THREE.Euler;
  orbitRadiusX: number;
  orbitRadiusZ: number;
  orbitCenterY: number;
  baseAngle: number;
  orbitSpeed: number;
  bobAmp: number;
  bobSpeed: number;
  bobPhase: number;
  radialBreathAmp: number;
  tumbleTargetX: number;
  tumbleTargetY: number;
  tumbleTargetZ: number;
  tumbleSpeedX: number;
  tumbleSpeedY: number;
  tumbleSpeedZ: number;
}

const DEFAULT_SEED = 2026;

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function easeDisperse(d: number): number {
  const smooth = d * d * (3 - 2 * d);
  return 0.35 * d + 0.65 * smooth;
}

/**
 * Assembles the complete named Ethereal Shard Sword rig:
 * - `exportGroup` contains strictly `BladeShards`, `GuardShards`, and `Hilt` (clean .glb export).
 * - `SeamlessBladeShell` and `SeamFlashLines` live as runtime VFX siblings under `root`.
 * - Drives smooth transitions between seamless assembled crystal blade and slowly rotating
 *   3D pale-blue crystal nebula while keeping the solid octahedron hilt calmly anchored.
 */
export function createSwordRig(
  seed = DEFAULT_SEED,
  externalCrystalContext?: BvhCrystalContext
): SwordRig {
  const rand = mulberry32((seed ^ 0x51f15e5) >>> 0);
  const range = (min: number, max: number) => min + (max - min) * rand();

  const materials = createSwordMaterials();
  const ownsCrystalContext = !externalCrystalContext;
  const crystalContext = externalCrystalContext ?? createBvhCrystalContext();
  const { shards, seams } = partitionBladeShards(seed);
  const hiltSpec = getHiltSpec();
  const guardSpecs = getGuardShardSpecs();

  const root = new THREE.Group();
  root.name = 'EtherealShardSwordRoot';

  const exportGroup = new THREE.Group();
  exportGroup.name = 'EtherealShardSword';
  root.add(exportGroup);

  const bladeShardsGroup = new THREE.Group();
  bladeShardsGroup.name = 'BladeShards';
  exportGroup.add(bladeShardsGroup);

  const guardShardsGroup = new THREE.Group();
  guardShardsGroup.name = 'GuardShards';
  exportGroup.add(guardShardsGroup);

  const geometriesToDispose: THREE.BufferGeometry[] = [];
  const nebulaEntries: NebulaParticleEntry[] = [];

  function attachCrystalEdges(mesh: THREE.Mesh, geom: THREE.BufferGeometry, thresholdDeg = 16): void {
    // Ultra-subtle specular edge glint (stripped cleanly on GLB export; no metallic BackSide layer)
    const edgesGeom = new THREE.EdgesGeometry(geom, thresholdDeg);
    geometriesToDispose.push(edgesGeom);
    const edgeLines = new THREE.LineSegments(edgesGeom, materials.crystalEdge);
    edgeLines.name = 'CrystalEdgeHighlight';
    edgeLines.userData.isRuntimeVfx = true;
    edgeLines.renderOrder = 4;
    mesh.add(edgeLines);
  }

  // 1. Build 100 unique symmetrical 3D blade crystal shards with GPU BVH 4-bounce refraction
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  shards.forEach((shard, idx) => {
    const geom = buildBladeShardGeometry(shard.polygon);
    geometriesToDispose.push(geom);

    const shardMat = crystalContext.createMaterialForGeometry(geom, {
      ior: 1.544,
      bounces: 4,
      aberrationStrength: 0.0038,
      absorption: new THREE.Vector3(1.05, 0.30, 0.05),
      envIntensity: 1.08,
      refractionStrength: 0.06,
    });
    const mesh = new THREE.Mesh(geom, shardMat);
    mesh.name = shard.id;
    mesh.position.set(shard.centroid.x, shard.centroid.y, 0);
    mesh.rotation.set(0, 0, 0);
    attachCrystalEdges(mesh, geom, 18);
    bladeShardsGroup.add(mesh);

    // Fluffy spherical/cylindrical 3D nebula orbit around the sword volume
    const orbitRadiusX = range(0.5, 1.55);
    const orbitRadiusZ = orbitRadiusX * range(0.58, 0.86);
    const orbitCenterY = shard.centroid.y * range(0.72, 0.98) + range(-0.32, 0.32);

    // Bias initial azimuthal angle softly toward shard side so outward bloom feels organic
    let baseAngle = (idx * goldenAngle + range(-0.35, 0.35)) % (Math.PI * 2);
    if (shard.role === 'left') {
      baseAngle = Math.PI * 0.5 + range(0.15, Math.PI - 0.15);
    } else if (shard.role === 'right') {
      baseAngle = -Math.PI * 0.5 + range(0.15, Math.PI - 0.15);
    }

    nebulaEntries.push({
      mesh,
      restPos: new THREE.Vector3(shard.centroid.x, shard.centroid.y, 0),
      restRot: new THREE.Euler(0, 0, 0),
      orbitRadiusX,
      orbitRadiusZ,
      orbitCenterY,
      baseAngle,
      orbitSpeed: range(0.14, 0.28),
      bobAmp: range(0.05, 0.14),
      bobSpeed: range(0.75, 1.35),
      bobPhase: range(0, Math.PI * 2),
      radialBreathAmp: range(0.03, 0.09),
      tumbleTargetX: range(-Math.PI * 0.85, Math.PI * 0.85),
      tumbleTargetY: range(-Math.PI, Math.PI),
      tumbleTargetZ: range(-Math.PI * 0.75, Math.PI * 0.75),
      tumbleSpeedX: range(-0.45, 0.45),
      tumbleSpeedY: range(-0.55, 0.55),
      tumbleSpeedZ: range(-0.4, 0.4),
    });
  });

  // 2. Build 6 disconnected tangent-splayed octahedron guard shards sharing one BVH crystal shader
  const sharedGuardGeom = buildOctahedronGeometry(
    guardSpecs[0].innerLength,
    guardSpecs[0].outerLength,
    guardSpecs[0].waistRadius,
    'x'
  );
  geometriesToDispose.push(sharedGuardGeom);
  const sharedGuardMat = crystalContext.createMaterialForGeometry(sharedGuardGeom, {
    ior: 1.555,
    bounces: 4,
    aberrationStrength: 0.0042,
    absorption: new THREE.Vector3(0.95, 0.28, 0.05),
    envIntensity: 1.1,
    refractionStrength: 0.065,
  });

  guardSpecs.forEach((spec) => {
    const mesh = new THREE.Mesh(sharedGuardGeom, sharedGuardMat);
    mesh.name = `GuardShard_${spec.index}`;
    mesh.position.set(spec.position.x, spec.position.y, 0);
    mesh.rotation.set(0, 0, spec.rotationRad);
    mesh.scale.setScalar(spec.scale);
    attachCrystalEdges(mesh, sharedGuardGeom, 14);
    guardShardsGroup.add(mesh);

    // Guard shards sweep gracefully into the lower-mid fluffy nebula ring around the sword
    const orbitRadiusX = range(0.88, 1.42);
    const orbitRadiusZ = range(0.58, 0.92);
    const yShift = (spec.index % 2 === 0 ? 1 : -1) * range(0.16, 0.34);
    const orbitCenterY = spec.position.y + yShift;
    const baseAngle = -0.75 + spec.index * 0.52 + range(-0.18, 0.18);

    nebulaEntries.push({
      mesh,
      restPos: new THREE.Vector3(spec.position.x, spec.position.y, 0),
      restRot: new THREE.Euler(0, 0, spec.rotationRad),
      orbitRadiusX,
      orbitRadiusZ,
      orbitCenterY,
      baseAngle,
      orbitSpeed: range(0.13, 0.24),
      bobAmp: range(0.04, 0.11),
      bobSpeed: range(0.7, 1.25),
      bobPhase: range(0, Math.PI * 2),
      radialBreathAmp: range(0.03, 0.08),
      tumbleTargetX: range(-Math.PI * 0.65, Math.PI * 0.65),
      tumbleTargetY: range(-Math.PI * 0.85, Math.PI * 0.85),
      tumbleTargetZ: range(-Math.PI * 0.55, Math.PI * 0.55),
      tumbleSpeedX: range(-0.38, 0.38),
      tumbleSpeedY: range(-0.48, 0.48),
      tumbleSpeedZ: range(-0.35, 0.35),
    });
  });

  // 3. Build single whole elongated 3D octahedron hilt (calm visual anchor)
  const hiltUpperLen = hiltSpec.topY - hiltSpec.waistY;
  const hiltLowerLen = hiltSpec.waistY - hiltSpec.bottomY;
  const hiltGeom = buildOctahedronGeometry(
    hiltUpperLen,
    hiltLowerLen,
    hiltSpec.waistHalfWidth,
    'y'
  );
  geometriesToDispose.push(hiltGeom);

  const hiltMat = crystalContext.createMaterialForGeometry(hiltGeom, {
    ior: 1.555,
    bounces: 5,
    aberrationStrength: 0.0045,
    absorption: new THREE.Vector3(0.90, 0.26, 0.05),
    envIntensity: 1.12,
    refractionStrength: 0.07,
  });
  const hiltMesh = new THREE.Mesh(hiltGeom, hiltMat);
  hiltMesh.name = 'Hilt';
  hiltMesh.position.set(0, hiltSpec.waistY, 0);
  attachCrystalEdges(hiltMesh, hiltGeom, 14);
  exportGroup.add(hiltMesh);
  const hiltRestY = hiltSpec.waistY;

  // 4. Runtime-only VFX siblings under root (strictly outside exportGroup)
  const seamlessBladeGeom = buildSeamlessBladeGeometry();
  geometriesToDispose.push(seamlessBladeGeom);

  const seamlessBladeMat = crystalContext.createMaterialForGeometry(seamlessBladeGeom, {
    ior: 1.544,
    bounces: 4,
    aberrationStrength: 0.0038,
    absorption: new THREE.Vector3(1.0, 0.28, 0.05),
    envIntensity: 1.06,
    refractionStrength: 0.06,
  });
  const seamlessBladeMesh = new THREE.Mesh(seamlessBladeGeom, seamlessBladeMat);
  seamlessBladeMesh.name = 'SeamlessBladeShell';
  seamlessBladeMesh.visible = true;
  attachCrystalEdges(seamlessBladeMesh, seamlessBladeGeom, 18);
  root.add(seamlessBladeMesh);

  const seamFlashGeom = buildSeamFlashGeometry(seams);
  geometriesToDispose.push(seamFlashGeom);

  const seamFlashLines = new THREE.LineSegments(seamFlashGeom, materials.seamFlash);
  seamFlashLines.name = 'SeamFlashLines';
  seamFlashLines.visible = false;
  seamFlashLines.renderOrder = 10;
  root.add(seamFlashLines);

  // Start in seamless assembled pose
  bladeShardsGroup.visible = false;

  let elapsed = 0;

  function update(dt: number, disperseAmount: number, flashIntensity: number): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.5) : 0;
    elapsed += safeDt;

    const d = clamp01(disperseAmount);
    const e = easeDisperse(d);
    const flash = clamp01(flashIntensity);

    // Swap cleanly between unified seamless blade shell and individual crystal shards (mutually exclusive, zero Z-fighting)
    const isAssembled = d <= 0.012;
    seamlessBladeMesh.visible = isAssembled;
    bladeShardsGroup.visible = !isAssembled;

    // Update blade shards & 6 guard shards along their smooth nebula trajectories
    for (const entry of nebulaEntries) {
      if (e <= 1e-6) {
        entry.mesh.position.copy(entry.restPos);
        entry.mesh.rotation.copy(entry.restRot);
        continue;
      }

      const angle = entry.baseAngle + elapsed * entry.orbitSpeed;
      const radialPulse =
        1 + Math.sin(elapsed * entry.bobSpeed * 0.8 + entry.bobPhase) * entry.radialBreathAmp;

      const targetX = Math.cos(angle) * entry.orbitRadiusX * radialPulse;
      const targetZ = Math.sin(angle) * entry.orbitRadiusZ * radialPulse;
      const targetY =
        entry.orbitCenterY + Math.sin(elapsed * entry.bobSpeed + entry.bobPhase) * entry.bobAmp;

      entry.mesh.position.set(
        entry.restPos.x + (targetX - entry.restPos.x) * e,
        entry.restPos.y + (targetY - entry.restPos.y) * e,
        entry.restPos.z + (targetZ - entry.restPos.z) * e
      );

      const spinWeight = e;
      entry.mesh.rotation.set(
        entry.restRot.x + (entry.tumbleTargetX + elapsed * entry.tumbleSpeedX) * spinWeight,
        entry.restRot.y + (entry.tumbleTargetY + elapsed * entry.tumbleSpeedY) * spinWeight,
        entry.restRot.z + (entry.tumbleTargetZ + elapsed * entry.tumbleSpeedZ) * spinWeight
      );
    }

    // Solid octahedron hilt stays calmly anchored with subtle ethereal vertical breath (±0.022)
    hiltMesh.position.set(0, hiltRestY + Math.sin(elapsed * 1.35) * 0.022, 0);

    // Seam flash pulse uniform & visibility
    materials.seamFlash.uniforms.uFlash.value = flash;
    materials.seamFlash.uniforms.uTime.value = elapsed;
    seamFlashLines.visible = flash > 0.002 && d < 0.18;
  }

  function dispose(): void {
    for (const geom of geometriesToDispose) {
      geom.dispose();
    }
    materials.dispose();
    if (ownsCrystalContext) {
      crystalContext.dispose();
    }
  }

  return {
    root,
    exportGroup,
    bladeShardsGroup,
    guardShardsGroup,
    hiltMesh,
    seamlessBladeMesh,
    seamFlashLines,
    materials,
    crystalContext,
    update,
    dispose,
  };
}
