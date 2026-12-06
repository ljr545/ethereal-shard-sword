import './style.css';
import * as THREE from 'three';
import { createStage } from './scene/stage';
import { createSwordRig } from './sword/swordAssembly';
import { GestureController } from './interaction/gestureMath';
import { HandTracker, drawHandOverlay } from './interaction/handTracker';
import { createHud } from './ui/hud';
import { exportSwordGLB } from './scene/glbExporter';

const container = document.getElementById('app') as HTMLElement;
const stage = createStage(container);
const rig = createSwordRig(2026);
stage.scene.add(rig.root);

const gesture = new GestureController();
let manualTarget = 0;
let cameraActive = false;
let exporting = false;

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
  onExportGLB: () => {
    if (exporting) return;
    exporting = true;
    hud.setExportBusy(true);
    exportSwordGLB(rig)
      .then(() => hud.showNotice('已导出 ethereal-shard-sword.glb'))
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

  rig.update(dt, state.disperse, state.flashIntensity);
  hud.syncGestureState(state, cameraActive);
  stage.update(dt, state.disperse, state.flashIntensity);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => stage.resize());
window.addEventListener('beforeunload', () => {
  tracker.stop();
  rig.dispose();
  stage.dispose();
});

requestAnimationFrame(frame);
