// Shader sources and the CPU reference for the lab's test pattern. No GPU or DOM needed.
// Look values are owned by retro-shader.ts LOOKS; nothing here repeats them.
import { LOOKS } from '$lib/courtroom/n64/retro-shader.js';

export type ShaderId = 'dither' | 'posterize';

export const SHADERS: Record<ShaderId, { label: string; look: keyof typeof LOOKS }> = {
	dither: { label: 'Ordered dither (N64)', look: 'n64' },
	posterize: { label: 'Posterize (toon)', look: 'toon' }
};

export const SHADER_IDS = Object.keys(SHADERS) as ShaderId[];

export function lookFor(shader: ShaderId): { steps: number; dither: number } {
	return LOOKS[SHADERS[shader].look];
}

export const RAW_VERTEX = `#version 300 es
in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const GLSL_BODY = `uniform vec2 uRes;
uniform float uTime;
uniform float uSteps;
uniform float uDither;
float bayer(vec2 p) {
  vec2 q = mod(floor(p), 4.0);
  float a = mod(q.x, 2.0);
  float b = floor(q.x / 2.0);
  float c = mod(q.y, 2.0);
  float d = floor(q.y / 2.0);
  return (8.0 * a + 4.0 * c + 2.0 * b + d) / 15.0;
}
vec3 shade(vec2 frag) {
  vec2 uv = frag / uRes;
  vec3 col = vec3(uv, 0.5 + 0.5 * sin(uTime));
  float thr = (bayer(frag) - 0.5) * uDither;
  if (uSteps > 1.0) col = floor(clamp(col + thr, 0.0, 0.999) * uSteps) / (uSteps - 1.0);
  return col;
}`;

// Raw WebGL2 and PlayCanvas compile this as written.
export const RAW_FRAGMENT = `#version 300 es
precision highp float;
out vec4 outColor;
${GLSL_BODY}
void main() { outColor = vec4(shade(gl_FragCoord.xy), 1.0); }`;

// Babylon adds its own #version and rewrites gl_FragColor.
export const BABYLON_FRAGMENT = `precision highp float;
${GLSL_BODY}
void main() { gl_FragColor = vec4(shade(gl_FragCoord.xy), 1.0); }`;

export const WGSL = `struct Uniforms { res: vec2f, time: f32, steps: f32, dither: f32 };
@group(0) @binding(0) var<uniform> u: Uniforms;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}

fn bayer(p: vec2f) -> f32 {
  let q = floor(p) % vec2f(4.0);
  let a = q.x % 2.0;
  let b = floor(q.x / 2.0);
  let c = q.y % 2.0;
  let d = floor(q.y / 2.0);
  return (8.0 * a + 4.0 * c + 2.0 * b + d) / 15.0;
}

@fragment
fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  // WebGPU's origin is top-left; flip so the pattern matches gl_FragCoord.
  let frag = vec2f(pos.x, u.res.y - pos.y);
  var col = vec3f(frag / u.res, 0.5 + 0.5 * sin(u.time));
  let thr = (bayer(frag) - 0.5) * u.dither;
  if (u.steps > 1.0) {
    col = floor(clamp(col + vec3f(thr), vec3f(0.0), vec3f(0.999)) * u.steps) / (u.steps - 1.0);
  }
  return vec4f(col, 1.0);
}`;

/** CPU version of the same pattern, writing top-down RGBA rows as ImageData expects. */
export function shadePixels(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	time: number,
	steps: number,
	dither: number
): void {
	const blue = 0.5 + 0.5 * Math.sin(time);
	const quantize = (v: number, thr: number) =>
		steps > 1
			? (Math.floor(Math.min(Math.max(v + thr, 0), 0.999) * steps) / (steps - 1)) * 255
			: v * 255;
	let i = 0;
	for (let row = 0; row < height; row++) {
		const y = height - row - 0.5; // bottom-left origin, pixel centre
		const qy = Math.floor(y) % 4;
		for (let col = 0; col < width; col++) {
			const x = col + 0.5;
			const qx = col % 4;
			const bayer = (8 * (qx % 2) + 4 * (qy % 2) + 2 * (qx >> 1) + (qy >> 1)) / 15;
			const thr = (bayer - 0.5) * dither;
			data[i++] = quantize(x / width, thr);
			data[i++] = quantize(y / height, thr);
			data[i++] = quantize(blue, thr);
			data[i++] = 255;
		}
	}
}
