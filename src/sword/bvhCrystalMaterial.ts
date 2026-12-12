import * as THREE from 'three';
import { BVHShaderGLSL, MeshBVH, MeshBVHUniformStruct } from 'three-mesh-bvh';

export interface BvhCrystalOptions {
  ior?: number;
  bounces?: number;
  aberrationStrength?: number;
  absorption?: THREE.Vector3;
  tint?: THREE.Color;
  envIntensity?: number;
  refractionStrength?: number;
}

export interface BvhCrystalContext {
  envMapUniform: { value: THREE.Texture };
  sceneBgUniform: { value: THREE.Texture };
  hasSceneBgUniform: { value: number };
  resolutionUniform: { value: THREE.Vector2 };
  viewMatrixUniform: { value: THREE.Matrix4 };
  viewMatrixInverseUniform: { value: THREE.Matrix4 };
  projectionMatrixInverseUniform: { value: THREE.Matrix4 };
  setEnvMap(tex: THREE.Texture): void;
  setSceneBgTexture(tex: THREE.Texture | null): void;
  updateCamera(camera: THREE.Camera, width: number, height: number): void;
  createMaterialForGeometry(
    geometry: THREE.BufferGeometry,
    options?: BvhCrystalOptions
  ): THREE.ShaderMaterial;
  dispose(): void;
}

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;
  varying mat4 vModelMatrixInverse;
  varying mat3 vModelMat3;

  void main() {
    vModelMatrixInverse = inverse(modelMatrix);
    vModelMat3 = mat3(modelMatrix);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPosition = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  #define BVH_STACK_DEPTH 24
  precision highp float;
  precision highp int;
  precision highp isampler2D;
  precision highp usampler2D;

  ${BVHShaderGLSL.common_functions}
  ${BVHShaderGLSL.bvh_struct_definitions}
  ${BVHShaderGLSL.bvh_ray_functions}

  varying vec3 vWorldPosition;
  varying vec3 vWorldNormal;
  varying mat4 vModelMatrixInverse;
  varying mat3 vModelMat3;

  uniform BVH bvh;
  uniform sampler2D uEnvMap;
  uniform sampler2D uSceneBgTex;
  uniform float uHasSceneBg;
  uniform vec2 uResolution;
  uniform mat4 uViewMatrix;
  uniform mat4 uViewMatrixInverse;
  uniform mat4 uProjectionMatrixInverse;

  uniform float uIor;
  uniform int uBounces;
  uniform float uAberration;
  uniform vec3 uAbsorption;
  uniform vec3 uTint;
  uniform float uEnvIntensity;
  uniform float uRefractionStrength;

  const float PI = 3.14159265359;
  const float RECIPROCAL_PI = 0.31830988618;
  const float RECIPROCAL_PI2 = 0.15915494309;

  vec2 directionToEquirectUv(vec3 dir) {
    float u = atan(dir.z, dir.x) * RECIPROCAL_PI2 + 0.5;
    float v = asin(clamp(dir.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;
    return vec2(u, v);
  }

  // Clean, noise-free, color-pure jewelry studio equirectangular sampling
  vec3 sampleStudioEnv(vec3 dir, vec3 camDir) {
    vec2 uv = directionToEquirectUv(dir);
    vec2 smoothUv = directionToEquirectUv(camDir);
    vec3 col = textureGrad(uEnvMap, uv, dFdx(smoothUv), dFdy(smoothUv)).rgb * uEnvIntensity;
    // Soft highlight shoulder so razor reflections stay crisp without flat white clipping
    return col / (1.0 + col * 0.22);
  }

  struct TraceResult {
    vec3 dir;
    float pathLen;
    float tirCount;
  };

  TraceResult traceInternal(
    vec3 worldPos,
    vec3 rayDirWorld,
    vec3 normalWorld,
    float ior,
    mat4 invModel
  ) {
    vec3 rd = refract(rayDirWorld, normalWorld, 1.0 / ior);
    if (dot(rd, rd) < 0.0001) {
      rd = reflect(rayDirWorld, normalWorld);
    }
    // Tight epsilon suitable for thin 3mm crystal edges without skipping opposite walls
    vec3 ro = worldPos + rd * 0.00012;

    ro = (invModel * vec4(ro, 1.0)).xyz;
    rd = normalize((invModel * vec4(rd, 0.0)).xyz);

    float totalDist = 0.0;
    float tirCount = 0.0;

    for (int i = 0; i < 6; i++) {
      if (i >= uBounces) break;

      uvec4 faceIndices = uvec4(0u);
      vec3 faceNormal = vec3(0.0, 0.0, 1.0);
      vec3 barycoord = vec3(0.0);
      float side = 1.0;
      float dist = 0.0;

      bool hit = bvhIntersectFirstHit(bvh, ro, rd, faceIndices, faceNormal, barycoord, side, dist);
      if (!hit) {
        break;
      }

      totalDist += dist;
      vec3 hitPos = ro + rd * max(dist - 0.00012, 0.0);

      vec3 exitDir = refract(rd, faceNormal, ior);
      if (dot(exitDir, exitDir) > 0.0001) {
        rd = normalize(exitDir);
        break;
      }

      // Physical Total Internal Reflection (TIR) off the opposite crystal facet
      tirCount += 1.0;
      rd = normalize(reflect(rd, faceNormal));
      ro = hitPos + rd * 0.00025;
    }

    TraceResult res;
    res.dir = normalize(vModelMat3 * rd);
    res.pathLen = totalDist;
    res.tirCount = tirCount;
    return res;
  }

  vec3 sampleSeeThroughBackground(vec2 screenUv, vec3 viewDirWorld, vec3 exitDirWorld, float pathLen) {
    // Convert ray deflection (exitDir - viewDir) into camera-space UV offset for genuine Snell bending
    vec3 deltaView = mat3(uViewMatrix) * (exitDirWorld - viewDirWorld);
    float bendScale = uRefractionStrength * (0.45 + min(pathLen * 3.5, 1.2));
    vec2 baseOffset = deltaView.xy * bendScale;

    // Subtle physical quartz chromatic split on the transmitted background (zero tie-dye!)
    vec2 uvR = clamp(screenUv + baseOffset * 0.94, vec2(0.002), vec2(0.998));
    vec2 uvG = clamp(screenUv + baseOffset,        vec2(0.002), vec2(0.998));
    vec2 uvB = clamp(screenUv + baseOffset * 1.06, vec2(0.002), vec2(0.998));

    float r = texture2D(uSceneBgTex, uvR).r;
    float g = texture2D(uSceneBgTex, uvG).g;
    float b = texture2D(uSceneBgTex, uvB).b;
    return vec3(r, g, b);
  }

  void main() {
    vec2 screenUv = gl_FragCoord.xy / max(uResolution, vec2(1.0));
    vec4 ndc = vec4(screenUv * 2.0 - 1.0, 0.0, 1.0);
    vec3 camRayView = (uProjectionMatrixInverse * ndc).xyz;
    vec3 directionCamPerfect = normalize((uViewMatrixInverse * vec4(camRayView, 0.0)).xyz);

    vec3 viewDir = normalize(vWorldPosition - cameraPosition);
    vec3 N = normalize(vWorldNormal);
    if (dot(viewDir, N) > 0.0) {
      N = -N;
    }

    // Realistic optical quartz dispersion (subtle prism fire on steep angles, zero rainbow blotches!)
    float iorG = max(uIor, 1.02);
    float iorR = max(iorG * (1.0 - uAberration), 1.01);
    float iorB = iorG * (1.0 + uAberration * 1.2);

    TraceResult trG = traceInternal(vWorldPosition, viewDir, N, iorG, vModelMatrixInverse);
    TraceResult trR = traceInternal(vWorldPosition, viewDir, N, iorR, vModelMatrixInverse);
    TraceResult trB = traceInternal(vWorldPosition, viewDir, N, iorB, vModelMatrixInverse);

    // 1. Studio internal reflection & subtle prism fire along multi-bounce exit rays
    vec3 envR = sampleStudioEnv(trR.dir, directionCamPerfect);
    vec3 envG = sampleStudioEnv(trG.dir, directionCamPerfect);
    vec3 envB = sampleStudioEnv(trB.dir, directionCamPerfect);
    vec3 studioInternal = vec3(envR.r, envG.g, envB.b);

    // 2. Real see-through refraction of the live scene behind the crystal (starfield, golden rings, obsidian space)
    vec3 transmitted = studioInternal;
    if (uHasSceneBg > 0.5) {
      vec3 bgRefracted = sampleSeeThroughBackground(screenUv, viewDir, trG.dir, trG.pathLen);
      // Direct pass-through rays (tirCount == 0) are genuinely crystal-clear see-through;
      // multi-bounce TIR rays (tirCount >= 1) catch crisp internal studio brilliance & facet fire!
      float tirWeight = clamp(trG.tirCount * 0.58 + 0.24, 0.24, 0.92);
      // Combine live refracted background + internal crystal light caustics
      transmitted = mix(bgRefracted * 1.12 + studioInternal * 0.34, studioInternal * 1.08 + bgRefracted * 0.28, tirWeight);
    }

    // 3. Physical Beer-Lambert thickness absorption: thin edges stay water-clear white,
    //    thicker spine & octahedron hilt gently deepen into cool glacial ice-blue
    vec3 absorption = exp(-trG.pathLen * uAbsorption);
    vec3 refracted = transmitted * absorption * uTint;

    // 4. Pure dielectric Schlick Fresnel (F0 = 0.0456 for quartz — crystal glass, zero metal!)
    float f0 = pow((iorG - 1.0) / (iorG + 1.0), 2.0);
    float cosTheta = clamp(dot(-viewDir, N), 0.0, 1.0);
    float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);

    vec3 reflDir = reflect(viewDir, N);
    vec3 reflected = sampleStudioEnv(reflDir, directionCamPerfect);

    vec3 color = mix(refracted, reflected, fresnel);

    // 5. Crisp optical rim sheen & pinpoint diamond specular highlights on cut crystal facets
    float rim = pow(1.0 - cosTheta, 3.6);
    color += vec3(0.76, 0.91, 1.0) * rim * 0.32;

    vec3 keyDir1 = normalize(vec3(0.58, 0.62, 0.52));
    vec3 keyDir2 = normalize(vec3(-0.62, 0.38, 0.68));
    float spec1 = pow(max(dot(N, normalize(keyDir1 - viewDir)), 0.0), 380.0) * 1.85;
    float spec2 = pow(max(dot(N, normalize(keyDir2 - viewDir)), 0.0), 260.0) * 1.1;
    color += vec3(0.97, 0.99, 1.0) * (spec1 + spec2);

    gl_FragColor = vec4(color, 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Generates a 512x256 pure monochrome / glacial-ice high-contrast jewelry photography studio HDR dome:
 * - Zero outdoor trees, brown dirt, or muddy colors (eliminates rainbow/camo blotches completely!)
 * - Crisp narrow white softbox light strips separated by deep obsidian negative-fill zones so every
 *   crystal facet shows authentic diamond/quartz black-and-white optical brilliance.
 */
function createJewelryStudioHdrDome(): THREE.DataTexture {
  const width = 512;
  const height = 256;
  const data = new Float32Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = (v - 0.5) * Math.PI;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = (u - 0.5) * Math.PI * 2.0;
      const dx = cosPhi * Math.cos(theta);
      const dy = sinPhi;
      const dz = cosPhi * Math.sin(theta);

      // Deep cool-obsidian studio darkroom base (high contrast negative fill)
      let r = 0.018 + 0.032 * Math.max(0.0, dy);
      let g = 0.028 + 0.048 * Math.max(0.0, dy);
      let b = 0.048 + 0.072 * Math.max(0.0, dy);

      // 1. Primary razor-crisp vertical key softbox (pure daylight white)
      const keyStrip = Math.exp(-Math.pow((dx - 0.62) * 7.5, 2.0) - Math.pow((dz - 0.58) * 7.5, 2.0))
                     * (0.35 + 0.65 * Math.exp(-Math.pow((dy - 0.25) * 1.4, 2.0)));

      // 2. Opposing glacial-cyan rim softbox (-X / +Z)
      const rimCyan = Math.exp(-Math.pow((dx + 0.66) * 8.0, 2.0) - Math.pow((dz - 0.44) * 8.0, 2.0))
                    * (0.3 + 0.7 * Math.exp(-Math.pow((dy - 0.1) * 1.5, 2.0)));

      // 3. Overhead ring skylight for crisp upper-facet sparkle
      const zenithStrip = Math.exp(-Math.pow((dy - 0.90) * 6.5, 2.0));

      // 4. Crisp rear kicker strip (creates glowing internal crystal spine reflections)
      const rearKey = Math.exp(-Math.pow((dx + 0.18) * 7.0, 2.0) - Math.pow((dz + 0.88) * 6.5, 2.0));

      // 5. Delicate secondary specular accent (lower-right subtle silver bounce)
      const lowBounce = Math.exp(-Math.pow((dx - 0.48) * 6.0, 2.0) - Math.pow((dy + 0.52) * 5.5, 2.0));

      // 6. Fine crisp architectural studio grid rib for subtle facet parallax
      const thinRib = Math.pow(Math.max(0.0, Math.cos(theta * 3.0 + 0.4)), 48.0)
                    * Math.exp(-Math.pow(dy * 2.2, 2.0));

      r += keyStrip * 5.2 + rimCyan * 2.2 + zenithStrip * 3.2 + rearKey * 3.4 + lowBounce * 1.1 + thinRib * 1.4;
      g += keyStrip * 5.4 + rimCyan * 3.8 + zenithStrip * 3.5 + rearKey * 3.9 + lowBounce * 1.4 + thinRib * 1.65;
      b += keyStrip * 5.7 + rimCyan * 4.8 + zenithStrip * 3.9 + rearKey * 4.5 + lowBounce * 1.8 + thinRib * 1.95;

      const idx = (y * width + x) * 4;
      data[idx + 0] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function createDummyBlackTexture(): THREE.DataTexture {
  const data = new Uint8Array([0, 0, 0, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a shared GPU BVH 4-bounce raytraced optical crystal shader context combining:
 * - True multi-bounce BVH internal reflection (three-mesh-bvh)
 * - Real see-through screen-space background refraction (stars & rings bend cleanly through the blade!)
 * - Clean jewelry-studio HDR dome (zero outdoor mud/rainbow camo)
 * - Realistic optical quartz dispersion (0.0038) & Beer-Lambert path-length absorption
 */
export function createBvhCrystalContext(): BvhCrystalContext {
  const studioDome = createJewelryStudioHdrDome();
  const dummyBg = createDummyBlackTexture();
  const envMapUniform = { value: studioDome as THREE.Texture };
  const sceneBgUniform = { value: dummyBg as THREE.Texture };
  const hasSceneBgUniform = { value: 0.0 };
  const resolutionUniform = { value: new THREE.Vector2(1280, 720) };
  const viewMatrixUniform = { value: new THREE.Matrix4() };
  const viewMatrixInverseUniform = { value: new THREE.Matrix4() };
  const projectionMatrixInverseUniform = { value: new THREE.Matrix4() };

  const ownedBvhStructs: MeshBVHUniformStruct[] = [];
  const ownedMaterials: THREE.ShaderMaterial[] = [];

  function setEnvMap(tex: THREE.Texture): void {
    envMapUniform.value = tex;
  }

  function setSceneBgTexture(tex: THREE.Texture | null): void {
    if (tex) {
      sceneBgUniform.value = tex;
      hasSceneBgUniform.value = 1.0;
    } else {
      sceneBgUniform.value = dummyBg;
      hasSceneBgUniform.value = 0.0;
    }
  }

  function updateCamera(camera: THREE.Camera, width: number, height: number): void {
    resolutionUniform.value.set(Math.max(1, width), Math.max(1, height));
    viewMatrixUniform.value.copy(camera.matrixWorldInverse);
    viewMatrixInverseUniform.value.copy(camera.matrixWorld);
    projectionMatrixInverseUniform.value.copy(camera.projectionMatrixInverse);
  }

  function createMaterialForGeometry(
    geometry: THREE.BufferGeometry,
    options: BvhCrystalOptions = {}
  ): THREE.ShaderMaterial {
    const bvhClone = geometry.clone();
    const bvh = new MeshBVH(bvhClone);
    const bvhStruct = new MeshBVHUniformStruct();
    bvhStruct.updateFrom(bvh);
    bvhClone.dispose();
    ownedBvhStructs.push(bvhStruct);

    const mat = new THREE.ShaderMaterial({
      name: 'BvhRaytracedQuartzCrystal',
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        bvh: { value: bvhStruct },
        uEnvMap: envMapUniform,
        uSceneBgTex: sceneBgUniform,
        uHasSceneBg: hasSceneBgUniform,
        uResolution: resolutionUniform,
        uViewMatrix: viewMatrixUniform,
        uViewMatrixInverse: viewMatrixInverseUniform,
        uProjectionMatrixInverse: projectionMatrixInverseUniform,
        uIor: { value: options.ior ?? 1.544 },
        uBounces: { value: options.bounces ?? 4 },
        uAberration: { value: options.aberrationStrength ?? 0.0038 },
        uAbsorption: {
          value: options.absorption ? options.absorption.clone() : new THREE.Vector3(0.95, 0.28, 0.05),
        },
        uTint: { value: options.tint ? options.tint.clone() : new THREE.Color(0xf6fbff) },
        uEnvIntensity: { value: options.envIntensity ?? 1.05 },
        uRefractionStrength: { value: options.refractionStrength ?? 0.055 },
      },
      side: THREE.FrontSide,
      transparent: false,
      depthWrite: true,
      toneMapped: true,
    });
    ownedMaterials.push(mat);
    return mat;
  }

  function dispose(): void {
    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    for (const s of ownedBvhStructs) {
      s.dispose();
    }
    studioDome.dispose();
    dummyBg.dispose();
  }

  return {
    envMapUniform,
    sceneBgUniform,
    hasSceneBgUniform,
    resolutionUniform,
    viewMatrixUniform,
    viewMatrixInverseUniform,
    projectionMatrixInverseUniform,
    setEnvMap,
    setSceneBgTexture,
    updateCamera,
    createMaterialForGeometry,
    dispose,
  };
}
