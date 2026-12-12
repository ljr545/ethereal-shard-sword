import './style.css';
import * as THREE from 'three';
import { createStage } from './scene/stage';
import { createSwordRig } from './sword/swordAssembly';
import { GestureController } from './interaction/gestureMath';
import { HandTracker, drawHandOverlay } from './interaction/handTracker';
import { createHud } from './ui/hud';
import { exportSwordGLB } from './scene/glbExporter';
import { BlenderPartsRig, loadBlenderSwordParts } from './sword/glbPartsLoader';

const container = document.getElementById('app') as HTMLElement;
const stage = createStage(container);
const rig = createSwordRig(2026);
stage.scene.add(rig.root);
stage.registerForegroundObject(rig.root);
// Feed live background capture for genuine see-through refraction (while BVH uses the pure jewelry studio HDR dome!)
rig.crystalContext.setSceneBgTexture(stage.backgroundTexture);

const gesture = new GestureController();
let manualTarget = 0;
let cameraActive = false;
let exporting = false;
let blenderMode = false;
let blenderRig: BlenderPartsRig | null = null;
let blenderLoading = false;

const hud = createHud({
  onToggleCamera: () => {
    if (cameraActive || tracker.getStatus().status === 'running') {
      tracker.stop();
      cameraActive = false;
      drawHandOverlay(hud.overlayCanvas, null);
      hud.setCameraState('idle', '');
      manualTarget = gesture.getState().disperse;
      return;
    }
    void tracker.start(hud.videoEl).then((ok) => {
      cameraActive = ok;
      if (!ok) manualTarget = gesture.getState().disperse;
    });
  },
  onManualDisperse: (v) => {
    manualTarget = v;
  },
  onQuickAssemble: () => {
    manualTarget = 0;
  },
  onQuickDisperse: () => {
    manualTarget = 1;
  },
  onToggleBlenderParts: () => {
    if (blenderLoading) return;
    if (blenderMode) {
      blenderMode = false;
      if (blenderRig) blenderRig.root.visible = false;
      rig.root.visible = true;
      hud.setBlenderPartsActive(false);
      hud.showNotice('已切换回 100 片实时星云模式');
      return;
    }
    if (blenderRig) {
      blenderMode = true;
      rig.root.visible = false;
      blenderRig.root.visible = true;
      hud.setBlenderPartsActive(true);
      hud.showNotice(
        `Blender 工程拆解模式 (${blenderRig.meta.blade_shard_count} 片碎刃 · 拖动滑块拆解，点击零件查看 ID)`
      );
      return;
    }
    blenderLoading = true;
    hud.setBlenderPartsActive(false, true);
    loadBlenderSwordParts(rig.crystalContext)
      .then((loaded) => {
        blenderRig = loaded;
        stage.scene.add(loaded.root);
        stage.registerForegroundObject(loaded.root);
        blenderMode = true;
        rig.root.visible = false;
        loaded.root.visible = true;
        hud.setBlenderPartsActive(true);
        hud.showNotice(
          `已加载 Blender GLB (${loaded.meta.part_count} 零件 / ${loaded.meta.blade_shard_count} 片碎刃 / ${loaded.meta.glb_size_kb} KB)`
        );
      })
      .catch((err: unknown) => {
        console.error(err);
        hud.setBlenderPartsActive(false);
        hud.showNotice('加载 Blender GLB 失败，请先运行 pipeline/assemble.py', true);
      })
      .finally(() => {
        blenderLoading = false;
      });
  },
  onExportGLB: () => {
    if (exporting) return;
    exporting = true;
    hud.setExportBusy(true);
    exportSwordGLB(rig)
      .then(() => hud.showNotice('已导出 碎星.glb'))
      .catch((err: unknown) => {
        console.error(err);
        hud.showNotice('导出失败，请查看控制台', true);
      })
      .finally(() => {
        exporting = false;
        hud.setExportBusy(false);
      });
  },
});

const tracker = new HandTracker({
  onStatus: (status, message) => hud.setCameraState(status, message),
});

// Keyboard shortcuts: Space toggles assemble/disperse
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
    e.preventDefault();
    manualTarget = manualTarget > 0.5 ? 0 : 1;
  }
});

const clock = new THREE.Clock();
const tiltEuler = new THREE.Euler();

function frame(): void {
  const dt = Math.min(clock.getDelta(), 0.1);

  let state;
  if (cameraActive && tracker.getStatus().status === 'running') {
    const landmarks = tracker.detect(performance.now());
    drawHandOverlay(hud.overlayCanvas, landmarks);
    state = gesture.updateFromLandmarks(landmarks, dt);
  } else {
    if (cameraActive) cameraActive = false;
    state = gesture.updateManual(manualTarget, dt);
  }

  // Gentle hand-driven tilt on top of OrbitControls camera
  tiltEuler.set(state.rotX, state.rotY, 0);
  rig.root.rotation.copy(tiltEuler);
  if (blenderRig) {
    blenderRig.root.rotation.copy(tiltEuler);
    if (blenderMode) {
      blenderRig.setExplode(state.disperse);
    }
  }

  // Keep GPU BVH crystal raytracer uniforms synced to live camera & viewport
  const dpr = stage.renderer.getPixelRatio();
  rig.crystalContext.updateCamera(
    stage.camera,
    stage.renderer.domElement.clientWidth * dpr,
    stage.renderer.domElement.clientHeight * dpr
  );

  rig.update(dt, state.disperse, state.flashIntensity);
  hud.syncGestureState(state, cameraActive);
  stage.update(dt, state.disperse, state.flashIntensity);
  requestAnimationFrame(frame);
}

// Click any part in Blender Exploded View mode to inspect its parts.json ID & budget
const pointerNdc = new THREE.Vector2();
stage.renderer.domElement.addEventListener('click', (e) => {
  if (!blenderMode || !blenderRig) return;
  const rect = stage.renderer.domElement.getBoundingClientRect();
  pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  const picked = blenderRig.pickPartAtNdc(pointerNdc, stage.camera);
  if (picked) {
    hud.showNotice(
      `零件: ${picked.id} · ${picked.meta.group} · 材质 ${picked.meta.material}`
    );
  }
});

window.addEventListener('resize', () => stage.resize());
window.addEventListener('beforeunload', () => {
  tracker.stop();
  rig.dispose();
  blenderRig?.dispose();
  stage.dispose();
});

requestAnimationFrame(frame);
