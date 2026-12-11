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

function createIceCrystalMaterial(name: string): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    name,
    // Near-colorless optical quartz crystal so transparency is genuinely see-through
    // while angled facets & thick cores shimmer pale ice-blue
    color: new THREE.Color(0xc8eeff),
    emissive: new THREE.Color(0x56ccf2),
    emissiveIntensity: 0.12,
    roughness: 0.015,
    metalness: 0.0,
    // High-clarity quartz refraction + chromatic prism dispersion with radiant pale ice-blue crystal glow
    transmission: 0.95,
    ior: 1.62,
    thickness: 1.4,
    attenuationColor: new THREE.Color(0x7dd3fc),
    attenuationDistance: 2.5,
    transparent: false,
    opacity: 1.0,
    reflectivity: 1.0,
    specularIntensity: 1.5,
    specularColor: new THREE.Color(0xffffff),
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    iridescence: 0.55,
    iridescenceIOR: 1.35,
    envMapIntensity: 2.9,
    flatShading: true,
    side: THREE.FrontSide,
  });
  // Enable chromatic prism dispersion supported by modern Three.js MeshPhysicalMaterial
  if ('dispersion' in mat) {
    (mat as THREE.MeshPhysicalMaterial & { dispersion: number }).dispersion = 3.5;
  }
  return mat;
}

/**
 * Creates the ethereal pale-blue translucent optical crystal PBR material set
 * (glTF KHR_materials_transmission compatible), delicate cut-crystal edge gleam,
 * and the pulsing seam-flash ShaderMaterial.
 */
export function createSwordMaterials(): SwordMaterialSet {
  const crystal = createIceCrystalMaterial('EtherealCrystalShard');
  const seamlessBlade = createIceCrystalMaterial('EtherealSeamlessBlade');

  const crystalEdge = new THREE.LineBasicMaterial({
    name: 'EtherealCrystalEdge',
    color: new THREE.Color(0xe6faff),
    transparent: true,
    opacity: 0.44,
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
