export interface Vec2 {
  x: number;
  y: number;
}

export interface GuardShardSpec {
  index: number;
  position: Vec2;
  rotationRad: number;
  scale: number;
  innerLength: number;
  outerLength: number;
  waistRadius: number;
}

export interface HiltSpec {
  topY: number;
  waistY: number;
  bottomY: number;
  waistHalfWidth: number;
}

/**
 * Exact v16 reference-space scale: converts v16 units (total height H = 422, y in [4, 426])
 * into Three.js world units (total height = 4.22, centered vertically around y = 0).
 */
export const SWORD_UNIT_SCALE = 0.01;

const REF_CENTER_Y = 215; // (4 + 426) / 2
const BLADE_TOP_REF_Y = 4;
const BLADE_UPPER_CORNER_REF_Y = 48;
const BLADE_UPPER_CORNER_HALF_WIDTH = 7;
const BLADE_BODY_TOP_REF_Y = 108;
const BLADE_BODY_BOTTOM_REF_Y = 208;
const BLADE_BODY_HALF_WIDTH = 10;
const BLADE_BOTTOM_REF_Y = 276;

// Lower tip smooth cubic Bezier control points on +X side in v16 reference coordinates:
// P0 = (10, 208), P1 = (10, 236), P2 = (6, 258), P3 = (0, 276)
const LOWER_BEZIER_P0: Vec2 = { x: 10, y: 208 };
const LOWER_BEZIER_P1: Vec2 = { x: 10, y: 236 };
const LOWER_BEZIER_P2: Vec2 = { x: 6, y: 258 };
const LOWER_BEZIER_P3: Vec2 = { x: 0, y: 276 };

const HILT_TOP_REF_Y = 298;
const HILT_WAIST_REF_Y = 322;
const HILT_BOTTOM_REF_Y = 426;
const HILT_WAIST_HALF_WIDTH_REF = 11;

const GUARD_INNER_LENGTH_REF = 7.6;
const GUARD_OUTER_LENGTH_REF = 28.5;
const GUARD_WAIST_RADIUS_REF = 5.1;

interface RawGuardTransform {
  refX: number;
  refY: number;
  svgDeg: number;
  scale: number;
}

// Exact v16 guard transforms relative to blade centerline x = 0 (SVG centerline x = 82)
const RAW_GUARD_TRANSFORMS: readonly RawGuardTransform[] = [
  { refX: 20, refY: 281, svgDeg: -10, scale: 0.92 },
  { refX: 44, refY: 291, svgDeg: 20, scale: 1.0 },
  { refX: 59, refY: 313, svgDeg: 50, scale: 1.06 },
  { refX: 60, refY: 343, svgDeg: 78, scale: 1.02 },
  { refX: 50, refY: 376, svgDeg: 102, scale: 0.92 },
  { refX: 30, refY: 407, svgDeg: 126, scale: 0.82 },
];

function evalCubicBezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function evalLowerBezierRight(t: number): Vec2 {
  return {
    x: evalCubicBezier(
      LOWER_BEZIER_P0.x,
      LOWER_BEZIER_P1.x,
      LOWER_BEZIER_P2.x,
      LOWER_BEZIER_P3.x,
      t
    ),
    y: evalCubicBezier(
      LOWER_BEZIER_P0.y,
      LOWER_BEZIER_P1.y,
      LOWER_BEZIER_P2.y,
      LOWER_BEZIER_P3.y,
      t
    ),
  };
}

/**
 * Converts v16 reference coordinates (+Y downward, x = 0 centerline)
 * into Three.js 2D world coordinates (+Y upward, centered at y = 0).
 */
export function refToWorld(refX: number, refY: number): Vec2 {
  return {
    x: refX * SWORD_UNIT_SCALE,
    y: (REF_CENTER_Y - refY) * SWORD_UNIT_SCALE,
  };
}

/**
 * Returns the blade half-width in v16 reference units at the given v16 refY.
 * Shares exact lower cubic Bezier boundary math with `buildBladeOutline2D`.
 */
export function getBladeHalfWidthAtRefY(refY: number): number {
  if (refY <= BLADE_TOP_REF_Y || refY >= BLADE_BOTTOM_REF_Y) {
    return 0;
  }

  // Upper tip stage 2 (steep bevel from tip (0, 4) to convex corner (7, 48))
  if (refY <= BLADE_UPPER_CORNER_REF_Y) {
    const t = (refY - BLADE_TOP_REF_Y) / (BLADE_UPPER_CORNER_REF_Y - BLADE_TOP_REF_Y);
    return BLADE_UPPER_CORNER_HALF_WIDTH * t;
  }

  // Upper tip stage 1 (gentle bevel from convex corner (7, 48) to parallel shoulder (10, 108))
  if (refY <= BLADE_BODY_TOP_REF_Y) {
    const t = (refY - BLADE_UPPER_CORNER_REF_Y) / (BLADE_BODY_TOP_REF_Y - BLADE_UPPER_CORNER_REF_Y);
    return (
      BLADE_UPPER_CORNER_HALF_WIDTH +
      (BLADE_BODY_HALF_WIDTH - BLADE_UPPER_CORNER_HALF_WIDTH) * t
    );
  }

  // Equal-width straight parallel blade body (y in [108, 208])
  if (refY <= BLADE_BODY_BOTTOM_REF_Y) {
    return BLADE_BODY_HALF_WIDTH;
  }

  // Smooth lower tip cubic Bezier (y in (208, 276)): y(t) is strictly monotonic on [0, 1]
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 48; i++) {
    const mid = 0.5 * (lo + hi);
    const yMid = evalCubicBezier(
      LOWER_BEZIER_P0.y,
      LOWER_BEZIER_P1.y,
      LOWER_BEZIER_P2.y,
      LOWER_BEZIER_P3.y,
      mid
    );
    if (yMid < refY) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const t = 0.5 * (lo + hi);
  return evalLowerBezierRight(t).x;
}

/**
 * Builds the closed, counter-clockwise (CCW) 2D blade outline polygon in world units,
 * strictly symmetric across x = 0.
 */
export function buildBladeOutline2D(lowerCurveSteps = 12): Vec2[] {
  const steps = Math.max(2, Math.floor(lowerCurveSteps));
  const lowerRightSamples: Vec2[] = [];
  for (let i = 1; i < steps; i++) {
    lowerRightSamples.push(evalLowerBezierRight(i / steps));
  }

  const outline: Vec2[] = [];

  // Start at upper tip and walk CCW down the -X side to bottom tip
  outline.push(refToWorld(0, BLADE_TOP_REF_Y));
  outline.push(refToWorld(-BLADE_UPPER_CORNER_HALF_WIDTH, BLADE_UPPER_CORNER_REF_Y));
  outline.push(refToWorld(-BLADE_BODY_HALF_WIDTH, BLADE_BODY_TOP_REF_Y));
  outline.push(refToWorld(-BLADE_BODY_HALF_WIDTH, BLADE_BODY_BOTTOM_REF_Y));

  for (const pt of lowerRightSamples) {
    outline.push(refToWorld(-pt.x, pt.y));
  }

  outline.push(refToWorld(0, BLADE_BOTTOM_REF_Y));

  // Walk up the +X side back toward upper tip (exact mirrors of -X side)
  for (let i = lowerRightSamples.length - 1; i >= 0; i--) {
    const pt = lowerRightSamples[i];
    outline.push(refToWorld(pt.x, pt.y));
  }

  outline.push(refToWorld(BLADE_BODY_HALF_WIDTH, BLADE_BODY_BOTTOM_REF_Y));
  outline.push(refToWorld(BLADE_BODY_HALF_WIDTH, BLADE_BODY_TOP_REF_Y));
  outline.push(refToWorld(BLADE_UPPER_CORNER_HALF_WIDTH, BLADE_UPPER_CORNER_REF_Y));

  return outline;
}

/**
 * Returns the exact v16 solid elongated octahedron hilt specification in world units.
 */
export function getHiltSpec(): HiltSpec {
  return {
    topY: refToWorld(0, HILT_TOP_REF_Y).y,
    waistY: refToWorld(0, HILT_WAIST_REF_Y).y,
    bottomY: refToWorld(0, HILT_BOTTOM_REF_Y).y,
    waistHalfWidth: HILT_WAIST_HALF_WIDTH_REF * SWORD_UNIT_SCALE,
  };
}

/**
 * Returns the 6 disconnected tangent-splayed +X octahedron guard shard specifications
 * in world units, mapping SVG clockwise rotation degrees to Three.js Z-rotation radians.
 */
export function getGuardShardSpecs(): GuardShardSpec[] {
  return RAW_GUARD_TRANSFORMS.map((raw, index) => ({
    index,
    position: refToWorld(raw.refX, raw.refY),
    rotationRad: (-raw.svgDeg * Math.PI) / 180,
    scale: raw.scale,
    innerLength: GUARD_INNER_LENGTH_REF * SWORD_UNIT_SCALE,
    outerLength: GUARD_OUTER_LENGTH_REF * SWORD_UNIT_SCALE,
    waistRadius: GUARD_WAIST_RADIUS_REF * SWORD_UNIT_SCALE,
  }));
}
