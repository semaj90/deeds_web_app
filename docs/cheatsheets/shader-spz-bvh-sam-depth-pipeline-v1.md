# Shader, SPZ and BVH Cheatsheets and the SAM → Depth Anything → Mesh → BVH → SPZ Pipeline (v1)

Repo pins checked 2026-12-31: `three@0.186.1`, `@types/three@0.186.0`. TSL and WebGPU APIs move between releases, so check
TSL names against the installed `three` before copying them. Items marked **(verify)** were not run in this repo.

## 1. The pipeline end to end

```text
video frame (PNG, exact pts)
  → YOLOX-Nano boxes (proposals only)                        python/atlas_yolox_nano_v1.py
  → SAM 2 mask (box + positive/negative points; video tracker) models/sam2/sam2.1_hiera_tiny.pt
  → Depth Anything V2 Small, float32 relative depth           python/atlas_depth_anything_v1.py
  → masked relief mesh (cut triangles at depth jumps)         python/atlas_spatial/masked_relief_glb_v1.py
  → BVH (TLAS over per-mesh BVH; refit per frame)             src/lib/splat/spatial-bvh-manager-v1.ts
  → Three.js scene (WebGL2 or WebGPU)                         src/lib/components/evidence/DepthReliefViewer.svelte
  → optional SPZ (Gaussian splats)                            src/lib/splat/spz-serializer.ts
```

| Stage | Input → output | Math / rule | Failure mode to check |
| --- | --- | --- | --- |
| Frame decode | MP4 → RGB PNG | Keep `pts` per frame. PNG is lossless over the decoded pixels, but it cannot restore detail the H.264 source already lost. | Uniform playback of a few stills changes timing. Store timestamps in the manifest. |
| YOLOX | RGB → boxes | Detector confidence is not mask quality. | Misses (frame 5.04 s returned `[]`) and partial boxes (0.83 s head and arm only). |
| SAM 2 | box + points → binary mask | Positive points inside the subject, negative points outside. The video predictor propagates masks; fill gaps with flow. | Score is self-reported. Review sheet, not ground truth. |
| Depth Anything V2 | RGB → float32 map | **Relative inverse depth (disparity-like): bigger means nearer, no metric scale.** Normalize inside the mask with percentiles, for example `z = clip((d - p1)/(p99 - p1), 0, 1)`. | Not metric. Never treat as metres. Single view has no back or sides. |
| Mesh | mask + depth → vertices | Pixel grid, `x = (u - w/2)·2/w`, `y = -(v - h/2)·2/w`, `z = s·z_norm`. Drop a triangle if any edge's normalized depth jump `> τ` (we use `0.08`). | A stretched "curtain" triangle across a depth cliff. |
| BVH | meshes → TLAS | Axis-aligned boxes. Moving objects refit (grow/shrink boxes), they do not rebuild. | Refit degrades quality if motion is large. Rebuild occasionally. |
| SPZ | Gaussians → bytes | See section 5. | Colour scale and quaternion packing mistakes. |

**PII filler variant.** `build_pii_filler_relief_glb` reads only mask and depth. The texture is a flat 4×4 grey PNG, so no source
RGB is embedded (`sourceRgbEmbedded: false`). Keep the cover mask as a separate PNG. Never project the redacted person's RGB onto
a replacement model.

## 2. Three.js scene cheatsheet

```ts
import * as THREE from 'three';
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100); // or OrthographicCamera for 1:1 screen-space overlays
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setSize(w, h, false);
renderer.setAnimationLoop(() => renderer.render(scene, camera));
```

| Need | Use |
| --- | --- |
| Load GLB | `new GLTFLoader().parseAsync(arrayBuffer, '')` (`three/examples/jsm/loaders/GLTFLoader.js`) |
| Screen-space overlay | `OrthographicCamera(-w/2, w/2, h/2, -h/2)`; place at `(x − w/2, h/2 − y)` |
| Pick | `raycaster.setFromCamera(ndc, camera)`, `ndc = (2x/w − 1, 1 − 2y/h)`; call `bvh.raycast(raycaster)` |
| Dispose | geometries, materials, textures, then `renderer.dispose()` and `forceContextLoss()` |
| Transparent cover | render the plate underneath, the avatar on top, depth as a `destination-out` mask |

## 3. Shader cheatsheets

### 3.1 WebGL2 (GLSL ES 3.00)

```glsl
#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uTime;
out vec4 outColor;
void main() {
  vec3 c = texture(uTex, vUv).rgb;
  outColor = vec4(c, 1.0);
}
```

- Three: `new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms })`.
- WebGL2 has no compute shaders. Use render-to-texture (ping-pong) or transform feedback.
- Texture limits: `gl.getParameter(gl.MAX_TEXTURE_SIZE)`. Float render targets need `EXT_color_buffer_float`.
- `highp` is not guaranteed in fragment shaders on every device. Query `gl.getShaderPrecisionFormat`.

### 3.2 WebGPU (WGSL)

```wgsl
struct U { time: f32, size: vec2<f32> };
@group(0) @binding(0) var<uniform> u : U;
@group(0) @binding(1) var samp : sampler;
@group(0) @binding(2) var tex  : texture_2d<f32>;

@fragment fn fs(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
  return textureSample(tex, samp, uv);
}

@compute @workgroup_size(8, 8, 1)
fn cs(@builtin(global_invocation_id) id: vec3<u32>) { /* one thread per pixel */ }
```

- Uniform buffers need 16-byte alignment rules (`vec3<f32>` aligns to 16). Pad explicitly.
- Dispatch `ceil(w/8) × ceil(h/8)`. Guard `if (id.x >= w || id.y >= h) { return; }`.
- `textureSample` is fragment-only. In compute use `textureLoad` or `textureSampleLevel`.
- Read-back is async (`mapAsync`). Do not block on it.

### 3.3 Three.js TSL (Three Shading Language) **(core exports verified in `three@0.186.1`: `Fn`, `uv`, `texture`, `time`, `vec3`, `float`, `mix`, `smoothstep`, `sin`, `positionLocal`, `normalLocal`, `uniform`)**

```ts
import * as THREE from 'three/webgpu';
import { Fn, uv, texture, time, vec3, float, mix, smoothstep, sin } from 'three/tsl';

const renderer = new THREE.WebGPURenderer({ antialias: true }); // falls back to a WebGL2 backend when WebGPU is unavailable
await renderer.init();

const mat = new THREE.MeshStandardNodeMaterial();
mat.colorNode = Fn(() => {
  const t = texture(myTexture, uv());
  const pulse = sin(time.mul(2.0)).mul(0.5).add(0.5);
  return mix(t.rgb, vec3(1.0, 0.8, 0.4), smoothstep(0.6, 1.0, pulse));
})();
```

- One node graph compiles to WGSL (WebGPU) or GLSL (WebGL2 backend). Write it once.
- Vertex displacement: `mat.positionNode = positionLocal.add(normalLocal.mul(height))`.
- Debug with `renderer.debug` and by logging the generated source **(verify API)**.
- Keep a plain `ShaderMaterial` fallback if TSL breaks on an upgrade.

### 3.4 Pick the target

| Task | Best fit |
| --- | --- |
| Works everywhere today | WebGL2 `ShaderMaterial` |
| Compute (depth smoothing, flow, culling) | WebGPU compute or TSL compute **(verify)** |
| Same look on both | TSL |
| Reproducible forensic output | Server-side CPU or FFmpeg, with receipts |

## 4. BVH cheatsheet

| Idea | Rule of thumb |
| --- | --- |
| Node | AABB (min, max) plus children or a triangle range |
| Build | Split on the longest axis at the median or by SAH. `O(n log n)` |
| Ray test | Slab method: `t0 = (min − o)/d`, `t1 = (max − o)/d`, hit if `max(tmin) ≤ min(tmax)` |
| Query cost | About `O(log n)` boxes plus a few triangles |
| Dynamic objects | **Refit** (update boxes bottom-up) each frame; rebuild when quality drops |
| Two levels | TLAS over instances, a BVH per mesh. Moving an instance only updates the TLAS |
| Our API | `SpatialBvhManagerV1.build(root)`, `.refit()`, `.raycast(raycaster)` sorted by distance, `.dispose()` |
| Privacy flag | Carry `piiRedacted` or `maskId` on the leaf or instance so picking can skip or replace a redacted region |

## 5. SPZ cheatsheet (this repo's `serializeSpz`)

- 32-byte header: magic `0x5053474e` (`NGSP`, little-endian), version `4`, point count, `shDegree` `0`, `fractionalBits` (default `12`), flags.
- Table of contents, then five streams back to back: positions, alphas, colours, scales, rotations. The whole payload is zstd-compressed.
- Positions: 24-bit fixed point. `q = round(x · 2^fractionalBits)`, so the default resolution is `1/4096` unit.
- Colours: SH DC term, `byte = clamp(round(255 · (0.5 + 0.15 · dc)))`, inverse `dc = (byte/255 − 0.5)/0.15`. `SH_C0 = 0.28209479177387814`.
- Rotations: unit quaternion, **smallest-three** packing in 4 bytes. Drop the largest-magnitude component, store the other three, and recover the fourth as `sqrt(1 − a² − b² − c²)`. The sign is fixed by flipping `q` so the dropped component is positive.
- A 2.5D relief can become splats with `create2DDepthReliefGaussianCloud`. It is still single view, with no back or sides.
- Untested here: LichtFeld GUI rendering, training and SPZ export (the binary only answered `--version`).

## 6. Review of the math in the N64 pack (MIT, PureMetal Labs)

I ran the float reference `oc_sea.py` (copied to `.tmp/review/n64-math-review-v1/`, licence kept beside it) and checked the other
two demos' claims with small numerical tests. I did **not** run the RSP microcode, so the 16-bit fixed-point paths and the
emulator timings are the pack's claims, not mine.

| Claim | Check | Result |
| --- | --- | --- |
| Ocean: waves from Phillips spectrum, `P(k) ∝ exp(−1/(kL)²)/k⁴·|k̂·ŵ|^p` | Read `oc_sea.py` | Matches Tessendorf's form, with a small-wave damping `exp(−(kℓ)²)` and an upwind/downwind factor added |
| Real heights from a complex spectrum | `h·e^{−iωt} + conj(h(−k))·e^{+iωt}`, then `ifft2` | Imaginary part is ~`1.4e-16` of the real part at three times. Correct Hermitian synthesis |
| Dispersion `ω = √(g·k)` (deep water) | Read code | Correct. Lowest wave `k = 0.0785`, `ω = 0.878` rad/s. Waves do not drift because phase is computed from absolute time |
| Calibration (height σ 0.8, chop slope σ 0.18) | Evaluated both seas | `0.8000` and `0.1800`, exactly as claimed |
| 16-bit headroom for heights (`HEIGHT = 8192`) | Max `\|height·8192\|` | `22,613` of `32,767`, about 31% spare at the highest wind |
| Slope from spectrum (`i·k`) | Compared with central differences | Correlation `0.99837` (the gap is finite-difference error on short waves) |
| Reflections: a whole row marches together | Fit `1/z` over floor pixels of a pinhole camera | Affine in screen `(x, y)` with residual `1.8e-16`, row step constant, `x` term `≈ 0`. Holds for a level floor and a camera with no roll |
| Shadow maps: lookup is "three sums and one reciprocal" | Random light matrix, random pixels | Light-space `(u, v) = (a·(x,y,1,1/z))/(c·(x,y,1,1/z))`: max error `8.5e-14`. Correct for a perspective light, and a divide is still needed |

**Cautions when reusing the ideas**
- The Phillips spectrum needs a seeded RNG and a fixed `N`. The pack's `N = 64` tiles every `80` units (long sea) and `10` units (chop). Visible repetition is expected.
- `SCALE = 1/8` and `HEIGHT = 8192` exist to keep three inverse FFT stages inside `int16`. In float (WebGL2, WebGPU) drop them.
- Screen-space reflections only mirror what is already on screen. Anything off screen or hidden shows nothing, and thin geometry can cause misses. Fade by angle and by distance from the screen edge, as the demo does.
- Shadow-map softening by averaging a 4×4 pattern, with neighbours rejected when depth differs by about 10%, avoids blur across silhouettes. Keep a depth bias, or you get acne or peter-panning.
- `Ocean.cat` in the zip is a Windows catalogue signature, not an asset.

## 7. Where this lives in the repo

| Topic | Owner |
| --- | --- |
| Masked relief + PII filler `.glb`, LOD, N64 TLUT | `python/atlas_spatial/masked_relief_glb_v1.py` |
| CI4 textures, 4 KiB TMEM, TLUT | `sveltekit-frontend/src/lib/spatial/procedural-material-bank-v1.ts` |
| Texture and shader search | `src/routes/api/reconstruction/catalog-search/+server.ts` |
| Privacy avatar viewer | `GeminiPrivacyAvatarView.svelte`, `privacy-avatar-three-v1.ts` |
| BVH and SPZ | `src/lib/splat/spatial-bvh-manager-v1.ts`, `spz-serializer.ts` |
