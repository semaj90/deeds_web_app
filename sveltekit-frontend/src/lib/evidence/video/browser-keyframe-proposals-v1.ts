/**
 * Browser-only, opt-in, low-memory video frame shortlisting for local videos/WebRTC.
 * No network, model calls, case persistence or automatic evidence promotion.
 * A perceptual dHash is NOT a cryptographic hash of the source video.
 */
export const BROWSER_VIDEO_PROPOSAL_SCHEMA_V1 = 'atlas.browser-video-keyframe-proposals.v1' as const;
export type VisionProposalModelV1 = 'YOLOX' | 'SAM2' | 'DEPTH_ANYTHING' | 'VLM' | 'OPENCV_JS';

export interface BrowserFrameSampleV1 {
  frameIndex: number;
  timestampMs: number;
  /** 9 rows x 8 comparisons = 72 grayscale samples per frame, 9 columns x 8 rows. */
  gray9x8: Uint8Array;
}
export interface BrowserFrameProposalV1 {
  frameIndex: number;
  timestampMs: number;
  dhashHex: string;
  hammingFromPrevious: number;
  reason: 'FIRST' | 'SCENE_CHANGE' | 'PERIODIC';
  analysis: readonly VisionModelOutputV1[];
}
export interface VisionModelOutputV1 {
  provider: VisionProposalModelV1;
  modelRevision: string;
  sampleDhashHex: string;
  labels: readonly string[];
  scores: readonly number[];
  /** Always advisory: needs an independently verified source reference and review. */
  status: 'PROPOSED';
}
export interface BrowserKeyframePlanInputV1 {
  sourceRef: string;
  /** Optional digest supplied by the owning source uploader; not verified by browser sampling. */
  sourceSha256?: string;
  frames: readonly BrowserFrameSampleV1[];
  maxKeyframes?: number;
  minGapMs?: number;
  periodicFallbackMs?: number;
  sceneCutHamming?: number;
}

function assertInteger(n: number, label: string, minimum = 0): void {
  if (!Number.isSafeInteger(n) || n < minimum) throw new Error(`${label}_INVALID`);
}
export function dhash9x8V1(gray: Uint8Array): bigint {
  if (!(gray instanceof Uint8Array) || gray.length !== 72) throw new Error('GRAY_9X8_REQUIRED');
  let bits = 0n;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    bits = (bits << 1n) | (gray[row * 9 + col] > gray[row * 9 + col + 1] ? 1n : 0n);
  }
  return bits;
}
export function hamming64V1(a: bigint, b: bigint): number {
  let v = a ^ b, count = 0;
  while (v) { v &= v - 1n; count++; }
  return count;
}
export function shortlistBrowserKeyframesV1(input: BrowserKeyframePlanInputV1) {
  if (!input.sourceRef || input.sourceRef.length > 1024) throw new Error('SOURCE_REF_INVALID');
  if (input.sourceSha256 && !/^sha256:[a-f0-9]{64}$/.test(input.sourceSha256)) throw new Error('SOURCE_SHA256_INVALID');
  const cap = input.maxKeyframes ?? 24;
  const gap = input.minGapMs ?? 500;
  const periodic = input.periodicFallbackMs ?? 5000;
  const change = input.sceneCutHamming ?? 12;
  assertInteger(cap, 'MAX_KEYFRAMES', 1); assertInteger(gap, 'MIN_GAP_MS', 1);
  assertInteger(periodic, 'PERIODIC_MS', 1); assertInteger(change, 'HAMMING', 0);
  if (cap > 64 || gap < 100 || periodic < gap || change > 64 || input.frames.length > 7200)
    throw new Error('VIDEO_BUDGET_OUT_OF_BOUNDS');
  const selected: BrowserFrameProposalV1[] = [];
  let lastSampleMs = -1, prevHash: bigint | null = null, lastSelectedMs = -1;
  let prevIndex = -1;
  for (const frame of input.frames) {
    assertInteger(frame.frameIndex, 'FRAME_INDEX'); assertInteger(frame.timestampMs, 'TIMESTAMP_MS');
    if (frame.frameIndex <= prevIndex || frame.timestampMs <= lastSampleMs) throw new Error('FRAMES_NOT_MONOTONIC');
    prevIndex = frame.frameIndex; lastSampleMs = frame.timestampMs;
    const hash = dhash9x8V1(frame.gray9x8);
    const distance = prevHash === null ? 64 : hamming64V1(prevHash, hash);
    let reason: BrowserFrameProposalV1['reason'] | null = null;
    if (selected.length === 0) reason = 'FIRST';
    else if (frame.timestampMs - lastSelectedMs >= gap) {
      if (distance >= change) reason = 'SCENE_CHANGE';
      else if (frame.timestampMs - lastSelectedMs >= periodic) reason = 'PERIODIC';
    }
    prevHash = hash;
    if (reason) {
      selected.push({ frameIndex: frame.frameIndex, timestampMs: frame.timestampMs,
        dhashHex: hash.toString(16).padStart(16, '0'), hammingFromPrevious: distance,
        reason, analysis: [] });
      lastSelectedMs = frame.timestampMs;
    }
    if (selected.length === cap) break;
  }
  return {
    schema: BROWSER_VIDEO_PROPOSAL_SCHEMA_V1,
    sourceRef: input.sourceRef,
    sourceSha256: input.sourceSha256 ?? null,
    sourceHashVerified: false as const,
    proposals: selected,
    mode: 'PROPOSAL_ONLY' as const,
    rawVideoUploaded: false as const,
    canonicalAuthority: false as const,
    writesPerformed: false as const,
  };
}

export function attachVisionModelProposalV1(
  frame: BrowserFrameProposalV1, proposal: VisionModelOutputV1
): BrowserFrameProposalV1 {
  if (proposal.status !== 'PROPOSED' || !proposal.modelRevision ||
      proposal.sampleDhashHex !== frame.dhashHex ||
      proposal.labels.length !== proposal.scores.length || proposal.labels.length > 64 ||
      proposal.labels.some(v => !v || v.length > 128) ||
      proposal.scores.some(v => !Number.isFinite(v) || v < 0 || v > 1))
    throw new Error('VISION_PROPOSAL_INVALID');
  return { ...frame, analysis: [...frame.analysis, { ...proposal }] };
}

export interface BrowserMemoryPressureInputV1 {
  activeDerivedBytes: number;
  pendingFrameBytes: number;
  queuedFrames: number;
  frameProcessingP95Ms: number;
  pageHidden: boolean;
  /** An application budget, not reported free Chrome/V8/GPU memory. */
  budgetBytes?: number;
}
export function recommendBrowserVideoTierV1(input: BrowserMemoryPressureInputV1): 'PAUSE' | 'DOWNSAMPLE' | 'NORMAL' {
  const budget = input.budgetBytes ?? 32 * 1024 * 1024;
  for (const n of [budget,input.activeDerivedBytes,input.pendingFrameBytes,input.queuedFrames,input.frameProcessingP95Ms])
    if (!Number.isFinite(n) || n < 0) throw new Error('VIDEO_MEMORY_METRIC_INVALID');
  if (budget < 1024 || input.pageHidden || input.queuedFrames >= 4 ||
      input.activeDerivedBytes + input.pendingFrameBytes > budget)
    return 'PAUSE';
  if (input.frameProcessingP95Ms > 40 || input.queuedFrames >= 2 ||
      input.activeDerivedBytes + input.pendingFrameBytes > budget * 0.7)
    return 'DOWNSAMPLE';
  return 'NORMAL';
}

/** Explicitly called from a click/consent handler. Frame processing never uploads data. */
export function startBrowserKeyframeSamplingV1(input: {
  video: HTMLVideoElement;
  userConsented: true;
  sourceRef: string;
  onFrame: (sample: BrowserFrameSampleV1) => void;
  minimumIntervalMs?: number;
  maxSamples?: number;
}): { stop(): void; getSampleCount(): number } {
  if (input.userConsented !== true) throw new Error('USER_CONSENT_REQUIRED');
  if (!input.video || typeof input.video.requestVideoFrameCallback !== 'function')
    throw new Error('REQUEST_VIDEO_FRAME_CALLBACK_UNAVAILABLE');
  if (!input.sourceRef || typeof input.onFrame !== 'function') throw new Error('INVALID_SAMPLER_INPUT');
  const every = input.minimumIntervalMs ?? 500, maxSamples = input.maxSamples ?? 300;
  assertInteger(every, 'SAMPLER_INTERVAL', 100); assertInteger(maxSamples, 'SAMPLER_MAX_SAMPLES', 1);
  if (every > 60000 || maxSamples > 7200) throw new Error('SAMPLER_LIMIT_EXCEEDED');
  const canvas = document.createElement('canvas'); canvas.width = 9; canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('CANVAS_CONTEXT_UNAVAILABLE');
  let stopped = false, count = 0, lastMs = -Infinity, pendingId: number | null = null;
  const callback: VideoFrameRequestCallback = (_now, metadata) => {
    if (stopped) return;
    try {
      const timestampMs = Math.round(metadata.mediaTime * 1000);
      if (!document.hidden && timestampMs >= lastMs + every && count < maxSamples &&
          input.video.videoWidth && input.video.videoHeight) {
        ctx.drawImage(input.video, 0, 0, 9, 8);
        const rgba = ctx.getImageData(0, 0, 9, 8).data;
        const gray = new Uint8Array(72);
        for (let p = 0; p < 72; p++) {
          const offset = p * 4;
          gray[p] = Math.round(0.299 * rgba[offset] + 0.587 * rgba[offset+1] + 0.114 * rgba[offset+2]);
        }
        input.onFrame({ frameIndex: count, timestampMs, gray9x8: gray });
        count++; lastMs = timestampMs;
      }
    } finally {
      if (count < maxSamples && !stopped) pendingId = input.video.requestVideoFrameCallback(callback);
      else stopped = true;
    }
  };
  pendingId = input.video.requestVideoFrameCallback(callback);
  return {
    stop() { stopped = true; if (pendingId !== null) input.video.cancelVideoFrameCallback(pendingId); pendingId = null; },
    getSampleCount() { return count; },
  };
}

/** Minimal frame handle; real browser adapter may pass an ImageBitmap. */
export interface BrowserVisionFrameHandleV1 {
  width: number;
  height: number;
  close(): void;
}
export interface BrowserVisionModelAdapterV1 {
  provider: VisionProposalModelV1;
  modelRevision: string;
  /** Local/remote side effects of the model implementation are OUTSIDE this pure scheduler. */
  analyze(frame: BrowserVisionFrameHandleV1, metadata: BrowserFrameProposalV1): Promise<{
    labels: readonly string[];
    scores: readonly number[];
  }>;
}

/**
 * Explicitly consented, sequential bounded model scheduler for already selected keyframes.
 * The caller must provide reviewed/allowed model adapters and a bounded pixel loader;
 * this function cannot and does not turn detections into canonical evidence.
 */
export async function evaluateSelectedKeyframesV1(input: {
  selected: readonly BrowserFrameProposalV1[];
  adapters: readonly BrowserVisionModelAdapterV1[];
  loadFrame: (frame: BrowserFrameProposalV1) => Promise<BrowserVisionFrameHandleV1>;
  readMemoryPressure: () => BrowserMemoryPressureInputV1;
  userConsented: true;
  signal?: AbortSignal;
  maxFrames?: number;
}): Promise<{
  status: 'PROPOSAL_ONLY' | 'BLOCKED_RESOURCE_POLICY' | 'CANCELLED';
  frames: BrowserFrameProposalV1[];
  errors: Array<{ frameIndex: number; provider: VisionProposalModelV1; reason: string }>;
  canonicalAuthority: false;
  writesPerformed: false;
}> {
  if (input.userConsented !== true) throw new Error('VISION_ANALYSIS_CONSENT_REQUIRED');
  const maxFrames = input.maxFrames ?? 8;
  assertInteger(maxFrames, 'VISION_MAX_FRAMES', 1);
  if (maxFrames > 16 || input.selected.length > 64 || input.adapters.length > 3) throw new Error('VISION_BUDGET_EXCEEDED');
  if (new Set(input.adapters.map(m => m.provider)).size !== input.adapters.length ||
      input.adapters.some(m => !m.modelRevision.trim())) throw new Error('VISION_MODEL_REVISION_INVALID');
  const frames: BrowserFrameProposalV1[] = [], errors: Array<{frameIndex:number;provider:VisionProposalModelV1;reason:string}>=[];
  let status: 'PROPOSAL_ONLY' | 'BLOCKED_RESOURCE_POLICY' | 'CANCELLED' = 'PROPOSAL_ONLY';
  for (const proposed of input.selected.slice(0, maxFrames)) {
    if (input.signal?.aborted) { status = 'CANCELLED'; break; }
    if (recommendBrowserVideoTierV1(input.readMemoryPressure()) === 'PAUSE') {
      status = 'BLOCKED_RESOURCE_POLICY'; break;
    }
    const handle = await input.loadFrame(proposed);
    try {
      if (!Number.isFinite(handle.width) || !Number.isFinite(handle.height) ||
          handle.width < 1 || handle.height < 1 || handle.width * handle.height > 512 * 512) {
        throw new Error('VISION_FRAME_PIXEL_BUDGET_EXCEEDED');
      }
      let frame = proposed;
      for (const adapter of input.adapters) {
        if (input.signal?.aborted) { status = 'CANCELLED'; break; }
        try {
          const result = await adapter.analyze(handle, proposed);
          frame = attachVisionModelProposalV1(frame, {
            provider: adapter.provider,
            modelRevision: adapter.modelRevision,
            sampleDhashHex: proposed.dhashHex,
            labels: result.labels, scores: result.scores,
            status: 'PROPOSED',
          });
        } catch (err) {
          errors.push({frameIndex: proposed.frameIndex, provider: adapter.provider,
            reason: err instanceof Error ? err.message.slice(0, 128) : 'MODEL_EXECUTION_FAILED'});
        }
      }
      frames.push(frame);
      if (status === 'CANCELLED') break;
    } finally {
      handle.close();
    }
  }
  return {status,frames,errors,canonicalAuthority:false,writesPerformed:false};
}