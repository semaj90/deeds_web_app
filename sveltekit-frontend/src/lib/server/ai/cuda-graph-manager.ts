import { loadTensorrtBridge } from '../gpu/native-addon-paths.mjs';

const bridge: any = loadTensorrtBridge().addon;

/**
 * Reports CUDA Graph capability for health checks.
 *
 * Reranking does not use graph replay: the native graph runs a row-wise dot/max over
 * an [n, dim] input, not query-to-candidate similarity. See cuda_graph_bridge.cu.
 */
export class CudaGraphManager {
  static isAvailable(): boolean {
    return Boolean(bridge?.captureGraph && bridge?.replayGraph);
  }
}
