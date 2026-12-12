import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createQuartzMicroTextures } from './swordMaterials';

export interface PartMetaEntry {
  group: string;
  role: string;
  material: string;
  explode_vector: [number, number, number];
  web_tri_budget: number;
}

export interface SwordPartsMeta {
  schema_version: string;
  project: string;
  glb_path: string;
  part_count: number;
  blade_shard_count: number;
  triangles_before: number;
  triangles_after: number;
  glb_size_kb: number;
  parts: Record<string, PartMetaEntry>;
}

interface ExplodablePart {
  obj: THREE.Object3D;
  restPos: THREE.Vector3;
  explodeVec: THREE.Vector3;
  meta: PartMetaEntry;
}

export interface BlenderPartsRig {
  root: THREE.Group;
  meta: SwordPartsMeta;
  setExplode(amount: number): void;
  pickPartAtNdc(ndc: THREE.Vector2, camera: THREE.Camera): { id: string; meta: PartMetaEntry } | null;
  dispose(): void;
}

function createEnhancedCrystalMaterials(): {
  materials: Record<string, THREE.Material>;
  backTIR: THREE.MeshPhysicalMaterial;
  dispose(): void;
} {
  const micro = createQuartzMicroTextures();

  const outer = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xffffff),
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
    roughness: 1.0,
    roughnessMap: micro.roughnessMap,
    normalMap: micro.normalMap,
    normalScale: new THREE.Vector2(0.045, 0.045),
    metalness: 0.0,
    transmission: 1.0,
    ior: 1.544,
    thickness: 0.44,
    clearcoat: 1.0,
    clearcoatRoughness: 0.012,
    specularIntensity: 1.2,
    attenuationColor: new THREE.Color(0x88cef8),
    attenuationDistance: 0.56,
    envMapIntensity: 2.2,
    flatShading: true,
    side: THREE.FrontSide,
  });
  if ('dispersion' in outer) {
    (outer as THREE.MeshPhysicalMaterial & { dispersion: number }).dispersion = 2.1;
  }

  const backTIR = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x091624),
    roughness: 0.03,
    normalMap: micro.normalMap,
    normalScale: new THREE.Vector2(0.06, 0.06),
    metalness: 0.14,
    ior: 1.544,
    envMapIntensity: 3.1,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    flatShading: true,
    side: THREE.BackSide,
  });

  const core = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xd8f3ff),
    emissive: new THREE.Color(0x1b6ea8),
    emissiveIntensity: 0.14,
    roughness: 0.08,
    transmission: 0.72,
    ior: 1.62,
    thickness: 0.25,
    attenuationColor: new THREE.Color(0x63c0f5),
    attenuationDistance: 0.35,
    envMapIntensity: 2.4,
    flatShading: true,
  });

  const filament = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xeef9ff),
  });

  const materials: Record<string, THREE.Material> = {
    mat_quartz_outer: outer,
    mat_hilt_crystal: outer.clone(),
    mat_guard_crystal: outer.clone(),
    mat_inner_core: core,
    mat_axis_filament: filament,
  };

  return {
    materials,
    backTIR,
    dispose(): void {
      Object.values(materials).forEach((m) => m.dispose());
      backTIR.dispose();
      micro.dispose();
    },
  };
}

const BASE_URL = import.meta.env?.BASE_URL ?? '/';

function resolveAssetUrl(assetPath: string): string {
  const clean = assetPath.replace(/^\/+/, '');
  return `${BASE_URL}${clean}`;
}

/**
 * Loads the headless-Blender-built 100-shard GLB (`models/sword_parts.glb`) together
 * with its `parts.json` runtime metadata (`models/sword_parts_meta.json`) and exposes
 * interactive engineering exploded-view & part-picking controls.
 */
export async function loadBlenderSwordParts(
  metaUrl = resolveAssetUrl('models/sword_parts_meta.json')
): Promise<BlenderPartsRig> {
  const metaResp = await fetch(metaUrl);
  if (!metaResp.ok) {
    throw new Error(`无法加载零件元数据: ${metaUrl} (${metaResp.status})`);
  }
  const meta = (await metaResp.json()) as SwordPartsMeta;

  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(resolveAssetUrl(meta.glb_path));

  const root = new THREE.Group();
  root.name = 'BlenderSwordPartsRoot';
  root.add(gltf.scene);

  const matBundle = createEnhancedCrystalMaterials();
  const matLibrary = matBundle.materials;
  const explodables: ExplodablePart[] = [];
  const pickableMeshes: THREE.Mesh[] = [];
  const meshToPartId = new Map<THREE.Object3D, string>();

  const bladeAssembledNode = gltf.scene.getObjectByName('Blade_Assembled') ?? null;
  const shardsGroupNode = gltf.scene.getObjectByName('Shards_Group') ?? null;

  gltf.scene.traverse((obj) => {
    const partMeta = meta.parts[obj.name];
    if (!partMeta) return;

    const restPos = obj.position.clone();
    const ev = partMeta.explode_vector;
    explodables.push({
      obj,
      restPos,
      explodeVec: new THREE.Vector3(ev[0], ev[1], ev[2]),
      meta: partMeta,
    });

    if (obj instanceof THREE.Mesh) {
      const enhancedMat = matLibrary[partMeta.material];
      if (enhancedMat) {
        obj.material = enhancedMat;
      }
      // Attach BackSide TIR internal reflection layer to outer quartz meshes
      if (
        partMeta.material === 'mat_quartz_outer' ||
        partMeta.material === 'mat_hilt_crystal' ||
        partMeta.material === 'mat_guard_crystal'
      ) {
        const backMesh = new THREE.Mesh(obj.geometry, matBundle.backTIR);
        backMesh.name = `${obj.name}_TIR`;
        backMesh.renderOrder = 1;
        obj.renderOrder = 2;
        obj.add(backMesh);
      }
      pickableMeshes.push(obj);
      meshToPartId.set(obj, obj.name);
    }
  });

  const raycaster = new THREE.Raycaster();
  let lastAmount = -1;

  function setExplode(amount: number): void {
    const a = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : 0;
    if (Math.abs(a - lastAmount) < 1e-5) return;
    lastAmount = a;

    const e = a * a * (3 - 2 * a);
    const showShards = a > 0.015;
    if (shardsGroupNode) shardsGroupNode.visible = showShards;
    if (bladeAssembledNode) {
      const outer = bladeAssembledNode.getObjectByName('Blade_Outer');
      if (outer) outer.visible = !showShards || a > 0.45;
      bladeAssembledNode.visible = true;
    }

    for (const item of explodables) {
      item.obj.position.set(
        item.restPos.x + item.explodeVec.x * e * 1.35,
        item.restPos.y + item.explodeVec.y * e * 1.35,
        item.restPos.z + item.explodeVec.z * e * 1.35
      );
    }
  }

  function pickPartAtNdc(
    ndc: THREE.Vector2,
    camera: THREE.Camera
  ): { id: string; meta: PartMetaEntry } | null {
    raycaster.setFromCamera(ndc, camera);
    const visibleTargets = pickableMeshes.filter((m) => {
      let curr: THREE.Object3D | null = m;
      while (curr) {
        if (!curr.visible) return false;
        curr = curr.parent;
      }
      return true;
    });
    const hits = raycaster.intersectObjects(visibleTargets, false);
    if (hits.length === 0) return null;
    const hitId = meshToPartId.get(hits[0].object);
    if (!hitId) return null;
    return { id: hitId, meta: meta.parts[hitId] };
  }

  function dispose(): void {
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    });
    matBundle.dispose();
  }

  setExplode(0);

  return {
    root,
    meta,
    setExplode,
    pickPartAtNdc,
    dispose,
  };
}
