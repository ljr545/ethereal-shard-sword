export interface Landmark3D {
  x: number;
  y: number;
  z: number;
}

export type GestureModeLabel = '集合成剑' | '星云分解' | '聚散过渡' | '待机';

export interface GestureState {
  disperse: number;
  targetDisperse: number;
  rotX: number;
  rotY: number;
  flashIntensity: number;
  hasHand: boolean;
  modeLabel: GestureModeLabel;
}

const WRIST_INDEX = 0;
const MIDDLE_MCP_INDEX = 9;
const FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;

const OPENNESS_RATIO_MIN = 0.95;
const OPENNESS_RATIO_MAX = 2.05;

const DISPERSE_OPEN_SPEED = 6.5;
const DISPERSE_CLOSE_SPEED = 9.0;
const ROTATION_SPEED = 5.5;
const ROTATION_RELAX_SPEED = 3.2;

const MAX_ROT_Y = 0.58;
const MAX_ROT_X = 0.32;
const ROT_Y_GAIN = 1.1;
const ROT_X_GAIN = 0.6;

const FLASH_REARM_THRESHOLD = 0.28;
const FLASH_TRIGGER_THRESHOLD = 0.045;
const FLASH_DECAY_SECONDS = 0.65;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isFiniteLandmark(lm: Landmark3D | undefined): lm is Landmark3D {
  return (
    lm !== undefined &&
    Number.isFinite(lm.x) &&
    Number.isFinite(lm.y) &&
    Number.isFinite(lm.z)
  );
}

function hasValidHandLandmarks(landmarks: Landmark3D[] | null): landmarks is Landmark3D[] {
  if (!landmarks || landmarks.length < 21) return false;
  if (!isFiniteLandmark(landmarks[WRIST_INDEX]) || !isFiniteLandmark(landmarks[MIDDLE_MCP_INDEX])) {
    return false;
  }
  for (const idx of FINGERTIP_INDICES) {
    if (!isFiniteLandmark(landmarks[idx])) return false;
  }
  return true;
}

function sanitizeDt(dt: number): number {
  return Number.isFinite(dt) && dt > 0 ? dt : 0;
}

function expAlpha(speed: number, dt: number): number {
  return 1 - Math.exp(-speed * dt);
}

function deriveActiveModeLabel(disperse: number): GestureModeLabel {
  if (disperse < 0.08) return '集合成剑';
  if (disperse > 0.75) return '星云分解';
  return '聚散过渡';
}

/**
 * Computes scale-invariant hand openness in [0, 1] from 21 MediaPipe hand landmarks
 * (0 = closed fist, 1 = wide open palm).
 */
export function computeHandOpenness(landmarks: Landmark3D[]): number {
  if (!hasValidHandLandmarks(landmarks)) {
    return 0;
  }

  const wrist = landmarks[WRIST_INDEX];
  const middleMcp = landmarks[MIDDLE_MCP_INDEX];

  const palmLength = Math.hypot(
    middleMcp.x - wrist.x,
    middleMcp.y - wrist.y,
    middleMcp.z - wrist.z
  );
  if (palmLength < 1e-6) {
    return 0;
  }

  const palmCx = (wrist.x + middleMcp.x) * 0.5;
  const palmCy = (wrist.y + middleMcp.y) * 0.5;
  const palmCz = (wrist.z + middleMcp.z) * 0.5;

  let totalTipDist = 0;
  for (const idx of FINGERTIP_INDICES) {
    const tip = landmarks[idx];
    totalTipDist += Math.hypot(tip.x - palmCx, tip.y - palmCy, tip.z - palmCz);
  }

  const avgTipDist = totalTipDist / FINGERTIP_INDICES.length;
  const normalizedRatio = avgTipDist / palmLength;
  const openness =
    (normalizedRatio - OPENNESS_RATIO_MIN) / (OPENNESS_RATIO_MAX - OPENNESS_RATIO_MIN);

  return clamp(openness, 0, 1);
}

/**
 * Computes the normalized 2D palm center (average of wrist and middle MCP).
 */
export function computeHandCenter(landmarks: Landmark3D[]): { x: number; y: number } {
  if (
    !landmarks ||
    landmarks.length <= MIDDLE_MCP_INDEX ||
    !isFiniteLandmark(landmarks[WRIST_INDEX]) ||
    !isFiniteLandmark(landmarks[MIDDLE_MCP_INDEX])
  ) {
    return { x: 0.5, y: 0.5 };
  }

  const wrist = landmarks[WRIST_INDEX];
  const middleMcp = landmarks[MIDDLE_MCP_INDEX];
  return {
    x: (wrist.x + middleMcp.x) * 0.5,
    y: (wrist.y + middleMcp.y) * 0.5,
  };
}

export class GestureController {
  private disperse = 0;
  private targetDisperse = 0;
  private rotX = 0;
  private rotY = 0;
  private flashIntensity = 0;
  private flashArmed = false;
  private hasHand = false;
  private modeLabel: GestureModeLabel = '待机';

  constructor() {}

  updateFromLandmarks(landmarks: Landmark3D[] | null, dt: number): GestureState {
    const safeDt = sanitizeDt(dt);

    if (hasValidHandLandmarks(landmarks)) {
      this.hasHand = true;
      this.targetDisperse = computeHandOpenness(landmarks);

      const center = computeHandCenter(landmarks);
      const targetRotY = clamp((0.5 - center.x) * ROT_Y_GAIN, -MAX_ROT_Y, MAX_ROT_Y);
      const targetRotX = clamp((center.y - 0.5) * ROT_X_GAIN, -MAX_ROT_X, MAX_ROT_X);

      const rotAlpha = expAlpha(ROTATION_SPEED, safeDt);
      this.rotY += (targetRotY - this.rotY) * rotAlpha;
      this.rotX += (targetRotX - this.rotX) * rotAlpha;

      this.stepDisperseAndFlash(safeDt);
      this.modeLabel = deriveActiveModeLabel(this.disperse);
    } else {
      if (this.hasHand) {
        // Hold current dispersal steady where the hand vanished so the sword never jumps
        this.targetDisperse = this.disperse;
      }
      this.hasHand = false;

      const relaxAlpha = expAlpha(ROTATION_RELAX_SPEED, safeDt);
      this.rotY += (0 - this.rotY) * relaxAlpha;
      this.rotX += (0 - this.rotX) * relaxAlpha;

      this.stepDisperseAndFlash(safeDt);
      this.modeLabel = '待机';
    }

    return this.getState();
  }

  updateManual(manualTarget: number, dt: number): GestureState {
    const safeDt = sanitizeDt(dt);

    this.hasHand = false;
    if (Number.isFinite(manualTarget)) {
      this.targetDisperse = clamp(manualTarget, 0, 1);
    }

    const relaxAlpha = expAlpha(ROTATION_RELAX_SPEED, safeDt);
    this.rotY += (0 - this.rotY) * relaxAlpha;
    this.rotX += (0 - this.rotX) * relaxAlpha;

    this.stepDisperseAndFlash(safeDt);
    this.modeLabel = deriveActiveModeLabel(this.disperse);

    return this.getState();
  }

  triggerFlash(): void {
    this.flashIntensity = 1.0;
    this.flashArmed = false;
  }

  getState(): GestureState {
    return {
      disperse: this.disperse,
      targetDisperse: this.targetDisperse,
      rotX: this.rotX,
      rotY: this.rotY,
      flashIntensity: this.flashIntensity,
      hasHand: this.hasHand,
      modeLabel: this.modeLabel,
    };
  }

  private stepDisperseAndFlash(safeDt: number): void {
    const speed =
      this.targetDisperse < this.disperse ? DISPERSE_CLOSE_SPEED : DISPERSE_OPEN_SPEED;
    const disperseAlpha = expAlpha(speed, safeDt);
    this.disperse = clamp(
      this.disperse + (this.targetDisperse - this.disperse) * disperseAlpha,
      0,
      1
    );

    if (this.flashIntensity > 0) {
      this.flashIntensity = Math.max(0, this.flashIntensity - safeDt / FLASH_DECAY_SECONDS);
    }

    if (this.disperse > FLASH_REARM_THRESHOLD) {
      this.flashArmed = true;
    } else if (this.flashArmed && this.disperse < FLASH_TRIGGER_THRESHOLD) {
      this.flashIntensity = 1.0;
      this.flashArmed = false;
    }
  }
}
