import * as THREE from 'three';

export interface SwordMaterialSet {
  crystal: THREE.MeshPhysicalMaterial;
  seamlessBlade: THREE.MeshPhysicalMaterial;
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

function createCleanPbrQuartzMaterial(name: string): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    // Clean glTF-exportable dielectric quartz (zero metalness, zero grainy bump noise)
    color: new THREE.Color(0xffffff),
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.0,
    roughness: 0.018,
    metalness: 0.0,
    transmission: 1.0,
    ior: 1.544,
    thickness: 0.45,
    attenuationColor: new THREE.Color(0x88cef8),
    attenuationDistance: 0.65,
    transparent: false,
    opacity: 1.0,
    clearcoat: 0.6,
    clearcoatRoughness: 0.015,
    envMapIntensity: 1.35,
    flatShading: true,
    side: THREE.FrontSide,
  });
  if ('dispersion' in mat) {
    (mat as THREE.MeshPhysicalMaterial & { dispersion: number }).dispersion = 1.8;
  }
  return mat;
}

/**
 * Creates the clean glTF-exportable PBR quartz material set + subtle bevel glint & seam-flash VFX.
 * Runtime rendering pairs meshes with `createBvhCrystalContext()` for true 4-bounce GPU raytraced
 * internal refraction & Cauchy RGB dispersion.
 */
export function createSwordMaterials(): SwordMaterialSet {
  const crystal = createCleanPbrQuartzMaterial('EtherealCrystalShard');
  const seamlessBlade = createCleanPbrQuartzMaterial('EtherealSeamlessBlade');

  const crystalEdge = new THREE.LineBasicMaterial({
    name: 'EtherealCrystalEdge',
    color: new THREE.Color(0xffffff),
    transparent: true,
    opacity: 0.055,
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
    crystalEdge,
    seamFlash,
    dispose(): void {
      crystal.dispose();
      seamlessBlade.dispose();
      crystalEdge.dispose();
      seamFlash.dispose();
    },
  };
}
