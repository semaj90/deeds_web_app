/**
 * Legacy MinIO-compatible Knowledge Store.
 *
 * New SeaweedFS-first code should import the alias module:
 * `SeaweedKnowledgeStore.ts`.
 *
 * Phase 76 - Task 6.1: MinioKnowledgeStore class
 *
 * Provides S3-compatible object storage for full document content.
 * Stores documents with key format: {collection}/{url_hash}.md
 *
 * Requirements: 5.1, 5.2, 5.5
 *
 * Property 4: Summary Generation and Storage Round-Trip
 * Property 9: MinIO Object Key Format
 */

import type { FullDocument } from './types.js';
import { ENV } from '$lib/server/env.server.js';
import { resolveSharedPurposeBucket } from '$lib/server/storage/storage-buckets.js';

export interface MinioConfig {
  endpoint: string;
  port: number;
  useSSL: boolean;
  accessKey: string;
  secretKey: string;
  bucket: string;
  region?: string;
}

export interface StoredDocument {
  key: string;
  content: string;
  metadata: Record<string, string>;
  size: number;
  lastModified: Date;
}

const DEFAULT_CONFIG: MinioConfig = {
  endpoint: ENV.SEAWEED_ENDPOINT ?? ENV.MINIO_ENDPOINT,
  port: Number(ENV.SEAWEED_S3_PORT ?? ENV.MINIO_PORT),
  useSSL: ENV.MINIO_USE_SSL === 'true',
  accessKey: ENV.SEAWEED_ACCESS_KEY ?? ENV.MINIO_ACCESS_KEY,
  secretKey: ENV.SEAWEED_SECRET_KEY ?? ENV.MINIO_SECRET_KEY,
  bucket: resolveSharedPurposeBucket('knowledgeDocs', process.env) ?? 'knowledge-docs',
  region: process.env?.SEAWEED_S3_REGION ?? process.env?.MINIO_REGION ?? 'us-east-1'
};

// Maximum content size before chunking (100KB)
const MAX_CHUNK_SIZE = 100 * 1024;

/**
 * Legacy MinIO-compatible Knowledge Store
 * Handles full document content storage in SeaweedFS through the S3-compatible interface
 */
export class MinioKnowledgeStore {
  private config: MinioConfig;
  private initialized: boolean = false;

  constructor(config?: Partial<MinioConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Initialize the bucket if it doesn't exist
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      const bucketExists = await this.bucketExists();
      if (!bucketExists) {
        await this.createBucket();
      }

      this.initialized = true;
      console.log(`✅ Object storage bucket "${this.config.bucket}" ready`);
    } catch (error) {
      console.error('❌ Failed to initialize object storage:', error);
      throw error;
    }
  }

  /**
   * Store document content
   * Property 9: Key format is {collection}/{url_hash}.md
   */
  async storeDocument(
    collection: string,
    urlHash: string,
    content: string,
    metadata?: Record<string, string>
  ): Promise<string> {
    await this.initialize();

    const key = this.generateKey(collection, urlHash);

    // Requirement 5.5: Chunk if content exceeds 100KB
    if (content.length > MAX_CHUNK_SIZE) {
      return this.storeChunkedDocument(collection, urlHash, content, metadata);
    }

    await this.putObject(key, content, metadata);
    console.log(`📦 Stored document: ${key} (${content.length} bytes)`);

    return key;
  }

  /**
   * Store large document in chunks
   * Requirements: 5.5
   */
  private async storeChunkedDocument(
    collection: string,
    urlHash: string,
    content: string,
    metadata?: Record<string, string>
  ): Promise<string> {
    const chunks: string[] = [];
    let offset = 0;

    while (offset < content.length) {
      chunks.push(content.slice(offset, offset + MAX_CHUNK_SIZE));
      offset += MAX_CHUNK_SIZE;
    }

    const chunkKeys: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunkKey = `${collection}/${urlHash}_chunk_${i}.md`;
      await this.putObject(chunkKey, chunks[i], {
        ...metadata,
        'x-amz-meta-chunk-index': String(i),
        'x-amz-meta-total-chunks': String(chunks.length),
        'x-amz-meta-parent-key': `${collection}/${urlHash}.md`
      });
      chunkKeys.push(chunkKey);
    }

    // Store manifest
    const manifestKey = `${collection}/${urlHash}.md`;
    const manifest = JSON.stringify({
      type: 'chunked',
      totalChunks: chunks.length,
      totalSize: content.length,
      chunkKeys
    });

    await this.putObject(manifestKey, manifest, {
      ...metadata,
      'x-amz-meta-chunked': 'true',
      'x-amz-meta-total-chunks': String(chunks.length)
    });

    console.log(`📦 Stored chunked document: ${manifestKey} (${chunks.length} chunks)`);
    return manifestKey;
  }

  /**
   * Get document content
   * Property 4: Round-trip - stored content should be retrievable unchanged
   */
  async getDocument(key: string): Promise<string | null> {
    await this.initialize();

    try {
      const content = await this.getObject(key);

      // Check if this is a chunked document manifest
      if (content.startsWith('{"type":"chunked"')) {
        return this.getChunkedDocument(content);
      }

      return content;
    } catch (error) {
      console.error(`❌ Failed to get document: ${key}`, error);
      return null;
    }
  }

  /**
   * Reassemble chunked document
   */
  private async getChunkedDocument(manifestContent: string): Promise<string> {
    const manifest = JSON.parse(manifestContent);
    const chunks: string[] = [];

    for (const chunkKey of manifest.chunkKeys) {
      const chunk = await this.getObject(chunkKey);
      chunks.push(chunk);
    }

    return chunks.join('');
  }

  /**
   * Delete document
   */
  async deleteDocument(key: string): Promise<boolean> {
    await this.initialize();

    try {
      const content = await this.getObject(key);
      if (content.startsWith('{"type":"chunked"')) {
        const manifest = JSON.parse(content);
        for (const chunkKey of manifest.chunkKeys) {
          await this.deleteObject(chunkKey);
        }
      }

      await this.deleteObject(key);
      console.log(`🗑️ Deleted document: ${key}`);
      return true;
    } catch (error) {
      console.error(`❌ Failed to delete document: ${key}`, error);
      return false;
    }
  }

  /**
   * List all documents in a collection
   */
  async listDocuments(collection: string): Promise<string[]> {
    await this.initialize();

    try {
      const objects = await this.listObjects(`${collection}/`);
      return objects.filter((key: string) => !key.includes('_chunk_'));
    } catch (error) {
      console.error(`❌ Failed to list documents in ${collection}`, error);
      return [];
    }
  }

  /**
   * Get storage statistics
   */
  async getStats(): Promise<{ objects: number; size: string }> {
    await this.initialize();

    try {
      const objects = await this.listObjects('');
      let totalSize = 0;

      return {
        objects: objects.length,
        size: this.formatSize(totalSize)
      };
    } catch {
      return { objects: 0, size: '0 B' };
    }
  }

  // ============================================================================
  // Private Methods - MinIO Operations
  // ============================================================================

  /**
   * Generate object key
   * Property 9: Key format is {collection}/{url_hash}.md
   */
  private generateKey(collection: string, urlHash: string): string {
    return `${collection}/${urlHash}.md`;
  }

  /**
   * Check if bucket exists
   */
  private async bucketExists(): Promise<boolean> {
    const url = this.buildUrl('');
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        headers: this.getHeaders('HEAD', '')
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /**
   * Create bucket
   */
  private async createBucket(): Promise<void> {
    const url = this.buildUrl('');
    const response = await fetch(url, {
      method: 'PUT',
      headers: this.getHeaders('PUT', '')
    });

    if (!response.ok) {
      throw new Error(`Failed to create bucket: ${response.status}`);
    }

    console.log(`📦 Created MinIO bucket: ${this.config.bucket}`);
  }

  /**
   * Put object
   */
  private async putObject(
    key: string,
    content: string,
    metadata?: Record<string, string>
  ): Promise<void> {
    const url = this.buildUrl(key);
    const headers = this.getHeaders('PUT', key, metadata);
    headers['Content-Type'] = 'text/markdown';

    const response = await fetch(url, {
      method: 'PUT',
      headers,
      body: content
    });

    if (!response.ok) {
      throw new Error(`Failed to put object: ${response.status}`);
    }
  }

  /**
   * Get object
   */
  private async getObject(key: string): Promise<string> {
    const url = this.buildUrl(key);
    const response = await fetch(url, {
      method: 'GET',
      headers: this.getHeaders('GET', key)
    });

    if (!response.ok) {
      throw new Error(`Failed to get object: ${response.status}`);
    }

    return response.text();
  }

  /**
   * Delete object
   */
  private async deleteObject(key: string): Promise<void> {
    const url = this.buildUrl(key);
    const response = await fetch(url, {
      method: 'DELETE',
      headers: this.getHeaders('DELETE', key)
    });

    if (!response.ok) {
      throw new Error(`Failed to delete object: ${response.status}`);
    }
  }

  /**
   * List objects with prefix
   */
  private async listObjects(prefix: string): Promise<string[]> {
    const url = `${this.buildUrl('')}?list-type=2&prefix=${encodeURIComponent(prefix)}`;
    const response = await fetch(url, {
      method: 'GET',
      headers: this.getHeaders('GET', '')
    });

    if (!response.ok) {
      throw new Error(`Failed to list objects: ${response.status}`);
    }

    const text = await response.text();
    const keys: string[] = [];
    const keyMatches = text.matchAll(/<Key>([^<]+)<\/Key>/g);
    for (const match of keyMatches) {
      keys.push(match[1]);
    }

    return keys;
  }

  /**
   * Build URL for MinIO request
   */
  private buildUrl(key: string): string {
    const protocol = this.config.useSSL ? 'https' : 'http';
    const port = this.config.port !== 80 && this.config.port !== 443
      ? `:${this.config.port}`
      : '';
    return `${protocol}://${this.config.endpoint}${port}/${this.config.bucket}/${key}`;
  }

  /**
   * Get headers for MinIO request
   * In production, this would include AWS Signature V4 authentication
   */
  private getHeaders(
    method: string,
    key: string,
    metadata?: Record<string, string>
  ): Record<string, string> {
    const headers: Record<string, string> = {
      'Host': `${this.config.endpoint}:${this.config.port}`,
      'x-amz-date': new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    };

    if (metadata) {
      for (const [k, v] of Object.entries(metadata)) {
        if (k.startsWith('x-amz-meta-')) {
          headers[k] = v;
        } else {
          headers[`x-amz-meta-${k}`] = v;
        }
      }
    }

    return headers;
  }

  /**
   * Format size in human-readable format
   */
  private formatSize(bytes: number): string {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = bytes;
    let unitIndex = 0;

    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024;
      unitIndex++;
    }

    return `${size.toFixed(2)} ${units[unitIndex]}`;
  }
}

/**
 * Singleton instance
 */
let minioStoreInstance: MinioKnowledgeStore | null = null;

/**
 * Get or create MinioKnowledgeStore singleton
 */
export function getMinioKnowledgeStore(config?: Partial<MinioConfig>): MinioKnowledgeStore {
  if (!minioStoreInstance) {
    minioStoreInstance = new MinioKnowledgeStore(config);
  }
  return minioStoreInstance;
}
