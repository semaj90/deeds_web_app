// 5-Stage Temporal Anti-Aliasing Upsampling (TAAU) Resolve Compute Shader (v1)
//
// Pipeline:
//   1. Velocity dilation over 3x3 render-res reversed-Z depth neighborhood
//   2. 5-tap bicubic Catmull-Rom history reprojection
//   3. Karis-weighted YCoCg 3x3 neighborhood mean (mu) & std dev (sigma)
//   4. Adaptive variance clipping: gamma in [0.5 (fast motion), 2.0 (at rest)]
//   5. Jitter-distance + reactive-mask spatial-temporal blend -> historyCurr
//
// Uniform buffer layout (48 bytes, 16-byte aligned for WebGPU):
//   offset  0: renderSize   (f32 x 2)
//   offset  8: displaySize  (f32 x 2)
//   offset 16: jitterOffset (f32 x 2, in render pixels, [-0.5, 0.5])
//   offset 24: baseAlpha    (f32), motionScale (f32)
//   offset 32: gammaMin     (f32), gammaMax    (f32)
//   offset 40: reactiveClamp(f32), _pad        (f32)

struct TaauUniforms {
  renderSize: vec2<f32>,
  displaySize: vec2<f32>,
  jitterOffset: vec2<f32>,
  baseAlpha: f32,
  motionScale: f32,
  gammaMin: f32,
  gammaMax: f32,
  reactiveClamp: f32,
  _pad: f32,
};

@group(0) @binding(0) var<uniform> params: TaauUniforms;
@group(0) @binding(1) var colorCurrTex: texture_2d<f32>;
@group(0) @binding(2) var depthTex: texture_2d<f32>;      // reversed-Z: 1.0 = near, 0.0 = far
@group(0) @binding(3) var motionTex: texture_2d<f32>;     // prevUV - currUV (unjittered)
@group(0) @binding(4) var reactiveTex: texture_2d<f32>;   // r8unorm mask [0, 1]
@group(0) @binding(5) var historyPrevTex: texture_2d<f32>;
@group(0) @binding(6) var linearSampler: sampler;
@group(0) @binding(7) var historyCurrTex: texture_storage_2d<rgba16float, write>;

fn luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn karisWeight(c: vec3<f32>) -> f32 {
  return 1.0 / (1.0 + max(luma(c), 0.0));
}

fn rgbToYCoCg(rgb: vec3<f32>) -> vec3<f32> {
  let y  =  0.25 * rgb.r + 0.5 * rgb.g + 0.25 * rgb.b;
  let co =  0.5  * rgb.r               - 0.5  * rgb.b;
  let cg = -0.25 * rgb.r + 0.5 * rgb.g - 0.25 * rgb.b;
  return vec3<f32>(y, co, cg);
}

fn yCoCgToRgb(ycg: vec3<f32>) -> vec3<f32> {
  let t = ycg.x - ycg.z;
  return vec3<f32>(t + ycg.y, ycg.x + ycg.z, t - ycg.y);
}

fn loadColor(coord: vec2<i32>, maxCoord: vec2<i32>) -> vec3<f32> {
  return textureLoad(colorCurrTex, clamp(coord, vec2<i32>(0, 0), maxCoord), 0).rgb;
}

// Stage 1: 3x3 closest reversed-Z depth velocity dilation
fn dilateVelocity(renderCoord: vec2<i32>, maxCoord: vec2<i32>) -> vec2<f32> {
  var bestDepth = -1.0;
  var bestCoord = renderCoord;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      let c = clamp(renderCoord + vec2<i32>(dx, dy), vec2<i32>(0, 0), maxCoord);
      let d = textureLoad(depthTex, c, 0).r;
      if (d > bestDepth) {
        bestDepth = d;
        bestCoord = c;
      }
    }
  }
  return textureLoad(motionTex, bestCoord, 0).rg;
}

// Stage 2: 5-tap bicubic Catmull-Rom history reprojection (avoids bilinear low-pass blur)
fn sampleHistoryCatmullRom(uv: vec2<f32>, texSize: vec2<f32>) -> vec3<f32> {
  let samplePos = uv * texSize;
  let tc = floor(samplePos - 0.5) + 0.5;
  let f = samplePos - tc;
  let f2 = f * f;
  let f3 = f2 * f;

  let w0 = f2 - 0.5 * (f3 + f);
  let w1 = 1.5 * f3 - 2.5 * f2 + 1.0;
  let w3 = 0.5 * (f3 - f2);
  let w2 = 1.0 - w0 - w1 - w3;

  let w12 = w1 + w2;
  let offset12 = w2 / max(w12, vec2<f32>(1e-5, 1e-5));

  let invSize = 1.0 / texSize;
  let tc0 = (tc - 1.0) * invSize;
  let tc3 = (tc + 2.0) * invSize;
  let tc12 = (tc + offset12) * invSize;

  let c0 = textureSampleLevel(historyPrevTex, linearSampler, vec2<f32>(tc12.x, tc0.y), 0.0).rgb * (w12.x * w0.y);
  let c1 = textureSampleLevel(historyPrevTex, linearSampler, vec2<f32>(tc0.x, tc12.y), 0.0).rgb * (w0.x * w12.y);
  let c2 = textureSampleLevel(historyPrevTex, linearSampler, vec2<f32>(tc12.x, tc12.y), 0.0).rgb * (w12.x * w12.y);
  let c3 = textureSampleLevel(historyPrevTex, linearSampler, vec2<f32>(tc3.x, tc12.y), 0.0).rgb * (w3.x * w12.y);
  let c4 = textureSampleLevel(historyPrevTex, linearSampler, vec2<f32>(tc12.x, tc3.y), 0.0).rgb * (w12.x * w3.y);

  let wSum = (w12.x * w0.y) + (w0.x * w12.y) + (w12.x * w12.y) + (w3.x * w12.y) + (w12.x * w3.y);
  return max((c0 + c1 + c2 + c3 + c4) / max(wSum, 1e-5), vec3<f32>(0.0));
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let displayDims = vec2<i32>(params.displaySize);
  if (i32(gid.x) >= displayDims.x || i32(gid.y) >= displayDims.y) {
    return;
  }

  let uv = (vec2<f32>(gid.xy) + 0.5) / params.displaySize;
  let renderMax = vec2<i32>(params.renderSize) - vec2<i32>(1, 1);
  let renderPosF = uv * params.renderSize - 0.5 - params.jitterOffset;
  let renderCenter = clamp(vec2<i32>(round(renderPosF)), vec2<i32>(0, 0), renderMax);

  // Stage 1: Velocity dilation
  let mv = dilateVelocity(renderCenter, renderMax);
  let prevUv = uv + mv;
  let outOfBounds = prevUv.x < 0.0 || prevUv.x > 1.0 || prevUv.y < 0.0 || prevUv.y > 1.0;

  // Stage 2: Catmull-Rom history reprojection
  let histRgb = sampleHistoryCatmullRom(clamp(prevUv, vec2<f32>(0.0), vec2<f32>(1.0)), params.displaySize);

  // Stage 3: Karis-weighted YCoCg 3x3 neighborhood statistics
  var m1 = vec3<f32>(0.0);
  var m2 = vec3<f32>(0.0);
  var wSum = 0.0;
  var currWeighted = vec3<f32>(0.0);

  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      let c = loadColor(renderCenter + vec2<i32>(dx, dy), renderMax);
      let kw = karisWeight(c);
      let ycg = rgbToYCoCg(c);
      m1 = m1 + ycg * kw;
      m2 = m2 + ycg * ycg * kw;
      wSum = wSum + kw;
      if (dx == 0 && dy == 0) {
        currWeighted = ycg * kw;
      }
    }
  }
  let invW = 1.0 / max(wSum, 1e-5);
  let mu = m1 * invW;
  let variance = max(m2 * invW - mu * mu, vec3<f32>(0.0));
  let sigma = sqrt(variance);

  // Stage 4: Adaptive variance clipping (gamma tightens 2.0 -> 0.5 under fast motion)
  let motionPx = length(mv * params.displaySize);
  let motionT = clamp(motionPx * params.motionScale, 0.0, 1.0);
  let gamma = mix(params.gammaMax, params.gammaMin, motionT);
  let histYcg = rgbToYCoCg(histRgb);
  let clippedYcg = clamp(histYcg, mu - gamma * sigma, mu + gamma * sigma);
  let clippedRgb = max(yCoCgToRgb(clippedYcg), vec3<f32>(0.0));

  // Stage 5: Reactive mask + jitter-distance spatial-temporal blend
  let reactive = clamp(textureLoad(reactiveTex, renderCenter, 0).r, 0.0, params.reactiveClamp);
  let jitterDist = length(fract(renderPosF + 0.5) - 0.5);
  let jitterWeight = clamp(1.0 - jitterDist * 0.5, 0.5, 1.0);
  let currRgb = loadColor(renderCenter, renderMax);

  var alpha = clamp(params.baseAlpha * jitterWeight + reactive * (1.0 - params.baseAlpha), 0.0, 1.0);
  if (outOfBounds) {
    alpha = 1.0;
  }

  let blendedRgb = mix(clippedRgb, currRgb, alpha);
  textureStore(historyCurrTex, vec2<i32>(gid.xy), vec4<f32>(blendedRgb, 1.0));
}
