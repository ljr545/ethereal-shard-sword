import { describe, it, expect } from 'vitest';
import {
  computeHandOpenness,
  computeHandCenter,
  GestureController,
  Landmark3D,
} from '../src/interaction/gestureMath';

function makeHand(tipSpread: number, cx = 0.5, cy = 0.5): Landmark3D[] {
  const pts: Landmark3D[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  // Wrist (0), middle MCP (9) sets scale = 0.12
  pts[0] = { x: cx, y: cy + 0.12, z: 0 };
  pts[9] = { x: cx, y: cy, z: 0 };
  // Fingertips: 4, 8, 12, 16, 20
  const tipIndices = [4, 8, 12, 16, 20];
  tipIndices.forEach((idx, i) => {
    const angle = -0.6 + i * 0.3;
    pts[idx] = {
      x: cx + Math.sin(angle) * tipSpread,
      y: cy - Math.cos(angle) * tipSpread,
      z: 0,
    };
  });
  return pts;
}

describe('gesture math & controller', () => {
  it('maps closed fist near 0 and wide open palm near 1', () => {
    expect(computeHandOpenness(makeHand(0.05))).toBeLessThan(0.15);
    expect(computeHandOpenness(makeHand(0.24))).toBeGreaterThan(0.85);
    // Degenerate or empty inputs remain finite and safe
    expect(computeHandOpenness([])).toBe(0);
    const collapsed = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    expect(computeHandOpenness(collapsed)).toBe(0);
  });

  it('computes palm center from wrist and middle MCP with safe fallback', () => {
    const hand = makeHand(0.15, 0.7, 0.3);
    const center = computeHandCenter(hand);
    expect(center.x).toBeCloseTo(0.7, 5);
    expect(center.y).toBeCloseTo(0.36, 5);

    const fallback = computeHandCenter([]);
    expect(fallback).toEqual({ x: 0.5, y: 0.5 });
  });

  it('triggers seam flash ONCE on assemble snap and does not chatter under threshold jitter', () => {
    const ctrl = new GestureController();
    // Open hand fully first to arm flash
    for (let i = 0; i < 60; i++) ctrl.updateFromLandmarks(makeHand(0.25), 0.016);
    expect(ctrl.getState().disperse).toBeGreaterThan(0.8);
    expect(ctrl.getState().modeLabel).toBe('星云分解');

    // Close fist until assembled -> flash fires
    let peakFlash = 0;
    for (let i = 0; i < 90; i++) {
      const s = ctrl.updateFromLandmarks(makeHand(0.04), 0.016);
      peakFlash = Math.max(peakFlash, s.flashIntensity);
    }
    expect(peakFlash).toBeGreaterThan(0.7);
    expect(ctrl.getState().modeLabel).toBe('集合成剑');

    // Let flash decay, then jitter around low openness (0.04 <-> 0.08) -> must NOT re-trigger
    for (let i = 0; i < 60; i++) ctrl.updateFromLandmarks(makeHand(0.04), 0.016);
    let chatterPeak = 0;
    for (let i = 0; i < 40; i++) {
      const s = ctrl.updateFromLandmarks(makeHand(i % 2 === 0 ? 0.04 : 0.08), 0.016);
      chatterPeak = Math.max(chatterPeak, s.flashIntensity);
    }
    expect(chatterPeak).toBeLessThan(0.15);

    // Re-opening past hysteresis threshold arms flash again for next snap
    for (let i = 0; i < 60; i++) ctrl.updateFromLandmarks(makeHand(0.24), 0.016);
    let secondPeak = 0;
    for (let i = 0; i < 90; i++) {
      const s = ctrl.updateFromLandmarks(makeHand(0.04), 0.016);
      secondPeak = Math.max(secondPeak, s.flashIntensity);
    }
    expect(secondPeak).toBeGreaterThan(0.7);
  });

  it('clamps gentle hand-driven rotation and settles gracefully without NaN when hand leaves frame', () => {
    const ctrl = new GestureController();
    for (let i = 0; i < 40; i++) ctrl.updateFromLandmarks(makeHand(0.2, 0.95, 0.05), 0.016);
    const active = ctrl.getState();
    expect(Math.abs(active.rotY)).toBeLessThanOrEqual(0.65);
    expect(Math.abs(active.rotX)).toBeLessThanOrEqual(0.4);
    expect(active.hasHand).toBe(true);

    // Hand suddenly vanishes
    const before = ctrl.getState().disperse;
    const after1 = ctrl.updateFromLandmarks(null, 0.016);
    expect(Number.isFinite(after1.disperse)).toBe(true);
    expect(Number.isFinite(after1.rotX)).toBe(true);
    expect(Number.isFinite(after1.rotY)).toBe(true);
    expect(Number.isFinite(after1.flashIntensity)).toBe(true);
    expect(Math.abs(after1.disperse - before)).toBeLessThan(0.05);
    expect(after1.hasHand).toBe(false);
    expect(after1.modeLabel).toBe('待机');

    // Over many missing frames, rotation relaxes smoothly back toward 0 while disperse holds steady
    for (let i = 0; i < 120; i++) {
      const s = ctrl.updateFromLandmarks(null, 0.016);
      expect(Number.isFinite(s.disperse)).toBe(true);
      expect(Number.isFinite(s.rotX)).toBe(true);
      expect(Number.isFinite(s.rotY)).toBe(true);
    }
    const settled = ctrl.getState();
    expect(Math.abs(settled.rotX)).toBeLessThan(0.05);
    expect(Math.abs(settled.rotY)).toBeLessThan(0.05);
    expect(Math.abs(settled.disperse - before)).toBeLessThan(0.1);
  });

  it('supports updateManual with clamping, smooth convergence, and snap-assemble flash', () => {
    const ctrl = new GestureController();
    // Drive manual disperse above 1 -> clamped to 1
    for (let i = 0; i < 80; i++) ctrl.updateManual(1.5, 0.016);
    const dispersed = ctrl.getState();
    expect(dispersed.targetDisperse).toBe(1);
    expect(dispersed.disperse).toBeGreaterThan(0.9);
    expect(dispersed.hasHand).toBe(false);
    expect(dispersed.modeLabel).toBe('星云分解');

    // Drive manual assemble below 0 -> clamped to 0, fires seam flash once
    let manualFlashPeak = 0;
    for (let i = 0; i < 90; i++) {
      const s = ctrl.updateManual(-0.2, 0.016);
      manualFlashPeak = Math.max(manualFlashPeak, s.flashIntensity);
    }
    expect(manualFlashPeak).toBeGreaterThan(0.7);
    expect(ctrl.getState().targetDisperse).toBe(0);
    expect(ctrl.getState().disperse).toBeLessThan(0.05);
    expect(ctrl.getState().modeLabel).toBe('集合成剑');
  });

  it('triggers and decays seam flash cleanly via triggerFlash()', () => {
    const ctrl = new GestureController();
    expect(ctrl.getState().flashIntensity).toBe(0);

    ctrl.triggerFlash();
    expect(ctrl.getState().flashIntensity).toBeCloseTo(1, 5);

    // Mid-decay (~0.32s)
    for (let i = 0; i < 20; i++) ctrl.updateManual(0, 0.016);
    const mid = ctrl.getState().flashIntensity;
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);

    // Full decay (> 0.65s total)
    for (let i = 0; i < 40; i++) ctrl.updateManual(0, 0.016);
    expect(ctrl.getState().flashIntensity).toBe(0);
  });
});
