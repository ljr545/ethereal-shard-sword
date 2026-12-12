import * as THREE from 'three';
import { BVHShaderGLSL, MeshBVH, MeshBVHUniformStruct } from 'three-mesh-bvh';

export interface BvhCrystalOptions {
  ior?: number;
  bounces?: number;
  aberrationStrength?: number;
  absorption?: THREE.Vector3;
  tint?: THREE.Color;
  envIntensity?: number;
}

export interface BvhCrystalContext {
  envMapUniform: { value: THREE.Texture };
  resolutionUniform: { value: THREE.Vector2 };
  viewMatrixInverseUniform: { value: THREE.Matrix4 };
  projectionMatrixInverseUniform: { value: THREE.Matrix4 };
  setEnvMap(tex: THREE.Texture): void;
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
  uniform vec2 uResolution;
  uniform mat4 uViewMatrixInverse;
  uniform mat4 uProjectionMatrixInverse;

  uniform float uIor;
  uniform int uBounces;
  uniform float uAberration;
  uniform vec3 uAbsorption;
  uniform vec3 uTint;
  uniform float uEnvIntensity;

  const float PI = 3.14159265359;
  const float RECIPROCAL_PI = 0.31830988618;
  const float RECIPROCAL_PI2 = 0.15915494309;

  vec2 directionToEquirectUv(vec3 dir) {
    float u = atan(dir.z, dir.x) * RECIPROCAL_PI2 + 0.5;
    float v = asin(clamp(dir.y, -1.0, 1.0)) * RECIPROCAL_PI + 0.5;
    return vec2(u, v);
  }

  // Smooth, noise-free high-contrast jewelry studio sampling of the equirectangular HDRI
  vec3 sampleCrystalEnv(vec3 dir, vec3 camDir) {
    vec2 uv = directionToEquirectUv(dir);
    vec2 smoothUv = directionToEquirectUv(camDir);
    vec3 raw = textureGrad(uEnvMap, uv, dFdx(smoothUv), dFdy(smoothUv)).rgb;

    // Preserve razor-bright HDR specular peaks while carving crisp dark studio contrast
    // with soft highlight shoulder so broad crystal faces never clip flat white
    float lum = dot(raw, vec3(0.2126, 0.7152, 0.0722));
    float contrastGain = smoothstep(0.16, 1.30, lum) * 1.15 + 0.18;
    vec3 graded = raw * contrastGain * uEnvIntensity;
    graded = graded / (1.0 + graded * 0.22);

    // Subtle dark-studio vertical negative-fill bands for diamond/quartz internal facet contrast
    float studioBaffle = 0.36 + 0.64 * smoothstep(-0.28, 0.45, dir.y);
    float stripAccent = pow(max(0.0, 1.0 - abs(dir.x * 0.85 - dir.z * 0.52)), 26.0) * 1.15
                      + pow(max(0.0, 1.0 - abs(dir.x * 0.72 + dir.z * 0.69)), 32.0) * 0.85;

    return graded * studioBaffle + vec3(0.92, 0.97, 1.0) * stripAccent * (0.28 + 0.72 * smoothstep(-0.3, 0.6, dir.y));
  }

  struct TraceResult {
    vec3 dir;
    float pathLen;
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
    vec3 ro = worldPos + rd * 0.0004;

    // Transform ray into object local space for exact BVH traversal
    ro = (invModel * vec4(ro, 1.0)).xyz;
    rd = normalize((invModel * vec4(rd, 0.0)).xyz);

    float totalDist = 0.0;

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
      vec3 hitPos = ro + rd * max(dist - 0.00035, 0.0);

      // Attempt refraction back out into air (n1 = ior, n2 = 1.0)
      vec3 exitDir = refract(rd, faceNormal, ior);
      if (dot(exitDir, exitDir) > 0.0001) {
        rd = normalize(exitDir);
        break;
      }

      // Physical Total Internal Reflection (TIR) off the opposite crystal facet!
      rd = normalize(reflect(rd, faceNormal));
      ro = hitPos + rd * 0.001;
    }

    TraceResult res;
    res.dir = normalize(vModelMat3 * rd);
    res.pathLen = totalDist;
    return res;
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

    // 3-channel Cauchy RGB multi-bounce BVH internal ray tracing (true prism dispersion)
    float iorG = max(uIor, 1.02);
    float iorR = max(iorG * (1.0 - uAberration), 1.01);
    float iorB = iorG * (1.0 + uAberration * 1.25);

    TraceResult trG = traceInternal(vWorldPosition, viewDir, N, iorG, vModelMatrixInverse);
    TraceResult trR = traceInternal(vWorldPosition, viewDir, N, iorR, vModelMatrixInverse);
    TraceResult trB = traceInternal(vWorldPosition, viewDir, N, iorB, vModelMatrixInverse);

    vec3 envR = sampleCrystalEnv(trR.dir, directionCamPerfect);
    vec3 envG = sampleCrystalEnv(trG.dir, directionCamPerfect);
    vec3 envB = sampleCrystalEnv(trB.dir, directionCamPerfect);

    // Physical Beer-Lambert thickness absorption along the actual internal ray path length
    vec3 transmittance = exp(-trG.pathLen * uAbsorption);
    vec3 refracted = vec3(envR.r, envG.g, envB.b) * transmittance * uTint;

    // Pure dielectric Schlick Fresnel (F0 = ((n-1)/(n+1))^2 ~ 0.0456 for quartz — zero metal look!)
    float f0 = pow((iorG - 1.0) / (iorG + 1.0), 2.0);
    float cosTheta = clamp(dot(-viewDir, N), 0.0, 1.0);
    float fresnel = f0 + (1.0 - f0) * pow(1.0 - cosTheta, 5.0);

    vec3 reflDir = reflect(viewDir, N);
    vec3 reflected = sampleCrystalEnv(reflDir, directionCamPerfect);

    vec3 color = mix(refracted, reflected, fresnel);

    // Crisp dual pinpoint studio specular glints on cut crystal facets
    vec3 keyDir1 = normalize(vec3(0.56, 0.64, 0.52));
    vec3 keyDir2 = normalize(vec3(-0.62, 0.42, 0.66));
    float spec1 = pow(max(dot(N, normalize(keyDir1 - viewDir)), 0.0), 320.0) * 1.65;
    float spec2 = pow(max(dot(N, normalize(keyDir2 - viewDir)), 0.0), 220.0) * 0.95;
    color += vec3(0.97, 0.99, 1.0) * (spec1 + spec2);

    gl_FragColor = vec4(color, 1.0);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Generates a 100% smooth, noise-free high-contrast jewelry studio equirectangular HDR texture
 * used immediately before the 2K alpine HDRI finishes loading (and as clean fallback in tests).
 */
function createSmoothStudioFallbackEnv(): THREE.DataTexture {
  const width = 256;
  const height = 128;
  const data = new Float32Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = (v - 0.5) * Math.PI; // -pi/2 .. +pi/2
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = (u - 0.5) * Math.PI * 2.0;
      const dx = cosPhi * Math.cos(theta);
      const dy = sinPhi;
      const dz = cosPhi * Math.sin(theta);

      // Deep luxury studio backdrop with crisp smooth softbox light strips
      let r = 0.025 + 0.03 * Math.max(0, dy);
      let g = 0.038 + 0.045 * Math.max(0, dy);
      let b = 0.065 + 0.06 * Math.max(0, dy);

      // Key vertical softbox (+X/+Z)
      const strip1 = Math.exp(-Math.pow((dx - 0.62) * 5.2, 2.0) - Math.pow((dz - 0.58) * 5.2, 2.0));
      // Cool ice-blue rim softbox (-X/+Z)
      const strip2 = Math.exp(-Math.pow((dx + 0.68) * 5.5, 2.0) - Math.pow((dz - 0.45) * 5.5, 2.0));
      // Overhead skylight band
      const topBar = Math.exp(-Math.pow((dy - 0.88) * 4.5, 2.0));
      // Back kicker strip
      const backBar = Math.exp(-Math.pow((dx - 0.12) * 6.0, 2.0) - Math.pow((dz + 0.85) * 5.0, 2.0));

      r += strip1 * 4.6 + strip2 * 2.1 + topBar * 3.0 + backBar * 2.6;
      g += strip1 * 4.8 + strip2 * 3.4 + topBar * 3.2 + backBar * 2.9;
      b += strip1 * 5.0 + strip2 * 4.2 + topBar * 3.5 + backBar * 3.4;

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

/**
 * Creates a shared GPU BVH multi-bounce raytraced optical crystal shader context
 * inspired by `pmndrs/drei` `MeshRefractionMaterial` (`N8python/diamonds`) + `three-mesh-bvh`.
 */
export function createBvhCrystalContext(): BvhCrystalContext {
  const fallbackEnv = createSmoothStudioFallbackEnv();
  const envMapUniform = { value: fallbackEnv as THREE.Texture };
  const resolutionUniform = { value: new THREE.Vector2(1280, 720) };
  const viewMatrixInverseUniform = { value: new THREE.Matrix4() };
  const projectionMatrixInverseUniform = { value: new THREE.Matrix4() };

  const ownedBvhStructs: MeshBVHUniformStruct[] = [];
  const ownedMaterials: THREE.ShaderMaterial[] = [];

  function setEnvMap(tex: THREE.Texture): void {
    envMapUniform.value = tex;
  }

  function updateCamera(camera: THREE.Camera, width: number, height: number): void {
    resolutionUniform.value.set(Math.max(1, width), Math.max(1, height));
    viewMatrixInverseUniform.value.copy(camera.matrixWorld);
    projectionMatrixInverseUniform.value.copy(camera.projectionMatrixInverse);
  }

  function createMaterialForGeometry(
    geometry: THREE.BufferGeometry,
    options: BvhCrystalOptions = {}
  ): THREE.ShaderMaterial {
    // Build BVH on a disposable clone so the caller's original non-indexed BufferGeometry is never mutated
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
        uResolution: resolutionUniform,
        uViewMatrixInverse: viewMatrixInverseUniform,
        uProjectionMatrixInverse: projectionMatrixInverseUniform,
        uIor: { value: options.ior ?? 1.544 },
        uBounces: { value: options.bounces ?? 4 },
        uAberration: { value: options.aberrationStrength ?? 0.018 },
        uAbsorption: {
          value: options.absorption ? options.absorption.clone() : new THREE.Vector3(1.45, 0.42, 0.08),
        },
        uTint: { value: options.tint ? options.tint.clone() : new THREE.Color(0xf6fbff) },
        uEnvIntensity: { value: options.envIntensity ?? 1.28 },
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
    fallbackEnv.dispose();
  }

  return {
    envMapUniform,
    resolutionUniform,
    viewMatrixInverseUniform,
    projectionMatrixInverseUniform,
    setEnvMap,
    updateCamera,
    createMaterialForGeometry,
    dispose,
  };
}
