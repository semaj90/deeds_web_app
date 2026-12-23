export function bridgeCandidatePaths(cwd?: string): string[];

export function loadTensorrtBridge(candidates?: string[]): {
  addon: { attentionScoreGPU?: (query: Float32Array, dim: number, candidates: Float32Array, n: number) => Float32Array } | null;
  path: string | null;
  failures: { path: string; message: string }[];
};
