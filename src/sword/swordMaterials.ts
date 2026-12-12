import * as THREE from 'three';

export interface SwordMaterialSet {
  crystal: THREE.MeshPhysicalMaterial;
  seamlessBlade: THREE.MeshPhysicalMaterial;
  crystalBackTIR: THREE.MeshPhysicalMaterial;
  crystalEdge: THREE.LineBasicMaterial;
  seamFlash: THREE.ShaderMaterial;
  dispose(): void;
}

const SEAM_FLASH_VERTEX_SHADER = /* glsl */ `
  varying float vY;
  void main() {
    vY = position.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SEAM_FLASH_FRAGMENT_SHADER = /* glsl */ `
  uniform float uFlash;
  uniform float uTime;
  uniform vec3 uColorCore;
  uniform vec3 uColorGlow;
  varying float vY;

  void main() {
    float flash = clamp(uFlash, 0.0, 1.0);
    if (flash <= 0.001) {
      discard;
    }

    // Subtle vertical energy shimmer sweeping down the blade fracture lattice
    float shimmer = 0.78 + 0.22 * sin(vY * 7.5 - uTime * 11.0);
    float pulse = pow(flash, 0.75);
    vec3 color = mix(uColorGlow, uColorCore, clamp(pulse * shimmer, 0.0, 1.0));
    float intensity = (1.5 + 1.3 * pulse) * shimmer;

    gl_FragColor = vec4(color * intensity, flash * shimmer);
  }
`;

function hash2D(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Generates deterministic, seamless micro-crystal polish textures (pure typed-array DataTextures,
 * zero DOM/Canvas dependency so unit tests run cleanly in jsdom):
 * - normalMap: subtle natural quartz growth striations & micro-cleavage ripples
 * - roughnessMap: fine facet-polish variation [0.012 .. 0.058] instead of uniform CG plastic
 */
export function createQuartzMicroTextures(): {
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  dispose(): void;
} {
  const size = 128;
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * 8.0;
      const v = (y / size) * 8.0;
      // Anisotropic diagonal quartz growth striations + fine crystalline grain
      const striation = Math.sin((u * 2.4 + v * 0.65) * Math.PI) * 0.35;
      const f1 = valueNoise2D(u * 2.0, v * 2.0) * 0.45;
      const f2 = valueNoise2D(u * 5.0 + 13.7, v * 5.0 + 7.1) * 0.25;
      const cleavage = Math.abs(valueNoise2D(u * 3.2 - v * 1.8, v * 3.2 + u * 1.4) - 0.5) * 0.3;
      heights[y * size + x] = striation + f1 + f2 + cleavage;
    }
  }

  const normalData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const strength = 0.9;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + nz * nz);

      const idx = (y * size + x) * 4;
      normalData[idx + 0] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;

      // Subtle micro-roughness in [0.012 .. 0.058] -> byte [3 .. 15]
      const h = heights[y * size + x];
      const roughByte = Math.max(3, Math.min(18, Math.round((0.015 + Math.abs(h - 0.45) * 0.045) * 255)));
      roughData[idx + 0] = roughByte;
      roughData[idx + 1] = roughByte;
      roughData[idx + 2] = roughByte;
      roughData[idx + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.needsUpdate = true;

  return {
    normalMap,
    roughnessMap,
    dispose(): void {
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

function createIceCrystalMaterial(
  name: string,
  micro: { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture }
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    // Pure colorless optical quartz surface: zero fake self-glow; ice-blue tint emerges
    // purely from Beer-Lambert physical thickness attenuation
    color: new THREE.Color(0xffffff),
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
    roughness: 1.0,
    roughnessMap: micro.roughnessMap,
    normalMap: micro.normalMap,
    normalScale: new THREE.Vector2(0.055, 0.055),
    metalness: 0.0,
    // Physical quartz refraction (IOR 1.544) + Beer-Lambert volume absorption + subtle prism fire
    transmission: 1.0,
    ior: 1.544,
    thickness: 0.46,
    attenuationColor: new THREE.Color(0x88cef8),
    attenuationDistance: 0.58,
    transparent: false,
    opacity: 1.0,
    reflectivity: 1.0,
    specularIntensity: 1.15,
    specularColor: new THREE.Color(0xffffff),
    clearcoat: 1.0,
    clearcoatRoughness: 0.012,
    iridescence: 0.08,
    iridescenceIOR: 1.38,
    envMapIntensity: 2.15,
    flatShading: true,
    side: THREE.FrontSide,
  });
  if ('dispersion' in mat) {
    (mat as THREE.MeshPhysicalMaterial & { dispersion: number }).dispersion = 2.1;
  }
  return mat;
}

/**
 * Companion BackSide material simulating Total Internal Reflection (TIR) off rear crystal facets:
 * gives real optical depth, dark internal shadow zones, and crisp back-facet specular flashes
 * that single-pass FrontSide WebGL transmission cannot produce alone.
 */
function createBackTIRMaterial(
  micro: { normalMap: THREE.DataTexture; roughnessMap: THREE.DataTexture }
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    name: 'CrystalInternalBackTIR',
    color: new THREE.Color(0x091624),
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
    roughness: 0.035,
    normalMap: micro.normalMap,
    normalScale: new THREE.Vector2(0.07, 0.07),
    metalness: 0.14,
    ior: 1.544,
    reflectivity: 1.0,
    specularIntensity: 1.4,
    specularColor: new THREE.Color(0xe6f6ff),
    envMapIntensity: 3.1,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    flatShading: true,
    side: THREE.BackSide,
  });
}

/**
 * Creates the photorealistic optical quartz PBR material set:
 * - Pure colorless FrontSide physical transmission with Beer-Lambert absorption & micro-polish maps
 * - BackSide Total Internal Reflection (TIR) companion layer for realistic dark/bright facet contrast
 * - Ultra-subtle specular bevel edge gleam (no glowing CAD wireframe)
 * - Pulsing seam-flash ShaderMaterial for snap-assemble moments
 */
export function createSwordMaterials(): SwordMaterialSet {
  const micro = createQuartzMicroTextures();
  const crystal = createIceCrystalMaterial('EtherealCrystalShard', micro);
  const seamlessBlade = createIceCrystalMaterial('EtherealSeamlessBlade', micro);
  const crystalBackTIR = createBackTIRMaterial(micro);

  const crystalEdge = new THREE.LineBasicMaterial({
    name: 'EtherealCrystalEdge',
    color: new THREE.Color(0xffffff),
    transparent: true,
    opacity: 0.085,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const seamFlash = new THREE.ShaderMaterial({
    name: 'EtherealSeamFlash',
    uniforms: {
      uFlash: { value: 0 },
      uTime: { value: 0 },
      uColorCore: { value: new THREE.Color(0xf0fdff) },
      uColorGlow: { value: new THREE.Color(0x7dd3fc) },
    },
    vertexShader: SEAM_FLASH_VERTEX_SHADER,
    fragmentShader: SEAM_FLASH_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
  });

  return {
    crystal,
    seamlessBlade,
    crystalBackTIR,
    crystalEdge,
    seamFlash,
    dispose(): void {
      crystal.dispose();
      seamlessBlade.dispose();
      crystalBackTIR.dispose();
      crystalEdge.dispose();
      seamFlash.dispose();
      micro.dispose();
    },
  };
}
