// Comic ink: outlines from depth, stepped colour, dots in half shade, hatching in the dark.
// Browser rewrite of the ideas in PureMetal "comic ink" (ci_ink.n64rsp).
// Copyright (c) 2026 PureMetal Labs, MIT License: third_party/puremetal-comic-ink/LICENSE
// Screen-space pass over a rendered scene. Demonstrative stylization only, never evidence.
precision highp float;

uniform sampler2D uColor;     // linear scene colour
uniform sampler2D uDepth;     // scene depth buffer
uniform float uNear;
uniform float uFar;
uniform float uFocal;         // lens in pixels: 0.5 * height / tan(fovY / 2)
uniform float uLineWidth;     // 1.0 thin, 2.0 heavy
uniform float uCreaseTan;     // ink where faces meet more sharply than atan(this); source uses 1.19
uniform float uSteps;         // flat colour steps
uniform vec2 uShade;          // x: below this is half shade (dots), y: below this is dark (hatching)
varying vec2 vUv;

// U = 1 / view distance, which changes evenly across a flat face.
float inverseW(vec2 uv) {
  float d = texture2D(uDepth, uv).x;
  return (uFar - d * (uFar - uNear)) / (uNear * uFar);
}

float edgeAlong(vec2 axis, float c) {
  float l = inverseW(vUv - axis);
  float r = inverseW(vUv + axis);
  float g1 = c - l;
  float g2 = r - c;
  float s = g2 - g1;
  // Step: one thing stands in front of another. Only the near side is inked.
  if (abs(s) * 16.0 > c && s * 16.0 < c) return 1.0;
  // Crease: angle between the faces to each side.
  float t1 = uFocal * g1 / (c * uLineWidth);
  float t2 = uFocal * g2 / (c * uLineWidth);
  return (abs(t2 - t1) > uCreaseTan * (1.0 + t1 * t2) && s * 16.0 < c) ? 1.0 : 0.0;
}

void main() {
  vec3 linear = texture2D(uColor, vUv).rgb;
  vec3 col = pow(max(linear, 0.0), vec3(1.0 / 2.2));
  float depth = texture2D(uDepth, vUv).x;
#ifdef COMIC_OVERLAY
  // Drawn over an already rendered scene: keep only the inked object, at its own depth.
  if (depth >= 1.0) discard;
  gl_FragDepth = depth;
#else
  if (depth >= 1.0) {
    gl_FragColor = vec4(col, 1.0);
    return;
  }
#endif
  vec2 texel = 1.0 / vec2(textureSize(uDepth, 0));
  float c = inverseW(vUv);
  float ink = max(
    edgeAlong(vec2(texel.x * uLineWidth, 0.0), c),
    edgeAlong(vec2(0.0, texel.y * uLineWidth), c)
  );

  float light = dot(col, vec3(0.299, 0.587, 0.114));
  float stepped = (floor(clamp(light, 0.0, 0.999) * uSteps) + 0.5) / uSteps;
  vec3 flatColor = clamp(col * (stepped / max(light, 0.02)), 0.0, 1.0);

  // Print pattern fixed to the screen, like dots on paper.
  vec2 p = floor(gl_FragCoord.xy);
  if (light < uShade.y) {
    if (mod(p.x + p.y, 4.0) < 1.0) flatColor *= 0.55;
  } else if (light < uShade.x) {
    if (mod(p.x, 4.0) < 2.0 && mod(p.y, 4.0) < 2.0) flatColor *= 0.72;
  }
  gl_FragColor = vec4(mix(flatColor, vec3(0.03, 0.02, 0.04), ink), 1.0);
}
