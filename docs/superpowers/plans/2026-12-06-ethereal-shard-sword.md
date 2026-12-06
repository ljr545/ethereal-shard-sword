# 空灵碎晶剑（Ethereal Shard Sword）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local Windows browser 3D interactive Ethereal Shard Sword app (Three.js + local MediaPipe single-hand gesture tracking) faithfully realizing the approved `v16` blueprint, seamless snap-assemble seam flash, rotating pale-blue crystal nebula dispersal, and live-pose `.glb` export.

**Architecture:** Procedural 2D-to-3D geometry pipeline in TypeScript derives the exact `v16` blade silhouette, partitions it into 25–35 unique left-right symmetrical 3D faceted crystal shards (centerline self-symmetrical + mirrored pairs), pairs it with a detached slim elongated octahedron hilt and 6 tangent-splayed octahedron guard shards, and drives real-time nebula dispersal, seam-flash shaders, and damped rotation from local MediaPipe `HandLandmarker` (with full mouse/slider fallback and clean `.glb` export).

**Tech Stack:** Vite, TypeScript, Three.js (`MeshPhysicalMaterial`, `OrbitControls`, `EffectComposer`, `UnrealBloomPass`, `GLTFExporter`, `RoomEnvironment`), `@mediapipe/tasks-vision` (`HandLandmarker` with local WASM + `hand_landmarker.task`), Vitest.

**Spec:** `e:\幻想\docs\superpowers\specs\2026-12-06-ethereal-shard-sword-design.md`

## Global Constraints

- Exact `v16` vertical proportion ratios (`H = 422` ref units): blade `272` (`64.5%`), floating air gap `22` (`5.2%`), solid octahedron hilt `128` (`30.3%`).
- Blade parallel body width `20` (`±10`), `y ∈ [108, 208]` (blade length:width = `13.6:1`); upper tip (`y ∈ [4, 108]`) is outward-convex two-stage straight bevel through `(±7, 48)` to `(0, 4)` (stays within `±10`, never concave); lower tip (`y ∈ [208, 276]`) is smooth cubic Bezier convergence `C (±10, 236) (±6, 258) (0, 276)`.
- Blade shards: `25` to `35` unique irregular 3D crystal shards strictly symmetric across `x = 0` (centerline self-symmetrical upper tip, lower tip, and interior spine pieces + mirrored left-right pairs); zero visible gaps when assembled; internal fracture seams flash pale blue-white once on assembly snap and fade out.
- Hilt: single whole solid elongated 3D octahedron (`y ∈ [298, 426]`, waist `y = 322`, upper:lower pyramid ratio `24:104 ≈ 1:4.3`, waist width `22`), detached from blade by `22`-unit tip-to-tip gap, stays calmly anchored during dispersal.
- Guard: `6` disconnected hilt-shaped sharp octahedra on `+X` side along the tight `上圆下斜平` curve in `Z = 0` plane (`inner 7.6`, `waist radius 5.1`, `outer tip 28.5`), splayed outward along tangents at exact `v16` transforms, never head-to-tail.
- Dispersal: blade shards + 6 guard shards scatter into a fluffy, slowly rotating pale-blue crystal nebula around the sword volume.
- Gesture control: single-hand open/close continuously controls dispersal (`0 = assembled`, `1 = full nebula`), fist snap triggers seam flash once, gentle hand X/Y movement smoothly tilts/rotates the sword; MediaPipe WASM and `hand_landmarker.task` served strictly from local `public/mediapipe/` (zero Google CDN at runtime); full mouse OrbitControls + manual slider/buttons fallback.
- `.glb` export: exports live pose of strictly `BladeShards`, `GuardShards`, and `Hilt` with standard glTF `KHR_materials_transmission` PBR material, excluding runtime VFX/shell/particles.
- Environment note: `git` is not installed on PATH in this Windows workspace; each task ends with `npm test` (and final build verification) instead of `git commit`.

## Review Focus

1. **Threshold jitter chatter on half-closed hand** — Oscillating openness near the assemble threshold must trigger the seam-flash pulse at most once until the hand opens past the re-arm hysteresis threshold (pinned in Task 4 `tests/gestureMath.test.ts`).
2. **Hand leaves frame mid-gesture** — Missing landmark frames must smoothly hold/settle without NaN, teleporting, or freezing (pinned in Task 4 `tests/gestureMath.test.ts`).
3. **Zero-gap slender blade partitioning edge cases** — Mirrored Voronoi/polygon clipping on a `13.6:1` narrow blade must not drop tips, produce degenerate zero-area slivers, overlap shards, or miss total blade area (pinned in Task 2 `tests/shardPartition.test.ts`).
4. **`.glb` export leaking runtime VFX or duplicate shell** — Exported scene must contain strictly `BladeShards`, `GuardShards`, and `Hilt` at their current live transforms with zero VFX/shell/particle nodes (pinned in Task 6 `tests/glbExporter.test.ts`).
5. **Camera permission denied or missing local model** — `HandTracker` must degrade cleanly without throwing, reporting a clear Chinese error status while leaving manual/mouse controls fully operational (pinned in Task 5 `tests/handTracker.test.ts`).

---

## File Map

- `package.json`, `tsconfig.json`, `vite.config.ts` — Vite + TypeScript + Three.js + `@mediapipe/tasks-vision` + Vitest setup.
- `scripts/setup-mediapipe.mjs` — Copies local WASM runtime from `node_modules/@mediapipe/tasks-vision/wasm` into `public/mediapipe/wasm` and fetches/verifies `public/mediapipe/hand_landmarker.task`.
- `src/sword/blueprint.ts` — Single source of truth for exact `v16` normalized 3D coordinates, blade boundary polygon sampling, hilt parameters, and 6 guard transforms.
- `src/sword/shardPartition.ts` — Deterministic mirrored polygon partitioner producing 25–35 unique zero-gap blade shards (centerline + mirrored pairs) and internal fracture seam segments.
- `src/sword/crystalGeometry.ts` — Builds 3D faceted crystal shard `BufferGeometry` with diamond ridge cross-section, unified seamless outer blade shell, seam-line geometry, and elongated 8-face octahedron geometry.
- `src/sword/swordMaterials.ts` — Pale-blue translucent ice-crystal PBR material (glTF-portable), Fresnel rim/iridescence tuning, and pulsing seam-flash `ShaderMaterial`.
- `src/sword/swordAssembly.ts` — Assembles named Three.js hierarchy (`BladeShards`, `GuardShards`, `Hilt`, `SeamlessBladeShell`, `SeamFlashLines`), computes deterministic crystal-nebula targets, and advances frame animation.
- `src/interaction/gestureMath.ts` — Pure math for 21-landmark hand openness, damped smoothing, hysteresis flash trigger, and clamped gentle hand-tilt rotation.
- `src/interaction/handTracker.ts` — Local MediaPipe `HandLandmarker` wrapper, webcam lifecycle, mirrored PiP skeleton renderer, and clean error fallback.
- `src/scene/stage.ts` — Three.js renderer, camera, OrbitControls, ethereal cold lighting + `RoomEnvironment`, `UnrealBloomPass`, and ambient floating stardust.
- `src/scene/glbExporter.ts` — Clean live-pose `.glb` serializer stripping VFX nodes.
- `src/ui/hud.ts`, `src/main.ts`, `src/style.css`, `index.html` — Minimal glassmorphic Chinese HUD and app wiring.

---

### Task 1: Project Scaffold & Exact `v16` Blueprint Module

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `src/sword/blueprint.ts`
- Test: `tests/blueprint.test.ts`

**Interfaces:**
- Produces in `src/sword/blueprint.ts`:
  - `export interface Vec2 { x: number; y: number }`
  - `export interface GuardShardSpec { index: number; position: Vec2; rotationRad: number; scale: number; innerLength: number; outerLength: number; waistRadius: number }`
  - `export interface HiltSpec { topY: number; waistY: number; bottomY: number; waistHalfWidth: number }`
  - `export const SWORD_UNIT_SCALE: number` (converts `v16` units to Three.js world units so total sword height ≈ `4.22` world units, centered vertically around `y = 0`)
  - `export function refToWorld(refX: number, refY: number): Vec2`
  - `export function getBladeHalfWidthAtRefY(refY: number): number`
  - `export function buildBladeOutline2D(lowerCurveSteps?: number): Vec2[]` (closed CCW polygon in world units, strictly symmetric across `x = 0`)
  - `export function getHiltSpec(): HiltSpec`
  - `export function getGuardShardSpecs(): GuardShardSpec[]`

- [ ] **Step 1: Initialize `package.json`, `tsconfig.json`, and `vite.config.ts`, then install dependencies**

Dependencies: `three`, `@mediapipe/tasks-vision`; devDependencies: `typescript`, `vite`, `vitest`, `@types/three`, `jsdom`. Scripts: `"dev": "vite"`, `"build": "tsc --noEmit && vite build"`, `"test": "vitest run"`, `"setup:mediapipe": "node scripts/setup-mediapipe.mjs"`.

Run: `npm install` (outside sandbox if network needed).
Expected: `node_modules` installed, `npx vitest --version` exits 0.

- [ ] **Step 2: Write the failing blueprint test in `tests/blueprint.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import {
  refToWorld,
  getBladeHalfWidthAtRefY,
  buildBladeOutline2D,
  getHiltSpec,
  getGuardShardSpecs,
} from '../src/sword/blueprint';

describe('v16 sword blueprint', () => {
  it('maintains exact v16 vertical split (blade 272, gap 22, hilt 128)', () => {
    const bladeTop = refToWorld(0, 4).y;
    const bladeBottom = refToWorld(0, 276).y;
    const hilt = getHiltSpec();
    const bladeLen = bladeTop - bladeBottom;
    const gapLen = bladeBottom - hilt.topY;
    const hiltLen = hilt.topY - hilt.bottomY;
    const total = bladeLen + gapLen + hiltLen;
    expect(bladeLen / total).toBeCloseTo(272 / 422, 3);
    expect(gapLen / total).toBeCloseTo(22 / 422, 3);
    expect(hiltLen / total).toBeCloseTo(128 / 422, 3);
  });

  it('has equal-width parallel blade body and outward-convex two-stage upper tip', () => {
    expect(getBladeHalfWidthAtRefY(108)).toBeCloseTo(10, 5);
    expect(getBladeHalfWidthAtRefY(158)).toBeCloseTo(10, 5);
    expect(getBladeHalfWidthAtRefY(208)).toBeCloseTo(10, 5);
    // Outward-convex check at y=48: linear chord from (10,108) to (0,4) is 4.23, v16 corner is 7 (> 4.23 and <= 10)
    const corner = getBladeHalfWidthAtRefY(48);
    expect(corner).toBeCloseTo(7, 5);
    expect(corner).toBeGreaterThan(10 * (48 - 4) / (108 - 4));
    expect(corner).toBeLessThanOrEqual(10);
    expect(getBladeHalfWidthAtRefY(4)).toBeCloseTo(0, 5);
    expect(getBladeHalfWidthAtRefY(276)).toBeCloseTo(0, 5);
  });

  it('produces a closed, strictly mirrored 2D blade outline with smooth lower tip', () => {
    const pts = buildBladeOutline2D(12);
    expect(pts.length).toBeGreaterThan(20);
    for (const p of pts) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    }
    const maxX = Math.max(...pts.map((p) => p.x));
    const minX = Math.min(...pts.map((p) => p.x));
    expect(maxX + minX).toBeCloseTo(0, 5);
  });

  it('pins hilt 1:4.3 upper:lower ratio and 6 disconnected tangent-splayed +X guard octahedra', () => {
    const hilt = getHiltSpec();
    const upper = hilt.topY - hilt.waistY;
    const lower = hilt.waistY - hilt.bottomY;
    expect(lower / upper).toBeCloseTo(104 / 24, 2);
    expect(hilt.waistHalfWidth).toBeCloseTo(11 * 0.01, 4);

    const guards = getGuardShardSpecs();
    expect(guards).toHaveLength(6);
    for (const g of guards) {
      expect(g.position.x).toBeGreaterThan(hilt.waistHalfWidth);
      expect(g.outerLength).toBeGreaterThan(g.innerLength * 3);
    }
    // Verify no adjacent guard centers collapse onto each other
    for (let i = 0; i < guards.length - 1; i++) {
      const dx = guards[i + 1].position.x - guards[i].position.x;
      const dy = guards[i + 1].position.y - guards[i].position.y;
      expect(Math.hypot(dx, dy)).toBeGreaterThan(0.18);
    }
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/blueprint.test.ts`
Expected: FAIL because `src/sword/blueprint.ts` does not exist.

- [ ] **Step 4: Implement `src/sword/blueprint.ts`**

Encode exact `v16` coordinates (`SWORD_UNIT_SCALE = 0.01`, vertical center `refY = 215` so `+Y` points up: `worldY = (215 - refY) * 0.01`, `worldX = refX * 0.01`). Note SVG clockwise rotation `deg` maps to Three.js Z-rotation `-deg * Math.PI / 180` because `+Y` is flipped upward. Sample the lower smooth cubic Bezier `[(10, 208), (10, 236), (6, 258), (0, 276)]` evenly in `t` so `getBladeHalfWidthAtRefY` and `buildBladeOutline2D` share identical boundary math.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/blueprint.test.ts`
Expected: PASS (all 4 tests green).

---

### Task 2: Deterministic Mirrored Blade Shard Partitioner

**Files:**
- Create: `src/sword/shardPartition.ts`
- Test: `tests/shardPartition.test.ts`

**Interfaces:**
- Consumes: `Vec2`, `buildBladeOutline2D`, `refToWorld` from `src/sword/blueprint.ts`
- Produces in `src/sword/shardPartition.ts`:
  - `export type ShardRole = 'center-tip-top' | 'center-tip-bottom' | 'center-spine' | 'left' | 'right'`
  - `export interface BladeShard2D { id: string; role: ShardRole; pairId: string | null; polygon: Vec2[]; centroid: Vec2; area: number }`
  - `export interface SeamSegment2D { a: Vec2; b: Vec2 }`
  - `export interface BladePartitionResult { shards: BladeShard2D[]; seams: SeamSegment2D[]; totalArea: number }`
  - `export function polygonArea2D(poly: Vec2[]): number`
  - `export function partitionBladeShards(seed?: number): BladePartitionResult`

- [ ] **Step 1: Write the failing partitioner test in `tests/shardPartition.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { buildBladeOutline2D } from '../src/sword/blueprint';
import { partitionBladeShards, polygonArea2D } from '../src/sword/shardPartition';

describe('mirrored blade shard partitioner', () => {
  it('generates 25–35 deterministic unique shards covering 100% of blade area with zero gaps', () => {
    const res1 = partitionBladeShards(2026);
    const res2 = partitionBladeShards(2026);
    expect(res1.shards.length).toBeGreaterThanOrEqual(25);
    expect(res1.shards.length).toBeLessThanOrEqual(35);
    expect(res1.shards.map((s) => s.centroid)).toEqual(res2.shards.map((s) => s.centroid));

    const outlineArea = polygonArea2D(buildBladeOutline2D(12));
    expect(res1.totalArea).toBeCloseTo(outlineArea, 3);
    for (const shard of res1.shards) {
      expect(shard.polygon.length).toBeGreaterThanOrEqual(3);
      expect(shard.area).toBeGreaterThan(1e-5);
    }
  });

  it('includes self-symmetrical upper tip, lower tip, interior spine shards, and strict left-right mirrored pairs', () => {
    const { shards } = partitionBladeShards(2026);
    const topTips = shards.filter((s) => s.role === 'center-tip-top');
    const bottomTips = shards.filter((s) => s.role === 'center-tip-bottom');
    const spineShards = shards.filter((s) => s.role === 'center-spine');
    const leftShards = shards.filter((s) => s.role === 'left');
    const rightShards = shards.filter((s) => s.role === 'right');

    expect(topTips).toHaveLength(1);
    expect(bottomTips).toHaveLength(1);
    expect(spineShards.length).toBeGreaterThanOrEqual(3);
    expect(leftShards.length).toBe(rightShards.length);
    expect(leftShards.length).toBeGreaterThanOrEqual(8);

    // Every centerline shard has centroid x ≈ 0
    for (const c of [...topTips, ...bottomTips, ...spineShards]) {
      expect(c.centroid.x).toBeCloseTo(0, 4);
    }
    // Every left shard has an exact mirrored right partner
    for (const l of leftShards) {
      const r = rightShards.find((s) => s.pairId === l.pairId);
      expect(r).toBeDefined();
      expect(r!.centroid.x).toBeCloseTo(-l.centroid.x, 4);
      expect(r!.centroid.y).toBeCloseTo(l.centroid.y, 4);
      expect(r!.area).toBeCloseTo(l.area, 4);
    }
  });

  it('ensures every unique shard/pair has a distinct shape signature and extracts internal fracture seams', () => {
    const { shards, seams } = partitionBladeShards(2026);
    const uniqueRepresentatives = shards.filter((s) => s.role !== 'right');
    const signatures = uniqueRepresentatives.map(
      (s) => `${s.polygon.length}:${s.area.toFixed(5)}:${s.centroid.y.toFixed(3)}`
    );
    expect(new Set(signatures).size).toBe(uniqueRepresentatives.length);
    expect(seams.length).toBeGreaterThanOrEqual(35);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/shardPartition.test.ts`
Expected: FAIL because `src/sword/shardPartition.ts` does not exist.

- [ ] **Step 3: Implement `src/sword/shardPartition.ts`**

Use exact **Half-Plane Clipped Mirrored Voronoi** over the convex-safe blade outline (or vertical strip-clipped Voronoi):
1. Seed deterministic PRNG (`mulberry32(seed)`).
2. Place carefully distributed irregular sites along the blade height (`y ∈ [refToWorld(0, 276).y, refToWorld(0, 4).y]`):
   - 1 site on `x = 0` near the upper tip (`refY ≈ 28`) → `center-tip-top`.
   - 1 site on `x = 0` near the lower tip (`refY ≈ 252`) → `center-tip-bottom`.
   - 5–6 staggered interior centerline sites on `x = 0` (spaced irregularly across the blade body) → `center-spine`.
   - 10–12 irregularly placed left-side sites `(-x_i, y_i)` with `x_i ∈ [0.025, 0.085]` and their exact mirrors `(+x_i, y_i)` → `left` / `right` pairs (`pairId = "pair-k"`).
   - Total sites = `1 + 1 + 5 + 2*11 = 29` (right in the middle of 25–35!).
3. Because the blade outline is slightly non-convex only in the bottom Bezier curve (actually the whole blade outline in `v16` IS convex!! Check: upper tip is outward-convex, parallel body is straight, lower cubic Bezier bows outward from `(±10,208)` through `(±10,236)` and `(±6,258)` to `(0,276)` — the ENTIRE `v16` blade polygon is strictly convex!!).
4. Therefore, clipping each Voronoi cell against all perpendicular bisector half-planes of every other site AND against the exact convex blade outline polygon via Sutherland-Hodgman half-plane clipping mathematically guarantees:
   - **100.00% zero-gap, zero-overlap exact tiling** of the blade!
   - **Exact left-right mirror symmetry** because the site set and blade outline are strictly symmetric across `x = 0`!
   - **Internal fracture seams** are simply every polygon edge shared by two distinct shards (deduplicated symmetrically)!
5. Ensure CCW vertex winding on every shard polygon and assert `area > 1e-5`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/shardPartition.test.ts`
Expected: PASS (all 3 tests green).

---

### Task 3: 3D Crystal Geometry, Ethereal Materials & Sword Assembly Engine

**Files:**
- Create: `src/sword/crystalGeometry.ts`
- Create: `src/sword/swordMaterials.ts`
- Create: `src/sword/swordAssembly.ts`
- Test: `tests/crystalGeometry.test.ts`
- Test: `tests/swordAssembly.test.ts`

**Interfaces:**
- Consumes: `blueprint.ts` (`Vec2`, `buildBladeOutline2D`, `getHiltSpec`, `getGuardShardSpecs`, `getBladeHalfWidthAtRefY`, `SWORD_UNIT_SCALE`, `refToWorld`), `shardPartition.ts` (`BladeShard2D`, `SeamSegment2D`, `partitionBladeShards`)
- Produces:
  - `src/sword/crystalGeometry.ts`:
    - `export function bladeHalfThicknessAt(x: number, y: number): number` (faceted diamond cross-section: crisp central spine ridge at `x = 0` tapering linearly to thin sharp blade edge at `|x| = halfWidth(y)`, smoothly tapering to `0` at upper/lower tips)
    - `export function buildBladeShardGeometry(polygon: Vec2[]): THREE.BufferGeometry` (closed 3D faceted crystal volume centered around its local centroid so each shard rotates naturally around its own center in nebula mode, with flat-shaded crisp crystal normals)
    - `export function buildSeamlessBladeGeometry(): THREE.BufferGeometry` (unified closed 3D faceted outer blade shell matching the exact same `bladeHalfThicknessAt` surface)
    - `export function buildSeamFlashGeometry(seams: SeamSegment2D[]): THREE.BufferGeometry` (front + back 3D line segments hugging the blade surface `±(z + 0.0015)` for crisp zero-z-fighting flash)
    - `export function buildOctahedronGeometry(innerLen: number, outerLen: number, waistRadius: number, axis?: 'y' | 'x'): THREE.BufferGeometry` (true 8-triangle-face sharp 3D octahedron with flat normals; `axis='y'` for vertical hilt with `top=+innerLen`, `bottom=-outerLen`; `axis='x'` for guard shards with `inner=-innerLen`, `outer=+outerLen`)
  - `src/sword/swordMaterials.ts`:
    - `export interface SwordMaterialSet { crystal: THREE.MeshPhysicalMaterial; seamlessBlade: THREE.MeshPhysicalMaterial; seamFlash: THREE.ShaderMaterial; dispose(): void }`
    - `export function createSwordMaterials(): SwordMaterialSet`
  - `src/sword/swordAssembly.ts`:
    - `export interface SwordRig { root: THREE.Group; exportGroup: THREE.Group; bladeShardsGroup: THREE.Group; guardShardsGroup: THREE.Group; hiltMesh: THREE.Mesh; seamlessBladeMesh: THREE.Mesh; seamFlashLines: THREE.LineSegments; materials: SwordMaterialSet; update(dt: number, disperseAmount: number, flashIntensity: number): void; dispose(): void }`
    - `export function createSwordRig(seed?: number): SwordRig`

- [ ] **Step 1: Write failing tests in `tests/crystalGeometry.test.ts` and `tests/swordAssembly.test.ts`**

```ts
// tests/crystalGeometry.test.ts
import { describe, it, expect } from 'vitest';
import {
  buildOctahedronGeometry,
  buildBladeShardGeometry,
  buildSeamlessBladeGeometry,
  buildSeamFlashGeometry,
} from '../src/sword/crystalGeometry';
import { partitionBladeShards } from '../src/sword/shardPartition';

describe('3D crystal geometry builders', () => {
  it('builds a true 8-triangular-face octahedron with exact top/bottom/waist bounds', () => {
    const geom = buildOctahedronGeometry(0.24, 1.04, 0.11, 'y');
    const pos = geom.getAttribute('position');
    expect(pos.count).toBe(24); // 8 faces * 3 non-indexed vertices for razor-sharp facets
    geom.computeBoundingBox();
    expect(geom.boundingBox!.max.y).toBeCloseTo(0.24, 4);
    expect(geom.boundingBox!.min.y).toBeCloseTo(-1.04, 4);
    expect(geom.boundingBox!.max.x).toBeCloseTo(0.11, 4);
    expect(geom.boundingBox!.max.z).toBeCloseTo(0.11, 4);
  });

  it('builds valid closed 3D meshes for every blade shard, unified shell, and seam lines without NaN', () => {
    const { shards, seams } = partitionBladeShards(2026);
    for (const shard of shards) {
      const g = buildBladeShardGeometry(shard.polygon);
      const pos = g.getAttribute('position');
      expect(pos.count).toBeGreaterThanOrEqual(18);
      for (let i = 0; i < pos.count * 3; i++) {
        expect(Number.isFinite(pos.array[i])).toBe(true);
      }
      g.dispose();
    }
    const shell = buildSeamlessBladeGeometry();
    expect(shell.getAttribute('position').count).toBeGreaterThan(60);
    shell.dispose();

    const lines = buildSeamFlashGeometry(seams);
    expect(lines.getAttribute('position').count).toBe(seams.length * 4); // front & back faces
    lines.dispose();
  });
});
```

```ts
// tests/swordAssembly.test.ts
import { describe, it, expect } from 'vitest';
import { createSwordRig } from '../src/sword/swordAssembly';

describe('sword assembly and nebula animation', () => {
  it('builds named hierarchy (BladeShards 25–35, GuardShards 6, Hilt 1) and keeps hilt anchored during dispersal', () => {
    const rig = createSwordRig(2026);
    expect(rig.bladeShardsGroup.name).toBe('BladeShards');
    expect(rig.guardShardsGroup.name).toBe('GuardShards');
    expect(rig.hiltMesh.name).toBe('Hilt');
    expect(rig.bladeShardsGroup.children.length).toBeGreaterThanOrEqual(25);
    expect(rig.bladeShardsGroup.children.length).toBeLessThanOrEqual(35);
    expect(rig.guardShardsGroup.children).toHaveLength(6);

    const hiltRestY = rig.hiltMesh.position.y;
    const shard0Rest = rig.bladeShardsGroup.children[0].position.clone();
    const guard0Rest = rig.guardShardsGroup.children[0].position.clone();

    // At disperse = 0: seamless shell visible, individual blade shards hidden to avoid internal refraction ghosting
    rig.update(0.016, 0, 0);
    expect(rig.seamlessBladeMesh.visible).toBe(true);
    expect(rig.bladeShardsGroup.children[0].position.distanceTo(shard0Rest)).toBeCloseTo(0, 4);

    // At disperse = 1: shards and guards scatter into nebula, seamless shell hidden, hilt stays near rest anchor
    rig.update(0.5, 1, 0);
    expect(rig.seamlessBladeMesh.visible).toBe(false);
    expect(rig.bladeShardsGroup.children[0].position.distanceTo(shard0Rest)).toBeGreaterThan(0.25);
    expect(rig.guardShardsGroup.children[0].position.distanceTo(guard0Rest)).toBeGreaterThan(0.2);
    expect(Math.abs(rig.hiltMesh.position.y - hiltRestY)).toBeLessThan(0.06);

    // Seam flash uniform tracks flashIntensity
    rig.update(0.016, 0, 0.85);
    expect(rig.materials.seamFlash.uniforms.uFlash.value).toBeCloseTo(0.85, 4);
    rig.dispose();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/crystalGeometry.test.ts tests/swordAssembly.test.ts`
Expected: FAIL because files do not exist.

- [ ] **Step 3: Implement `crystalGeometry.ts`, `swordMaterials.ts`, and `swordAssembly.ts`**

Key design notes:
- In `crystalGeometry.ts`:
  - `bladeHalfThicknessAt(x, y)`: maximum central spine half-thickness `0.036` along the parallel blade, smoothly tapered toward upper/lower tips, sloping linearly from spine `|x| = 0` down to crisp edge thickness `0.003` at `|x| = halfWidth(y)`.
  - `buildBladeShardGeometry(polygon)`: triangulates front surface (`+z`), back surface (`-z`), and side-wall quads around the perimeter (inserting spine split points if a shard crosses `x = 0` so centerline shards have a razor-crisp diamond ridge down `x = 0`!), shifts vertices by `-centroid` so mesh position sits cleanly at `(centroid.x, centroid.y, 0)`, and computes non-indexed flat normals for sparkling crystal facets.
  - `buildSeamlessBladeGeometry()`: builds the unified outer diamond-ridge crystal blade shell with crisp vertical center ridge along `x = 0` (exact same `bladeHalfThicknessAt`), visible only when `disperseAmount < 0.015` so the assembled sword is 100% seamless with zero internal face ghosting while the individual shard meshes stay aligned at rest pose underneath (ready for `.glb` export!).
- In `swordMaterials.ts`:
  - Pale-blue translucent ice-crystal `MeshPhysicalMaterial` (`color: 0xaee6ff`, `emissive: 0x1d78b5`, `emissiveIntensity: 0.24`, `roughness: 0.08`, `metalness: 0.02`, `transmission: 0.82`, `ior: 1.48`, `thickness: 0.35`, `attenuationColor: 0x38bdf8`, `attenuationDistance: 1.2`, `transparent: true`, `opacity: 0.92`, `clearcoat: 1.0`, `clearcoatRoughness: 0.06`, `iridescence: 0.45`, `flatShading: true`) — both gorgeous in Three.js AND natively serializes to `KHR_materials_transmission` in glTF/glb!
  - `seamFlash` `ShaderMaterial`: additive blending, bright icy cyan-white core (`#e0faff` / `#7dd3fc`) driven by `uFlash` (`0..1`) and a subtle vertical shimmer wave along `vY` so the snap-assembly flash sweeps and vanishes cleanly.
- In `swordAssembly.ts`:
  - `exportGroup` contains ONLY `BladeShards`, `GuardShards`, and `Hilt`. Runtime-only VFX (`SeamlessBladeShell`, `SeamFlashLines`) live as siblings under `root` outside `exportGroup`.
  - Each blade shard and each of the 6 guard shards gets a deterministic fluffy spherical/cylindrical nebula orbit target (`radius ∈ [0.45, 1.55]`, `z ∈ [-0.85, 0.85]`, slow orbital angular velocity + gentle tumble) around the sword center; `update(dt, disperseAmount, flashIntensity)` eases positions/rotations smoothly, hides `SeamlessBladeShell` when `disperseAmount > 0.012`, hides `BladeShards` visually (via `bladeShardsGroup.visible = disperseAmount > 0.008` — note: `.glb` exporter temporarily forces `visible = true` when exporting!), and gives the solid `Hilt` only a subtle idle vertical breath (`±0.025`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/crystalGeometry.test.ts tests/swordAssembly.test.ts`
Expected: PASS (all tests green).

---

### Task 4: Pure Gesture Math, Damping & Hysteresis Flash Engine

**Files:**
- Create: `src/interaction/gestureMath.ts`
- Test: `tests/gestureMath.test.ts`

**Interfaces:**
- Produces in `src/interaction/gestureMath.ts`:
  - `export interface Landmark3D { x: number; y: number; z: number }`
  - `export interface GestureState { disperse: number; targetDisperse: number; rotX: number; rotY: number; flashIntensity: number; hasHand: boolean; modeLabel: '集合成剑' | '星云分解' | '聚散过渡' | '待机' }`
  - `export function computeHandOpenness(landmarks: Landmark3D[]): number` (returns `[0, 1]` where `0 = closed fist`, `1 = wide open palm`)
  - `export function computeHandCenter(landmarks: Landmark3D[]): { x: number; y: number }`
  - `export class GestureController` with:
    - `constructor()`
    - `updateFromLandmarks(landmarks: Landmark3D[] | null, dt: number): GestureState`
    - `updateManual(manualTarget: number, dt: number): GestureState`
    - `triggerFlash(): void`
    - `getState(): GestureState`

- [ ] **Step 1: Write failing tests in `tests/gestureMath.test.ts` (including Review Focus #1 & #2)**

```ts
import { describe, it, expect } from 'vitest';
import { computeHandOpenness, GestureController, Landmark3D } from '../src/interaction/gestureMath';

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
  });

  it('triggers seam flash ONCE on assemble snap and does not chatter under threshold jitter', () => {
    const ctrl = new GestureController();
    // Open hand fully first to arm flash
    for (let i = 0; i < 60; i++) ctrl.updateFromLandmarks(makeHand(0.25), 0.016);
    expect(ctrl.getState().disperse).toBeGreaterThan(0.8);

    // Close fist until assembled -> flash fires
    let peakFlash = 0;
    for (let i = 0; i < 90; i++) {
      const s = ctrl.updateFromLandmarks(makeHand(0.04), 0.016);
      peakFlash = Math.max(peakFlash, s.flashIntensity);
    }
    expect(peakFlash).toBeGreaterThan(0.7);

    // Let flash decay, then jitter around low openness (0.04 <-> 0.08) -> must NOT re-trigger
    for (let i = 0; i < 60; i++) ctrl.updateFromLandmarks(makeHand(0.04), 0.016);
    let chatterPeak = 0;
    for (let i = 0; i < 40; i++) {
      const s = ctrl.updateFromLandmarks(makeHand(i % 2 === 0 ? 0.04 : 0.08), 0.016);
      chatterPeak = Math.max(chatterPeak, s.flashIntensity);
    }
    expect(chatterPeak).toBeLessThan(0.15);
  });

  it('clamps gentle hand-driven rotation and settles gracefully without NaN when hand leaves frame', () => {
    const ctrl = new GestureController();
    for (let i = 0; i < 40; i++) ctrl.updateFromLandmarks(makeHand(0.2, 0.95, 0.05), 0.016);
    const active = ctrl.getState();
    expect(Math.abs(active.rotY)).toBeLessThanOrEqual(0.65);
    expect(Math.abs(active.rotX)).toBeLessThanOrEqual(0.4);

    // Hand suddenly vanishes
    const before = ctrl.getState().disperse;
    const after1 = ctrl.updateFromLandmarks(null, 0.016);
    expect(Number.isFinite(after1.disperse)).toBe(true);
    expect(Math.abs(after1.disperse - before)).toBeLessThan(0.05);
    expect(after1.hasHand).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/gestureMath.test.ts`
Expected: FAIL because `src/interaction/gestureMath.ts` does not exist.

- [ ] **Step 3: Implement `src/interaction/gestureMath.ts`**

- Scale-invariant hand openness: average Euclidean distance of tips `[4, 8, 12, 16, 20]` to palm center (average of wrist `0` and middle MCP `9`), divided by palm length `dist(0, 9)`, remapped linearly from `[0.95, 2.05]` (clamped `[0, 1]`).
- Exponential smoothing (`1 - Math.exp(-speed * dt)`) on `disperse`, `rotX`, `rotY`.
- Hysteresis snap-flash arming: `flashArmed` becomes `true` once `disperse > 0.28`; when `flashArmed && disperse < 0.045`, set `flashIntensity = 1.0` and `flashArmed = false`; decay `flashIntensity` smoothly to `0` over `~0.65s`.
- Gentle hand-tilt rotation: mirror horizontal `(0.5 - cx) * 1.1` clamped to `±0.58 rad`, vertical `(cy - 0.5) * 0.6` clamped to `±0.32 rad`; when hand leaves frame (`landmarks === null`), gently relax `rotX/rotY` toward `0` while holding current `targetDisperse` steady so the sword never jumps violently.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/gestureMath.test.ts`
Expected: PASS (all 3 tests green).

---

### Task 5: Local MediaPipe Hand Tracker & Offline Asset Pipeline

**Files:**
- Create: `scripts/setup-mediapipe.mjs`
- Create: `src/interaction/handTracker.ts`
- Test: `tests/handTracker.test.ts`

**Interfaces:**
- Consumes: `Landmark3D` from `src/interaction/gestureMath.ts`, `@mediapipe/tasks-vision`
- Produces in `src/interaction/handTracker.ts`:
  - `export type TrackerStatus = 'idle' | 'loading' | 'running' | 'error'`
  - `export interface HandTrackerOptions { wasmPath?: string; modelPath?: string; onStatus?: (status: TrackerStatus, message: string) => void; loadLandmarker?: (wasmPath: string, modelPath: string) => Promise<HandLandmarkerLike>; getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream> }`
  - `export class HandTracker` with `start(videoEl: HTMLVideoElement): Promise<boolean>`, `detect(nowMs: number): Landmark3D[] | null`, `stop(): void`, `getStatus(): { status: TrackerStatus; message: string }`
  - `export function drawHandOverlay(canvas: HTMLCanvasElement, landmarks: Landmark3D[] | null): void`

- [ ] **Step 1: Write `scripts/setup-mediapipe.mjs` and populate `public/mediapipe/`**

Script copies `node_modules/@mediapipe/tasks-vision/wasm/*` into `public/mediapipe/wasm/`, and ensures `public/mediapipe/hand_landmarker.task` exists locally (downloading from official MediaPipe release URL or mirror if not yet cached, verifying file size `> 1 MB`).

Run: `node scripts/setup-mediapipe.mjs` (outside sandbox if download required).
Expected: `public/mediapipe/wasm/vision_wasm_internal.wasm` and `public/mediapipe/hand_landmarker.task` both exist on disk.

- [ ] **Step 2: Write failing test in `tests/handTracker.test.ts` (pins Review Focus #5)**

```ts
import { describe, it, expect, vi } from 'vitest';
import { HandTracker } from '../src/interaction/handTracker';

describe('HandTracker lifecycle and graceful degradation', () => {
  it('defaults to local /mediapipe paths and degrades cleanly when webcam permission is denied', async () => {
    const statuses: Array<{ status: string; message: string }> = [];
    const tracker = new HandTracker({
      onStatus: (status, message) => statuses.push({ status, message }),
      loadLandmarker: vi.fn(async () => ({
        detectForVideo: () => ({ landmarks: [] }),
        close: () => {},
      })),
      getUserMedia: vi.fn(async () => {
        throw new DOMException('Permission denied', 'NotAllowedError');
      }),
    });

    const fakeVideo = { srcObject: null, play: vi.fn(async () => {}), readyState: 0 } as unknown as HTMLVideoElement;
    const ok = await tracker.start(fakeVideo);
    expect(ok).toBe(false);
    expect(tracker.getStatus().status).toBe('error');
    expect(tracker.getStatus().message).toContain('摄像头');
    expect(tracker.detect(100)).toBeNull();
  });

  it('degrades cleanly when local model loading fails without throwing', async () => {
    const tracker = new HandTracker({
      loadLandmarker: vi.fn(async () => {
        throw new Error('Failed to fetch /mediapipe/hand_landmarker.task');
      }),
      getUserMedia: vi.fn(async () => ({ getTracks: () => [] }) as unknown as MediaStream),
    });

    const fakeVideo = { srcObject: null, play: vi.fn(async () => {}), readyState: 4 } as unknown as HTMLVideoElement;
    const ok = await tracker.start(fakeVideo);
    expect(ok).toBe(false);
    expect(tracker.getStatus().status).toBe('error');
    expect(tracker.detect(200)).toBeNull();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/handTracker.test.ts`
Expected: FAIL because `src/interaction/handTracker.ts` does not exist.

- [ ] **Step 4: Implement `src/interaction/handTracker.ts`**

Default `wasmPath = '/mediapipe/wasm'` and `modelPath = '/mediapipe/hand_landmarker.task'`. Support injected `loadLandmarker` and `getUserMedia` for deterministic tests; in production load via `FilesetResolver.forVisionTasks(wasmPath)` + `HandLandmarker.createFromOptions(..., { baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 1 })` (falling back to CPU delegate if GPU init fails). On `stop()`, stop all media tracks and release video `srcObject`. Implement `drawHandOverlay` to draw glowing pale-blue hand skeleton points/bones on the mirrored PiP canvas.

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/handTracker.test.ts`
Expected: PASS (all 2 tests green).

---

### Task 6: 3D Ethereal Stage, Clean `.glb` Exporter, Minimal HUD & App Wiring

**Files:**
- Create: `src/scene/glbExporter.ts`
- Create: `src/scene/stage.ts`
- Create: `src/ui/hud.ts`
- Create: `src/main.ts`
- Create: `src/style.css`
- Create: `index.html`
- Test: `tests/glbExporter.test.ts`

**Interfaces:**
- Consumes: `createSwordRig`, `SwordRig` (`src/sword/swordAssembly.ts`), `GestureController` (`src/interaction/gestureMath.ts`), `HandTracker`, `drawHandOverlay` (`src/interaction/handTracker.ts`)
- Produces:
  - `src/scene/glbExporter.ts`:
    - `export function buildCleanExportScene(rig: SwordRig): THREE.Group` (clones strictly `BladeShards`, `GuardShards`, and `Hilt` at their current live transforms with `visible = true`, zero VFX/shell/particle nodes)
    - `export function exportSwordGLB(rig: SwordRig, filename?: string): Promise<ArrayBuffer>`
  - `src/scene/stage.ts`:
    - `export interface StageContext { scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; controls: OrbitControls; composer: EffectComposer; update(dt: number): void; resize(): void; dispose(): void }`
    - `export function createStage(container: HTMLElement): StageContext`
  - `src/ui/hud.ts`:
    - `export interface HudCallbacks { onToggleCamera(): void; onManualDisperse(value: number): void; onQuickAssemble(): void; onQuickDisperse(): void; onExportGLB(): void }`
    - `export function createHud(callbacks: HudCallbacks)`

- [ ] **Step 1: Write failing test in `tests/glbExporter.test.ts` (pins Review Focus #4)**

```ts
import { describe, it, expect } from 'vitest';
import { createSwordRig } from '../src/sword/swordAssembly';
import { buildCleanExportScene } from '../src/scene/glbExporter';

describe('clean live-pose GLB export builder', () => {
  it('exports strictly BladeShards, GuardShards, and Hilt at live pose and strips runtime VFX', () => {
    const rig = createSwordRig(2026);
    rig.update(0.5, 0.8, 0.9); // dispersed + flashing

    const clean = buildCleanExportScene(rig);
    const childNames = clean.children.map((c) => c.name).sort();
    expect(childNames).toEqual(['BladeShards', 'GuardShards', 'Hilt']);

    const exportedBladeGroup = clean.getObjectByName('BladeShards')!;
    expect(exportedBladeGroup.visible).toBe(true);
    expect(exportedBladeGroup.children[0].position.distanceTo(rig.bladeShardsGroup.children[0].position)).toBeCloseTo(0, 5);

    // Must never leak VFX or duplicate seamless shell
    expect(clean.getObjectByName('SeamlessBladeShell')).toBeUndefined();
    expect(clean.getObjectByName('SeamFlashLines')).toBeUndefined();
    rig.dispose();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/glbExporter.test.ts`
Expected: FAIL because `src/scene/glbExporter.ts` does not exist.

- [ ] **Step 3: Implement `glbExporter.ts`, `stage.ts`, `hud.ts`, `main.ts`, `style.css`, and `index.html`**

- `glbExporter.ts`: `buildCleanExportScene` clones `rig.bladeShardsGroup`, `rig.guardShardsGroup`, and `rig.hiltMesh` into a clean `THREE.Group('EtherealShardSword')`, forces `visible = true` on all exported nodes, and `exportSwordGLB` serializes binary `.glb` via `GLTFExporter.parseAsync(clean, { binary: true })` and triggers a browser download (`ethereal-shard-sword.glb`).
- `stage.ts`: Deep midnight-blue ethereal void (`#030812` with soft radial vignette), `PMREMGenerator` + `RoomEnvironment` for crisp crystal refraction reflections, cold ice-blue key/rim directional & point lights, subtle `UnrealBloomPass` (tuned so pale-blue highlights and seam flashes glow ethereally without washing out crystal facets), and 260 slow-drifting faint pale-blue stardust particles.
- `hud.ts` + `index.html` + `style.css`: Ultra-clean minimal Chinese floating HUD (top-left quiet title & gesture status pill, bottom sleek translucent bar with 「开启摄像头手势 / 关闭摄像头」, smooth聚散滑块, 「集合成剑」/「星云分解」 quick buttons, and 「导出 .glb 模型」 button; bottom-right optional mirrored webcam PiP preview with pale-blue hand skeleton when camera is active).
- `main.ts`: Wires `createStage`, `createSwordRig(2026)`, `GestureController`, `HandTracker`, `createHud`, and `requestAnimationFrame` loop; hand tilt smoothly rotates `rig.root` while OrbitControls still allows full 360° orbit and zoom at any time.

- [ ] **Step 4: Run full unit test suite and production TypeScript + Vite build**

Run: `npm test` and `npm run build`
Expected: All Vitest test suites PASS; `tsc --noEmit` and `vite build` exit 0 with zero errors.

- [ ] **Step 5: Visual & interactive verification in real browser**

Start local Vite dev server and visually verify (screenshot / live check):
1. Assembled rest pose matches `v16` silhouette (equal-width slender blade, outward-convex two-stage upper tip, smooth lower tip, detached slim octahedron hilt, 6 snug tangent-splayed octahedron guard shards, seamless translucent look).
2. Dispersed pose expands blade + 6 guard shards into a slowly rotating pale-blue crystal nebula while hilt remains calmly anchored.
3. Re-assembling triggers the brief bright pale-blue-white seam flash which then vanishes cleanly.
4. Clicking「导出 .glb 模型」produces a valid non-empty `.glb` binary.
