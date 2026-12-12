import { GestureState } from '../interaction/gestureMath';
import { TrackerStatus } from '../interaction/handTracker';

export interface HudCallbacks {
  onToggleCamera(): void;
  onManualDisperse(value: number): void;
  onQuickAssemble(): void;
  onQuickDisperse(): void;
  onToggleBlenderParts(): void;
  onExportGLB(): void;
}

export interface HudController {
  videoEl: HTMLVideoElement;
  overlayCanvas: HTMLCanvasElement;
  setCameraState(status: TrackerStatus, message: string): void;
  syncGestureState(state: GestureState, cameraActive: boolean): void;
  showNotice(text: string, isError?: boolean): void;
  setExportBusy(busy: boolean): void;
  setBlenderPartsActive(active: boolean, loading?: boolean): void;
}

export function createHud(callbacks: HudCallbacks): HudController {
  const cameraBtn = document.getElementById('btn-camera') as HTMLButtonElement;
  const assembleBtn = document.getElementById('btn-assemble') as HTMLButtonElement;
  const disperseBtn = document.getElementById('btn-disperse') as HTMLButtonElement;
  const blenderPartsBtn = document.getElementById('btn-blender-parts') as HTMLButtonElement | null;
  const exportBtn = document.getElementById('btn-export') as HTMLButtonElement;
  const slider = document.getElementById('slider-disperse') as HTMLInputElement;
  const sliderValue = document.getElementById('disperse-value') as HTMLElement;
  const modePill = document.getElementById('mode-pill') as HTMLElement;
  const noticeEl = document.getElementById('hud-notice') as HTMLElement;
  const pipContainer = document.getElementById('pip-container') as HTMLElement;
  const pipToggleBtn = document.getElementById('btn-pip-toggle') as HTMLButtonElement;
  const videoEl = document.getElementById('webcam-video') as HTMLVideoElement;
  const overlayCanvas = document.getElementById('hand-overlay') as HTMLCanvasElement;

  let noticeTimer: number | null = null;
  let pipCollapsed = false;
  let draggingSlider = false;

  cameraBtn.addEventListener('click', () => callbacks.onToggleCamera());
  assembleBtn.addEventListener('click', () => callbacks.onQuickAssemble());
  disperseBtn.addEventListener('click', () => callbacks.onQuickDisperse());
  blenderPartsBtn?.addEventListener('click', () => callbacks.onToggleBlenderParts());
  exportBtn.addEventListener('click', () => callbacks.onExportGLB());

  slider.addEventListener('pointerdown', () => {
    draggingSlider = true;
  });
  window.addEventListener('pointerup', () => {
    draggingSlider = false;
  });
  slider.addEventListener('input', () => {
    const val = Number(slider.value) / 100;
    sliderValue.textContent = `${Math.round(val * 100)}%`;
    callbacks.onManualDisperse(val);
  });

  pipToggleBtn.addEventListener('click', () => {
    pipCollapsed = !pipCollapsed;
    pipContainer.classList.toggle('collapsed', pipCollapsed);
    pipToggleBtn.textContent = pipCollapsed ? '展开画面' : '隐藏画面';
  });

  function showNotice(text: string, isError = false): void {
    if (noticeTimer !== null) {
      window.clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    noticeEl.textContent = text;
    noticeEl.classList.toggle('error', isError);
    noticeEl.classList.add('visible');
    noticeTimer = window.setTimeout(() => {
      noticeEl.classList.remove('visible');
    }, isError ? 5200 : 3200);
  }

  function setCameraState(status: TrackerStatus, message: string): void {
    cameraBtn.disabled = status === 'loading';
    if (status === 'running') {
      cameraBtn.textContent = '关闭摄像头';
      cameraBtn.classList.add('active');
      pipContainer.classList.add('active');
    } else if (status === 'loading') {
      cameraBtn.textContent = '加载手势模型…';
      cameraBtn.classList.remove('active');
      pipContainer.classList.remove('active');
    } else {
      cameraBtn.textContent = '开启摄像头手势';
      cameraBtn.classList.remove('active');
      pipContainer.classList.remove('active');
    }

    if (message && (status === 'error' || status === 'running')) {
      showNotice(message, status === 'error');
    }
  }

  function syncGestureState(state: GestureState, cameraActive: boolean): void {
    const pct = Math.round(state.disperse * 100);
    if (!draggingSlider) {
      slider.value = String(pct);
    }
    sliderValue.textContent = `${pct}%`;

    const prefix = cameraActive ? (state.hasHand ? '手势追踪 · ' : '等待入镜 · ') : '手动模式 · ';
    modePill.textContent = `${prefix}${state.modeLabel}`;
    modePill.classList.toggle('tracking', cameraActive && state.hasHand);
  }

  function setExportBusy(busy: boolean): void {
    exportBtn.disabled = busy;
    exportBtn.textContent = busy ? '导出中…' : '导出 .glb 模型';
  }

  function setBlenderPartsActive(active: boolean, loading = false): void {
    if (!blenderPartsBtn) return;
    blenderPartsBtn.disabled = loading;
    blenderPartsBtn.classList.toggle('active', active);
    blenderPartsBtn.classList.toggle('primary', active);
    if (loading) {
      blenderPartsBtn.textContent = '加载 GLB…';
    } else {
      blenderPartsBtn.textContent = active ? '返回星云模式' : 'Blender 100片拆解';
    }
  }

  return {
    videoEl,
    overlayCanvas,
    setCameraState,
    syncGestureState,
    showNotice,
    setExportBusy,
    setBlenderPartsActive,
  };
}
