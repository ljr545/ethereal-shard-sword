import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const BASE_URL = import.meta.env?.BASE_URL ?? '/';

export interface StageContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  composer: EffectComposer;
  backgroundTexture: THREE.Texture;
  registerForegroundObject(obj: THREE.Object3D): void;
  onHdrEnvLoaded(cb: (hdrEquirect: THREE.Texture) => void): void;
  update(dt: number, disperseAmount?: number, flashIntensity?: number): void;
  resize(): void;
  dispose(): void;
}

/**
 * High-contrast dark obsidian + razor-sharp white/ice-cyan studio light strips for PMREM
 * so every cut crystal facet flashes brilliantly against deep refractive transparency.
 */
function createCrystalEnvScene(): { scene: THREE.Scene; dispose(): void } {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x010104);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];

  const addPanel = (
    w: number,
    h: number,
    colorHex: number,
    intensity: number,
    pos: [number, number, number],
    lookAt: [number, number, number] = [0, 0, 0]
  ) => {
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    envScene.add(mesh);
    disposableGeos.push(geo);
    disposableMats.push(mat);
  };

  // High-contrast jewelry photography studio: ultra-narrow razor-bright softbox strips + deep black negative fill
  addPanel(0.45, 16, 0xffffff, 14.0, [5.8, 3.8, 4.8]);
  addPanel(0.35, 16, 0xdff6ff, 11.5, [-6.4, 2.8, 4.2]);
  addPanel(8.0, 0.55, 0xffffff, 12.0, [0, 8.6, 2.2]);
  addPanel(0.6, 13, 0x7dd3fc, 7.5, [-4.8, -1.6, -6.2]);
  addPanel(0.55, 12, 0xfff3de, 6.2, [5.4, -1.2, -5.8]);
  addPanel(0.3, 13, 0xffffff, 10.5, [1.4, 1.2, -7.0]);
  // Explicit black negative-fill cards to carve deep dark refraction bands inside the crystal facets
  addPanel(4.5, 14, 0x000000, 1.0, [2.2, 0.0, 5.4]);
  addPanel(4.5, 14, 0x000000, 1.0, [-2.4, 0.0, 5.2]);
  addPanel(8.0, 3.0, 0x05070b, 1.0, [0, -8.2, 0]);

  return {
    scene: envScene,
    dispose(): void {
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
    },
  };
}

/**
 * High-contrast dark obsidian celestial backdrop with contrasting warm-violet cosmic mist,
 * crisp starfield, and razor-fine geometric light filaments behind the sword.
 * Because these contrasting dark/warm-silver patterns pass directly behind the pale-blue
 * crystal, optical refraction & prismatic dispersion visibly bend them through every facet!
 */
function createRefractionBackdrop(): {
  group: THREE.Group;
  update(t: number): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'EtherealBackdrop';

  const backdropGeo = new THREE.PlaneGeometry(18, 15);
  const backdropMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = rot * p * 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        p.x *= 1.2;

        // Pure luxury jet-black obsidian deep space (true dark linear values so ACES + sRGB stays crisp obsidian, never muddy brown!)
        vec3 col = vec3(0.0018, 0.0020, 0.0026);

        // Subtle charcoal-silver & whisper-faint champagne-gold cosmic stardust ribbon (zero purple, zero blue, zero brown soup)
        vec2 q = p * 1.55;
        float n1 = fbm(q + vec2(uTime * 0.016, -uTime * 0.012));
        float n2 = fbm(q * 1.8 - vec2(n1 * 0.9, uTime * 0.014));
        float diagBand = exp(-pow(p.x * 0.68 + p.y * 0.45 - 0.04, 2.0) * 5.2);

        vec3 obsidianSmoke = vec3(0.016, 0.016, 0.018);
        vec3 warmPlatinum  = vec3(0.042, 0.036, 0.026);
        vec3 champagneDust = vec3(0.16, 0.13, 0.085);

        col += obsidianSmoke * n2 * diagBand * 1.1;
        col += warmPlatinum * pow(n1, 2.2) * diagBand * 0.85;
        col += champagneDust * pow(max(0.0, n1 * n2 - 0.22), 2.5) * diagBand * 1.4;

        // Delicate fine starlight filaments (crisp & subtle, never thick wavy bands)
        float stripeWave = sin((p.x * 8.4 + p.y * 4.8) + n1 * 1.8);
        float fineFilament = pow(max(0.0, 1.0 - abs(stripeWave)), 58.0) * exp(-dot(p, p) * 1.45);
        col += vec3(0.76, 0.80, 0.86) * fineFilament * 0.09;

        // Deep obsidian studio backdrop gradient (rich dark contrast, never washed-out grey)
        float coreHalo = exp(-dot(p * vec2(1.55, 0.88), p * vec2(1.55, 0.88)) * 2.6);
        col += vec3(0.013, 0.016, 0.022) * coreHalo * 0.85;

        // Crisp multi-scale distant starfield (pure starlight white + subtle warm pale-gold pinpoints)
        vec2 starGrid1 = floor(vUv * vec2(155.0, 130.0));
        vec2 starLocal1 = fract(vUv * vec2(155.0, 130.0)) - 0.5;
        float rnd1 = hash21(starGrid1);
        if (rnd1 > 0.974) {
          float twinkle = 0.55 + 0.45 * sin(uTime * (2.0 + rnd1 * 5.0) + rnd1 * 62.8);
          float d = length(starLocal1);
          float s = smoothstep(0.19, 0.01, d) * twinkle;
          vec3 starCol = mix(vec3(0.95, 0.96, 0.98), vec3(1.0, 0.90, 0.72), step(0.72, fract(rnd1 * 17.3)));
          col += starCol * s * 0.95;
        }

        vec2 starGrid2 = floor(vUv * vec2(66.0, 56.0));
        vec2 starLocal2 = fract(vUv * vec2(66.0, 56.0)) - 0.5;
        float rnd2 = hash21(starGrid2 + 19.3);
        if (rnd2 > 0.986) {
          float tw2 = 0.65 + 0.35 * sin(uTime * 1.8 + rnd2 * 40.0);
          float d2 = length(starLocal2);
          float core2 = smoothstep(0.17, 0.01, d2);
          float cross2 = exp(-abs(starLocal2.x) * 30.0) * exp(-abs(starLocal2.y) * 7.5)
                       + exp(-abs(starLocal2.y) * 30.0) * exp(-abs(starLocal2.x) * 7.5);
          vec3 brightStar = mix(vec3(0.98, 0.99, 1.0), vec3(1.0, 0.91, 0.74), fract(rnd2 * 29.1));
          col += brightStar * (core2 + cross2 * 0.28) * tw2 * 0.92;
        }

        // Deep obsidian outer vignette
        float vig = 1.0 - smoothstep(0.55, 1.55, length(p));
        col *= 0.45 + 0.55 * vig;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: false,
  });

  const backdropMesh = new THREE.Mesh(backdropGeo, backdropMat);
  backdropMesh.position.set(0, 0, -5.2);
  group.add(backdropMesh);

  // Subtle physical translucent obsidian-crystal constellation rings floating far behind the sword
  // so rotating the camera creates genuine 3D parallax bending right through the crystal blade!
  const ringGeos: THREE.BufferGeometry[] = [];
  const ringMats: THREE.Material[] = [];

  const addBackRing = (radius: number, tube: number, colorHex: number, opacity: number, posZ: number, rotX: number, rotY: number) => {
    const geo = new THREE.TorusGeometry(radius, tube, 12, 128);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, -0.05, posZ);
    mesh.rotation.set(rotX, rotY, 0);
    group.add(mesh);
    ringGeos.push(geo);
    ringMats.push(mat);
    return mesh;
  };

  const ring1 = addBackRing(2.55, 0.0055, 0xe8cfa0, 0.26, -2.6, 0.42, -0.3);
  const ring2 = addBackRing(1.92, 0.0045, 0xd4c7b4, 0.18, -2.9, -0.55, 0.48);

  return {
    group,
    update(t: number): void {
      backdropMat.uniforms.uTime.value = t;
      ring1.rotation.z = t * 0.06;
      ring2.rotation.z = -t * 0.085;
    },
    dispose(): void {
      backdropGeo.dispose();
      backdropMat.dispose();
      ringGeos.forEach((g) => g.dispose());
      ringMats.forEach((m) => m.dispose());
    },
  };
}

/**
 * Multi-layer reactive ethereal particle VFX:
 * 1. Rising swirling pale-blue spirit motes hugging the sword (expanding smoothly with dispersal)
 * 2. Sparkling diamond-glint ice-dust orbiting inside the dispersed crystal nebula
 * 3. Radial snap-assemble shockwave spark burst triggered by `flashIntensity`
 */
function createEtherealParticles(): {
  group: THREE.Group;
  update(t: number, disperse: number, flash: number): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'EtherealParticleVFX';

  // --- Layer 1: Rising Swirling Spirit Motes (460 particles) ---
  const spiritCount = 460;
  const spiritSeeds = new Float32Array(spiritCount * 4); // (angle, radius, heightOffset, speed)
  const spiritDummyPos = new Float32Array(spiritCount * 3);
  for (let i = 0; i < spiritCount; i++) {
    spiritSeeds[i * 4 + 0] = Math.random() * Math.PI * 2;
    spiritSeeds[i * 4 + 1] = 0.22 + Math.pow(Math.random(), 1.35) * 1.15;
    spiritSeeds[i * 4 + 2] = Math.random(); // normalized vertical phase [0..1]
    spiritSeeds[i * 4 + 3] = 0.45 + Math.random() * 0.95;
  }

  const spiritGeo = new THREE.BufferGeometry();
  spiritGeo.setAttribute('position', new THREE.BufferAttribute(spiritDummyPos, 3));
  spiritGeo.setAttribute('aSeed', new THREE.BufferAttribute(spiritSeeds, 4));

  const spiritMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDisperse: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime;
      uniform float uDisperse;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying float vMix;

      void main() {
        float baseAngle = aSeed.x;
        float baseRadius = aSeed.y;
        float yPhase = fract(aSeed.z + uTime * (0.045 + aSeed.w * 0.045));
        float speed = aSeed.w;

        // Vertical span covering the entire sword height [-2.35, +2.35]
        float y = mix(-2.45, 2.45, yPhase);
        // Tight ribbon aura when assembled, blooming outward into wide spiral nebula when dispersed
        float radius = baseRadius * mix(0.68, 2.05, uDisperse) + sin(uTime * speed + baseAngle) * 0.08;
        float angle = baseAngle + uTime * (0.28 + speed * 0.24) + yPhase * 2.2;

        vec3 pos = vec3(cos(angle) * radius, y, sin(angle) * radius);
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPos;

        float twinkle = 0.45 + 0.55 * sin(uTime * (3.2 + speed * 4.5) + baseAngle * 7.0);
        float edgeFade = smoothstep(0.0, 0.16, yPhase) * smoothstep(1.0, 0.80, yPhase);
        vAlpha = edgeFade * twinkle * mix(0.62, 0.92, uDisperse);
        vMix = fract(baseAngle * 3.17);

        float size = (10.0 + speed * 14.0) * twinkle * uPixelRatio;
        gl_PointSize = clamp(size / max(1.2, -mvPos.z), 1.5, 18.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying float vMix;

      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;

        // Crisp four-point star sparkle + soft icy halo
        float core = exp(-d * 10.5);
        float star = exp(-abs(uv.x) * 18.0) * exp(-abs(uv.y) * 5.0)
                   + exp(-abs(uv.y) * 18.0) * exp(-abs(uv.x) * 5.0);
        float glow = clamp(core + star * 0.35 + exp(-d * 4.2) * 0.35, 0.0, 1.4);

        vec3 iceWhite = vec3(0.92, 0.98, 1.0);
        vec3 paleBlue = vec3(0.42, 0.84, 1.0);
        vec3 col = mix(paleBlue, iceWhite, clamp(core + vMix * 0.35, 0.0, 1.0));

        gl_FragColor = vec4(col * 1.15, glow * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const spiritPoints = new THREE.Points(spiritGeo, spiritMat);
  spiritPoints.frustumCulled = false;
  group.add(spiritPoints);

  // --- Layer 2: Ambient Deep-Space Twinkling Dust & Crystal Glints (240 particles) ---
  const dustCount = 240;
  const dustPos = new Float32Array(dustCount * 3);
  const dustPhase = new Float32Array(dustCount);
  for (let i = 0; i < dustCount; i++) {
    const r = 1.8 + Math.random() * 6.0;
    const theta = Math.random() * Math.PI * 2;
    dustPos[i * 3 + 0] = Math.cos(theta) * r;
    dustPos[i * 3 + 1] = (Math.random() - 0.5) * 7.2;
    dustPos[i * 3 + 2] = Math.sin(theta) * r - 0.8;
    dustPhase[i] = Math.random() * Math.PI * 2;
  }

  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dustPhase, 1));

  const dustMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying float vWarm;

      void main() {
        vec3 p = position;
        p.y += sin(uTime * 0.45 + aPhase) * 0.14;
        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPos;

        float tw = 0.35 + 0.65 * sin(uTime * 2.2 + aPhase * 5.0);
        vAlpha = 0.42 * tw;
        vWarm = step(0.75, fract(aPhase * 2.3));
        gl_PointSize = clamp((10.0 + tw * 8.0) * uPixelRatio / max(1.5, -mvPos.z), 1.2, 12.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;
      varying float vWarm;

      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float g = exp(-d * 6.5);
        vec3 col = mix(vec3(0.68, 0.90, 1.0), vec3(1.0, 0.90, 0.78), vWarm);
        gl_FragColor = vec4(col, g * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  // --- Layer 3: Snap-Assemble Energy Burst Sparks (160 radial sparks) ---
  const burstCount = 160;
  const burstSeeds = new Float32Array(burstCount * 4); // (originY, angle, speed, sizeSeed)
  const burstDummy = new Float32Array(burstCount * 3);
  for (let i = 0; i < burstCount; i++) {
    burstSeeds[i * 4 + 0] = -0.65 + Math.random() * 2.75; // along blade length
    burstSeeds[i * 4 + 1] = Math.random() * Math.PI * 2;
    burstSeeds[i * 4 + 2] = 0.55 + Math.random() * 1.45;
    burstSeeds[i * 4 + 3] = 0.6 + Math.random() * 0.9;
  }

  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(burstDummy, 3));
  burstGeo.setAttribute('aSeed', new THREE.BufferAttribute(burstSeeds, 4));

  const burstMat = new THREE.ShaderMaterial({
    uniforms: {
      uFlash: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uFlash;
      uniform float uPixelRatio;
      varying float vAlpha;

      void main() {
        // As uFlash decays from 1.0 -> 0.0, progress goes 0.0 -> 1.0, expanding sparks outward
        float progress = 1.0 - clamp(uFlash, 0.0, 1.0);
        float radius = (0.04 + progress * 1.25 * aSeed.z);
        float angle = aSeed.y;
        vec3 pos = vec3(
          cos(angle) * radius,
          aSeed.x + (progress * 0.25 * (aSeed.w - 0.8)),
          sin(angle) * radius
        );
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        gl_Position = projectionMatrix * mvPos;

        vAlpha = smoothstep(0.0, 0.12, uFlash) * pow(uFlash, 0.85);
        gl_PointSize = clamp(20.0 * aSeed.w * uFlash * uPixelRatio / max(1.2, -mvPos.z), 0.0, 22.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlpha;

      void main() {
        if (vAlpha <= 0.01) discard;
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv);
        if (d > 0.5) discard;
        float core = exp(-d * 9.0);
        vec3 col = mix(vec3(0.45, 0.86, 1.0), vec3(1.0, 1.0, 1.0), core);
        gl_FragColor = vec4(col * 1.6, core * vAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const burstPoints = new THREE.Points(burstGeo, burstMat);
  burstPoints.frustumCulled = false;
  group.add(burstPoints);

  return {
    group,
    update(t: number, disperse: number, flash: number): void {
      spiritMat.uniforms.uTime.value = t;
      spiritMat.uniforms.uDisperse.value = disperse;
      dustMat.uniforms.uTime.value = t;
      dustPoints.rotation.y = t * 0.022;
      burstMat.uniforms.uFlash.value = flash;
      burstPoints.visible = flash > 0.01;
    },
    dispose(): void {
      spiritGeo.dispose();
      spiritMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      burstGeo.dispose();
      burstMat.dispose();
    },
  };
}

export function createStage(container: HTMLElement): StageContext {
  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x040302);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
  camera.position.set(1.38, 0.05, 7.15);

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(width, height);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  container.appendChild(renderer.domElement);

  // High-contrast studio PMREM immediately, then asynchronously upgrade to real 2K alpine HDRI
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envBuilder = createCrystalEnvScene();
  let envRenderTarget: THREE.WebGLRenderTarget = pmrem.fromScene(envBuilder.scene, 0.012);
  envBuilder.dispose();
  scene.environment = envRenderTarget.texture;
  scene.environmentIntensity = 1.18;

  let disposed = false;
  let loadedHdrEquirect: THREE.DataTexture | null = null;
  const hdrCallbacks: Array<(tex: THREE.Texture) => void> = [];

  const rgbeLoader = new RGBELoader();
  rgbeLoader.load(
    `${BASE_URL}hdri/snowy_hillside_2k.hdr`,
    (hdrTex) => {
      if (disposed) {
        hdrTex.dispose();
        return;
      }
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      hdrTex.magFilter = THREE.LinearFilter;
      hdrTex.minFilter = THREE.LinearMipmapLinearFilter;
      hdrTex.generateMipmaps = true;
      hdrTex.needsUpdate = true;
      loadedHdrEquirect = hdrTex;

      const nextEnv = pmrem.fromEquirectangular(hdrTex);
      const prevEnv = envRenderTarget;
      envRenderTarget = nextEnv;
      scene.environment = envRenderTarget.texture;
      scene.environmentIntensity = 1.2;
      prevEnv.dispose();

      for (const cb of hdrCallbacks) {
        cb(hdrTex);
      }
    },
    undefined,
    () => {
      // Keep procedural high-contrast jewelry studio PMREM if HDRI is unavailable
    }
  );

  // High-contrast dark obsidian + warm-violet cosmic refraction backdrop
  const backdrop = createRefractionBackdrop();
  scene.add(backdrop.group);

  // Crisp studio crystal lighting rig
  const ambient = new THREE.AmbientLight(0x9be7ff, 0.32);
  scene.add(ambient);

  const keyLight = new THREE.DirectionalLight(0xffffff, 3.0);
  keyLight.position.set(3.4, 5.0, 4.4);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x56ccf2, 2.6);
  rimLight.position.set(-4.2, 2.4, -3.2);
  scene.add(rimLight);

  const warmAccent = new THREE.DirectionalLight(0xfde68a, 0.55);
  warmAccent.position.set(2.4, -3.5, -4.0);
  scene.add(warmAccent);

  // Ethereal inner point light near the floating gap
  const gapGlowLight = new THREE.PointLight(0x7dd3fc, 2.2, 6.2, 1.5);
  gapGlowLight.position.set(0.22, -0.72, 0.9);
  scene.add(gapGlowLight);

  // OrbitControls with smooth inertia
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 2.0;
  controls.maxDistance = 12.5;
  controls.target.set(0.1, -0.24, 0);
  controls.update();

  // Screen-space background render target for genuine see-through refraction behind the crystal sword
  const dprInit = renderer.getPixelRatio();
  const bgRenderTarget = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(width * dprInit)),
    Math.max(1, Math.floor(height * dprInit)),
    {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: THREE.HalfFloatType,
      depthBuffer: true,
    }
  );
  const foregroundObjects: THREE.Object3D[] = [];

  function registerForegroundObject(obj: THREE.Object3D): void {
    if (!foregroundObjects.includes(obj)) {
      foregroundObjects.push(obj);
    }
  }

  // Tightened high-threshold Bloom so ONLY razor-sharp HDR crystal fire glints sparkle (zero milky haze)
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.22, 0.35, 1.15);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);

  // 3-layer reactive ethereal particle VFX
  const particles = createEtherealParticles();
  scene.add(particles.group);

  let elapsed = 0;

  function update(dt: number, disperseAmount = 0, flashIntensity = 0): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
    elapsed += safeDt;

    backdrop.update(elapsed);
    backdrop.group.quaternion.copy(camera.quaternion);

    particles.update(elapsed, disperseAmount, flashIntensity);
    gapGlowLight.intensity = 2.0 + Math.sin(elapsed * 1.9) * 0.35 + flashIntensity * 2.5;

    controls.update();

    // Pass 1: Capture clean live background (obsidian starfield + golden rings + particles) without the sword
    const savedVis = foregroundObjects.map((o) => o.visible);
    for (const o of foregroundObjects) o.visible = false;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(bgRenderTarget);
    renderer.render(scene, camera);
    renderer.setRenderTarget(prevTarget);
    for (let i = 0; i < foregroundObjects.length; i++) {
      foregroundObjects[i].visible = savedVis[i];
    }

    // Pass 2: Final scene with genuinely transparent, BVH-refractive crystal sword + Bloom
    composer.render();
  }

  function resize(): void {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    if (w <= 0 || h <= 0) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    const dpr = renderer.getPixelRatio();
    bgRenderTarget.setSize(Math.max(1, Math.floor(w * dpr)), Math.max(1, Math.floor(h * dpr)));
    composer.setSize(w, h);
    bloomPass.resolution.set(w, h);
  }

  function onHdrEnvLoaded(cb: (hdrEquirect: THREE.Texture) => void): void {
    if (loadedHdrEquirect) {
      cb(loadedHdrEquirect);
    } else {
      hdrCallbacks.push(cb);
    }
  }

  function dispose(): void {
    disposed = true;
    loadedHdrEquirect?.dispose();
    bgRenderTarget.dispose();
    controls.dispose();
    backdrop.dispose();
    particles.dispose();
    envRenderTarget.dispose();
    pmrem.dispose();
    composer.dispose();
    renderer.dispose();
    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
  }

  return {
    scene,
    camera,
    renderer,
    controls,
    composer,
    backgroundTexture: bgRenderTarget.texture,
    registerForegroundObject,
    onHdrEnvLoaded,
    update,
    resize,
    dispose,
  };
}
