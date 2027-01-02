import * as THREE from 'three';

// Three.js ShaderMaterial: keep the source mesh vertex colors / PBR base colors as a palette.
// We use view-space normals and a view-space light vector to avoid mixing coordinate spaces.
export const RETRO_VERTEX_SHADER_GLSL = /* glsl */ `
  uniform float uVertexSnap;
  varying vec3 vNormalView;
  varying vec3 vPositionView;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 posView = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vPositionView = posView.xyz;
    vec4 clipPos = projectionMatrix * posView;
    // PS1-style clip-space vertex snapping (presentation only; source geometry stays untouched)
    if (uVertexSnap > 0.0 && clipPos.w > 0.0) {
      vec2 grid = vec2(uVertexSnap, uVertexSnap * 0.75);
      clipPos.xy = floor(clipPos.xy / clipPos.w * grid + 0.5) / grid * clipPos.w;
    }
    gl_Position = clipPos;
  }
`;

export const RETRO_FRAGMENT_SHADER_GLSL = /* glsl */ `
  precision highp float;
  uniform vec3 uBaseColor;
  uniform vec3 uLightView;
  uniform float uSteps;
  uniform float uSpecular;
  uniform float uSpecPower;
  uniform float uRim;
  uniform float uDither;
  uniform sampler2D uMap;
  uniform float uUseMap;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vPositionView;

  // Stable, cheap 4x4 ordered threshold, intended for the retro preset.
  float ordered4(vec2 pixel) {
    vec2 p = mod(floor(pixel), 4.0);
    float a = mod(p.x, 2.0);
    float b = floor(p.x / 2.0);
    float c = mod(p.y, 2.0);
    float d = floor(p.y / 2.0);
    return (8.0 * a + 4.0 * c + 2.0 * b + d) / 15.0;
  }

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 L = normalize(uLightView);
    vec3 V = normalize(-vPositionView);
    float diffuse = max(dot(N, L), 0.0);
    float threshold = (ordered4(gl_FragCoord.xy) - 0.5) * uDither;
    if (uSteps > 1.0) {
      diffuse = floor(clamp(diffuse + threshold, 0.0, 0.999) * uSteps) / (uSteps - 1.0);
    }
    float shade = 0.29 + 0.71 * clamp(diffuse, 0.0, 1.0);
    vec3 reflected = reflect(-L, N);
    float spec = pow(max(dot(reflected, V), 0.0), uSpecPower) * uSpecular;
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0) * uRim;
    vec3 base = uUseMap > 0.5 ? uBaseColor * texture2D(uMap, vUv).rgb : uBaseColor;
    vec3 color = base * shade + vec3(spec) + vec3(0.22, 0.62, 0.78) * fresnel;
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export const LOOKS = Object.freeze({
  n64: { steps: 3, specular: 0.02, specPower: 14, rim: 0.01, dither: 0.30, scale: 0.55, vertexSnap: 0, affine: 0.0 },
  ps1: { steps: 4, specular: 0.0, specPower: 1, rim: 0.0, dither: 0.35, scale: 0.5, vertexSnap: 160, affine: 1.0 },
  snes: { steps: 5, specular: 0.08, specPower: 16, rim: 0.05, dither: 0.20, scale: 0.5, vertexSnap: 0, affine: 0.0 },
  toy: { steps: 0, specular: 0.38, specPower: 22, rim: 0.16, dither: 0, scale: 1.0, vertexSnap: 0, affine: 0.0 },
  toon: { steps: 4, specular: 0.12, specPower: 30, rim: 0.38, dither: 0, scale: 1.0, vertexSnap: 0, affine: 0.0 },
});

export function makeRetroMaterial(sourceColor = new THREE.Color('#60e0bb'), map: THREE.Texture | null = null) {
  return new THREE.ShaderMaterial({
    vertexShader: RETRO_VERTEX_SHADER_GLSL,
    fragmentShader: RETRO_FRAGMENT_SHADER_GLSL,
    uniforms: {
      uBaseColor: { value: sourceColor.clone() },
      uLightView: { value: new THREE.Vector3(0.6, 0.8, 0.4).normalize() },
      uSteps: { value: 3 },
      uSpecular: { value: 0.02 },
      uSpecPower: { value: 14 },
      uRim: { value: 0.01 },
      uDither: { value: 0.3 },
      uVertexSnap: { value: 0 },
      uAffine: { value: 0.0 },
      uMap: { value: map },
      uUseMap: { value: map ? 1 : 0 },
    },
    toneMapped: true,
  });
}

// Compile each look's GL program once per renderer, before the first visible frame.
// Three.js caches programs by source + settings, so this warms the cache that every
// later material with the same look reuses. Renderer state is tracked in a WeakMap
// so tests and route remounts do not leak or double-compile.
const warmedLooks = new WeakMap<object, Set<string>>();

export async function warmRetroLook(
  renderer: THREE.WebGLRenderer | null | undefined,
  camera: THREE.Camera,
  look: keyof typeof LOOKS | string = 'n64'
): Promise<boolean> {
  if (!renderer || typeof renderer.compileAsync !== 'function') return false;
  const key = LOOKS[look] ? look : 'n64';
  let done = warmedLooks.get(renderer);
  if (!done) {
    done = new Set();
    warmedLooks.set(renderer, done);
  }
  if (done.has(key)) return false;
  const scene = new THREE.Scene();
  const probe = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), makeRetroMaterial());
  scene.add(probe);
  applyLook(scene, key);
  await renderer.compileAsync(scene, camera);
  probe.geometry.dispose();
  probe.material.dispose();
  done.add(key);
  return true;
}

/**
 * Screen pass for a look: draw the scene at `LOOKS[look].scale` into a nearest-filtered target,
 * then this quantizes it to 5 bits per channel (N64 RGBA16) with the ordered 4x4 threshold.
 */
export function makeRetroScreenMaterial(look: keyof typeof LOOKS = 'n64') {
  return new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uColor;
      uniform float uDither;
      uniform vec2 uSourceSize;
      varying vec2 vUv;
      float ordered4(vec2 pixel) {
        vec2 p = mod(floor(pixel), 4.0);
        return (8.0 * mod(p.x, 2.0) + 4.0 * mod(p.y, 2.0) + 2.0 * floor(p.x / 2.0) + floor(p.y / 2.0)) / 15.0;
      }
      void main() {
        gl_FragColor = vec4(texture2D(uColor, vUv).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        float threshold = (ordered4(vUv * uSourceSize) - 0.5) * uDither;
        gl_FragColor.rgb = floor(clamp(gl_FragColor.rgb + threshold / 8.0, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
      }
    `,
    uniforms: {
      uColor: { value: null },
      uDither: { value: LOOKS[look].dither },
      uSourceSize: { value: new THREE.Vector2(1, 1) },
    },
    depthTest: false,
    depthWrite: false,
    toneMapped: true,
  });
}

export function applyLookToMaterial(material, look) {
  const settings = LOOKS[look] ?? LOOKS.n64;
  const u = material?.uniforms;
  if (!u?.uSteps) return settings;
  u.uSteps.value = settings.steps;
  u.uSpecular.value = settings.specular;
  u.uSpecPower.value = settings.specPower;
  u.uRim.value = settings.rim;
  u.uDither.value = settings.dither;
  if (u.uVertexSnap) u.uVertexSnap.value = settings.vertexSnap;
  if (u.uAffine) u.uAffine.value = settings.affine;
  return settings;
}

export function applyLook(root, look) {
  const settings = LOOKS[look] ?? LOOKS.n64;
  root.traverse((object) => {
    if (object.isMesh) applyLookToMaterial(object.material, look);
  });
  return settings;
}

/**
 * Apply an on-event shader alignment (`atlas.crime-scene-model-packet/v1`) to a retro ShaderMaterial.
 * Strips the `retro-` prefix to select the base look, then applies bounded uniform overrides.
 */
export function applyShaderEventOverridesToMaterial(
  material: THREE.ShaderMaterial | null | undefined,
  alignment: {
    shaderId: string;
    uniforms?: {
      uSteps?: number;
      uDither?: number;
      uRim?: number;
      uSpecular?: number;
      uTintHex?: string;
    };
  }
) {
  const lookKey = alignment.shaderId.startsWith('retro-')
    ? alignment.shaderId.slice('retro-'.length)
    : alignment.shaderId;
  const settings = applyLookToMaterial(material, lookKey);
  const u = material?.uniforms;
  const overrides = alignment.uniforms;
  if (!u || !overrides) return settings;
  if (overrides.uSteps !== undefined && u.uSteps) u.uSteps.value = overrides.uSteps;
  if (overrides.uDither !== undefined && u.uDither) u.uDither.value = overrides.uDither;
  if (overrides.uRim !== undefined && u.uRim) u.uRim.value = overrides.uRim;
  if (overrides.uSpecular !== undefined && u.uSpecular) u.uSpecular.value = overrides.uSpecular;
  if (overrides.uTintHex && u.uBaseColor?.value?.set) u.uBaseColor.value.set(overrides.uTintHex);
  return settings;
}
