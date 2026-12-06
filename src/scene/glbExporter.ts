import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { SwordRig } from '../sword/swordAssembly';

/**
 * Builds a clean, standalone export group containing strictly the current live pose of
 * `BladeShards`, `GuardShards`, and `Hilt`, forcing all exported nodes visible while
 * never mutating the live rig and strictly stripping runtime VFX (`SeamlessBladeShell`,
 * `SeamFlashLines`, lights, and background particles).
 */
function stripRuntimeVfx(root: THREE.Object3D): void {
  const toRemove: THREE.Object3D[] = [];
  root.traverse((obj) => {
    if (obj.userData?.isRuntimeVfx) {
      toRemove.push(obj);
    }
  });
  for (const obj of toRemove) {
    obj.parent?.remove(obj);
  }
}

export function buildCleanExportScene(rig: SwordRig): THREE.Group {
  const exportRoot = new THREE.Group();
  exportRoot.name = 'EtherealShardSword';

  const bladeClone = rig.bladeShardsGroup.clone(true);
  bladeClone.name = 'BladeShards';
  stripRuntimeVfx(bladeClone);
  bladeClone.visible = true;
  bladeClone.traverse((obj) => {
    obj.visible = true;
  });

  const guardClone = rig.guardShardsGroup.clone(true);
  guardClone.name = 'GuardShards';
  stripRuntimeVfx(guardClone);
  guardClone.visible = true;
  guardClone.traverse((obj) => {
    obj.visible = true;
  });

  const hiltClone = rig.hiltMesh.clone(true);
  hiltClone.name = 'Hilt';
  stripRuntimeVfx(hiltClone);
  hiltClone.visible = true;

  exportRoot.add(bladeClone, guardClone, hiltClone);
  exportRoot.updateMatrixWorld(true);
  return exportRoot;
}

/**
 * Serializes the live sword pose into a binary `.glb` ArrayBuffer using Three.js GLTFExporter
 * and triggers a browser download when running in a DOM environment.
 */
export async function exportSwordGLB(
  rig: SwordRig,
  filename = 'ethereal-shard-sword.glb'
): Promise<ArrayBuffer> {
  const exporter = new GLTFExporter();
  const cleanScene = buildCleanExportScene(rig);

  const result = await exporter.parseAsync(cleanScene, { binary: true });
  if (!(result instanceof ArrayBuffer)) {
    throw new Error('Expected binary GLB ArrayBuffer from GLTFExporter');
  }

  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return result;
}
