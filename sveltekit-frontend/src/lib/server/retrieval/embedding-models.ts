/**
 * Embedding Models — Abstracted lane implementations
 * Primary: embeddinggemma (768-dim)
 * Fallback: quantized projection (512-dim)
 * Multimodal: CLIP (512-dim vision-language)
 */

import { logger } from '../logger.js';

import { ENV } from '$lib/server/env.server.js';
export interface EmbeddingModel {
  embed(input: string | string[]): Promise<number[] | number[][]>;
  dimension: number;
  name: string;
}

/**
 * EmbeddingGemma 2 Primary (768-dim)
 * Routes to EG2 HTTP worker (:8094 CPU ONNX DEV query lane / :18094 TRT-RTX).
 */
export class EmbeddingGemmaModel implements EmbeddingModel {
  dimension = 768;
  name = process.env.EMBEDDING_MODEL || 'google/embeddinggemma-2';
  private workerUrl: string;

  constructor(workerUrl: string = ENV.EG2_VERIFIED_QUERY_WORKER_ORIGIN ?? 'http://127.0.0.1:8094') {
    this.workerUrl = workerUrl.replace(/\/+$/, '');
  }

  async embed(input: string | string[]): Promise<number[] | number[][]> {
    if (typeof input === 'string') {
      return this.embedSingle(input);
    }

    // Batch embedding
    const results: number[][] = [];
    for (const text of input) {
      const emb = await this.embedSingle(text);
      results.push(emb);
    }
    return results;
  }

  async embedSingle(input: string): Promise<number[]> {
    return (await this.embedSingleWithMetadata(input)).vector;
  }

  async embedSingleWithMetadata(input: string): Promise<{
    vector: number[];
    metadata: {
      modelId: string | null;
      artifactManifestSha256: string | null;
      tokenizerSha256: string | null;
      workerSourceSha256: string | null;
      inputSha256: string | null;
      executionProviders: string[];
      truncatedCount: number | null;
      textOnlyExecution: boolean | null;
    };
  }> {
    try {
      const response = await fetch(`${this.workerUrl}/embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          texts: [input],
          dims: [this.dimension],
        })
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }

      const data = (await response.json()) as {
        embeddings?: Record<string, number[][]> | number[][];
        embedding?: number[];
        model_id?: string;
        artifact_manifest_sha256?: string;
        tokenizer_sha256?: string;
        worker_source_sha256?: string;
        input_sha256?: string;
        execution_providers?: string[];
        truncated_count?: number;
        text_only_execution?: boolean;
      };
      const vec = Array.isArray(data.embedding)
        ? data.embedding
        : Array.isArray(data.embeddings)
          ? data.embeddings[0]
          : data.embeddings?.[String(this.dimension)]?.[0];

      if (!vec || vec.length !== this.dimension) {
        throw new Error(
          `Invalid embedding dimension: expected ${this.dimension}, got ${vec?.length || 0}`
        );
      }

      return {
        vector: vec,
        metadata: {
          modelId: typeof data.model_id === 'string' ? data.model_id : null,
          artifactManifestSha256: typeof data.artifact_manifest_sha256 === 'string' ? data.artifact_manifest_sha256 : null,
          tokenizerSha256: typeof data.tokenizer_sha256 === 'string' ? data.tokenizer_sha256 : null,
          workerSourceSha256: typeof data.worker_source_sha256 === 'string' ? data.worker_source_sha256 : null,
          inputSha256: typeof data.input_sha256 === 'string' ? data.input_sha256 : null,
          executionProviders: Array.isArray(data.execution_providers) ? data.execution_providers.map(String) : [],
          truncatedCount: typeof data.truncated_count === 'number' ? data.truncated_count : null,
          textOnlyExecution: typeof data.text_only_execution === 'boolean' ? data.text_only_execution : null,
        },
      };
    } catch (error) {
      logger.error('[EmbeddingGemma2] Embedding failed', {
        input: input.slice(0, 100),
        error: String(error)
      });
      throw error;
    }
  }
}

/**
 * Quantized Projection (512-dim)
 * Projects 768-dim vectors to 512-dim via dimensionality reduction
 * Uses PCA or simple truncation + normalization
 */
export class QuantizedProjectionModel implements EmbeddingModel {
  dimension = 512;
  name = 'embeddinggemma:quantized-512';
  private primaryModel: EmbeddingGemmaModel;
  private projectionMatrix: Float32Array | null = null;

  constructor(primaryModel: EmbeddingGemmaModel) {
    this.primaryModel = primaryModel;
  }

  async embed(input: string | string[]): Promise<number[] | number[][]> {
    if (typeof input === 'string') {
      return this.embedSingle(input);
    }

    const results: number[][] = [];
    for (const text of input) {
      const emb = await this.embedSingle(text);
      results.push(emb);
    }
    return results;
  }

  async embedSingle(input: string): Promise<number[]> {
    try {
      // Get full 768-dim embedding from primary model
      const fullEmbedding = await this.primaryModel.embedSingle(input);

      // Project to 512-dim via truncation + L2 normalization
      const projected = this.projectVector(fullEmbedding);

      if (projected.length !== this.dimension) {
        throw new Error(
          `Invalid projected dimension: expected ${this.dimension}, got ${projected.length}`
        );
      }

      return projected;
    } catch (error) {
      logger.error('[QuantizedProjection] Embedding failed', {
        input: input.slice(0, 100),
        error: String(error)
      });
      throw error;
    }
  }

  /**
   * Simple projection: truncate to 512 dims + L2 normalize
   * Trade-off: simplicity vs. PCA-learned projection
   * For future: implement learned PCA matrix via GPU
   */
  private projectVector(vector: number[]): number[] {
    // Truncate to 512 dimensions
    const truncated = vector.slice(0, 512);

    // L2 normalization
    let norm = 0;
    for (const v of truncated) {
      norm += v * v;
    }
    norm = Math.sqrt(norm);

    if (norm === 0) return truncated;

    return truncated.map((v) => v / norm);
  }
}

/**
 * CLIP Vision-Language Model (512-dim multimodal)
 * Handles images, audio descriptions, and text
 * Falls back to Ollama if available, otherwise HTTP to Hugging Face
 */
export class CLIPModel implements EmbeddingModel {
  dimension = 512;
  name = 'clip-vit-base-patch32';
  private ollamaUrl: string;
  private useLocalModel: boolean;

  constructor(ollamaUrl: string = ENV.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434', useLocalModel: boolean = true) {
    this.ollamaUrl = ollamaUrl;
    this.useLocalModel = useLocalModel;
  }

  async embed(input: string | string[]): Promise<number[] | number[][]> {
    if (typeof input === 'string') {
      return this.embedSingle(input);
    }

    const results: number[][] = [];
    for (const text of input) {
      const emb = await this.embedSingle(text);
      results.push(emb);
    }
    return results;
  }

  /**
   * Embed text description (fallback to text-based retrieval)
   */
  async embedSingle(input: string): Promise<number[]> {
    try {
      // Try Ollama first (if CLIP model available locally)
      if (this.useLocalModel) {
        return await this.embedViaOllama(input);
      } else {
        return await this.embedViaHuggingFace(input);
      }
    } catch (error) {
      logger.warn('[CLIP] Primary embedding failed, trying fallback', {
        error: String(error)
      });

      // Fallback: try other method
      if (this.useLocalModel) {
        return await this.embedViaHuggingFace(input);
      } else {
        return await this.embedViaOllama(input);
      }
    }
  }

  /**
   * Embed image via URL or base64
   */
  async embedImage(imageInput: string): Promise<number[]> {
    try {
      if (!this.useLocalModel) {
        // Use Hugging Face if no local model
        const response = await fetch('https://api-inference.huggingface.co/models/openai/clip-vit-base-patch32', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.HUGGINGFACE_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            inputs: {
              image: imageInput,
              candidate_labels: ['evidence', 'person', 'document', 'other']
            }
          })
        });

        if (!response.ok) {
          throw new Error(`HF API ${response.status}: ${await response.text()}`);
        }

        const data = (await response.json()) as { embedding: number[] };
        if (!data.embedding || data.embedding.length !== this.dimension) {
          throw new Error(
            `Invalid embedding: expected ${this.dimension}-dim, got ${data.embedding?.length || 0}-dim`
          );
        }

        return data.embedding;
      } else {
        // Fallback to text description
        logger.warn('[CLIP] Image embedding via local model not supported, using text fallback');
        return this.embedSingle(`Evidence image: ${imageInput.slice(0, 100)}`);
      }
    } catch (error) {
      logger.error('[CLIP] Image embedding failed', {
        error: String(error)
      });
      throw error;
    }
  }

  /**
   * Embed audio via Hugging Face
   */
  async embedAudio(audioPath: string): Promise<number[]> {
    try {
      // For now, fallback to text description
      // Full audio embedding would require audio file upload to Hugging Face
      logger.warn('[CLIP] Audio embedding via local model not supported, using text fallback');
      return this.embedSingle(`Audio evidence: ${audioPath}`);
    } catch (error) {
      logger.error('[CLIP] Audio embedding failed', {
        error: String(error)
      });
      throw error;
    }
  }

  /**
   * Embed via Ollama (if CLIP model available)
   */
  private async embedViaOllama(input: string): Promise<number[]> {
    try {
      const response = await fetch(`${this.ollamaUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: this.name,
          prompt: input
        })
      });

      if (!response.ok) {
        throw new Error(`Ollama HTTP ${response.status}`);
      }

      const data = (await response.json()) as { embedding: number[] };

      if (!data.embedding || data.embedding.length !== this.dimension) {
        throw new Error(
          `Invalid embedding: expected ${this.dimension}-dim, got ${data.embedding?.length || 0}-dim`
        );
      }

      return data.embedding;
    } catch (error) {
      throw new Error(`Ollama CLIP failed: ${String(error)}`);
    }
  }

  /**
   * Embed via Hugging Face API (fallback)
   */
  private async embedViaHuggingFace(input: string): Promise<number[]> {
    try {
      if (!process.env.HUGGINGFACE_API_KEY) {
        throw new Error('HUGGINGFACE_API_KEY not set');
      }

      const response = await fetch(
        'https://api-inference.huggingface.co/models/openai/clip-vit-base-patch32',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.HUGGINGFACE_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            inputs: input,
            options: {
              use_cache: true,
              wait_for_model: true
            }
          })
        }
      );

      if (!response.ok) {
        throw new Error(`HF API ${response.status}: ${await response.text()}`);
      }

      const data = (await response.json()) as { embeddings?: number[] };

      if (!data.embeddings || data.embeddings.length !== this.dimension) {
        throw new Error(
          `Invalid embedding: expected ${this.dimension}-dim, got ${data.embeddings?.length || 0}-dim`
        );
      }

      return data.embeddings;
    } catch (error) {
      throw new Error(`Hugging Face CLIP failed: ${String(error)}`);
    }
  }
}

/**
 * Factory function to create all embedding models
 */
export function createEmbeddingModels(ollamaUrl?: string) {
  const primaryModel = new EmbeddingGemmaModel(ollamaUrl);

  return {
    primary: primaryModel,
    fallback: new QuantizedProjectionModel(primaryModel),
    multimodal: new CLIPModel(ollamaUrl, true) // Use local model by default
  };
}
