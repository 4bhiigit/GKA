import { GoogleGenerativeAI, TaskType } from '@google/generative-ai';
import { config } from '../config';

const EMBEDDING_DIMENSIONS = 768;
const GEMINI_EMBEDDING_MODELS = ['gemini-embedding-001', 'gemini-embedding-2'];

export type EmbeddingSpace = 'gemini' | 'local';

export interface BatchEmbeddingResult {
  vectors: number[][];
  space: EmbeddingSpace;
}

export class EmbeddingService {
  private static geminiClient: GoogleGenerativeAI | null = null;

  private static getGeminiClient(): GoogleGenerativeAI | null {
    if (!this.geminiClient && config.geminiApiKey) {
      this.geminiClient = new GoogleGenerativeAI(config.geminiApiKey);
    }
    return this.geminiClient;
  }

  /**
   * Generate an embedding vector for a single query or document text
   */
  public static async embedText(
    text: string,
    purpose: 'query' | 'document' = 'query',
    forcedSpace?: EmbeddingSpace
  ): Promise<{ vector: number[]; space: EmbeddingSpace }> {
    if (forcedSpace === 'local') {
      return { vector: this.createLocalFallbackVector(text, EMBEDDING_DIMENSIONS), space: 'local' };
    }

    const res = await this.embedBatchWithSpace([text], purpose);
    return {
      vector: res.vectors[0] || this.createLocalFallbackVector(text, EMBEDDING_DIMENSIONS),
      space: res.space,
    };
  }

  /**
   * Compatibility helper returning raw embedding vectors
   */
  public static async embedBatch(texts: string[]): Promise<number[][]> {
    const res = await this.embedBatchWithSpace(texts, 'document');
    return res.vectors;
  }

  /**
   * Batch generate embeddings using Gemini batchEmbedContents (up to 50 chunks per HTTP call)
   * with retry/backoff, returning both the vectors and the exact vector space used.
   */
  public static async embedBatchWithSpace(
    texts: string[],
    purpose: 'query' | 'document' = 'document'
  ): Promise<BatchEmbeddingResult> {
    if (!texts.length) return { vectors: [], space: 'local' };

    const gemini = this.getGeminiClient();
    const taskType = purpose === 'query' ? TaskType.RETRIEVAL_QUERY : TaskType.RETRIEVAL_DOCUMENT;

    if (gemini && config.embeddingProvider === 'gemini') {
      const modelsToTry = Array.from(new Set([config.geminiEmbeddingModel, ...GEMINI_EMBEDDING_MODELS]));

      for (const modelName of modelsToTry) {
        try {
          const model = gemini.getGenerativeModel({ model: modelName });
          const results: number[][] = [];
          const batchSize = 50;

          for (let i = 0; i < texts.length; i += batchSize) {
            const chunkBatch = texts.slice(i, i + batchSize);
            let batchVectors: number[][] | null = null;
            let lastErr: any = null;

            for (let attempt = 1; attempt <= 3; attempt++) {
              try {
                const requests = chunkBatch.map((text) => ({
                  content: { role: 'user', parts: [{ text: text.slice(0, 8000) }] },
                  taskType,
                  outputDimensionality: EMBEDDING_DIMENSIONS,
                })) as any[];

                const res = await model.batchEmbedContents({ requests });
                if (!res?.embeddings || res.embeddings.length !== chunkBatch.length) {
                  throw new Error('Unexpected batchEmbedContents response length');
                }
                batchVectors = res.embeddings.map((e) => e.values);
                break;
              } catch (err: any) {
                lastErr = err;
                const msg = String(err?.message || '');
                const isTransient = msg.includes('429') || msg.includes('503') || msg.includes('500') || msg.includes('fetch');
                if (!isTransient || attempt === 3) {
                  throw err;
                }
                await new Promise((r) => setTimeout(r, 800 * attempt));
              }
            }

            if (!batchVectors) {
              throw lastErr || new Error('Batch embedding failed');
            }
            results.push(...batchVectors);

            if (i + batchSize < texts.length) {
              await new Promise((r) => setTimeout(r, 250));
            }
          }

          return { vectors: results, space: 'gemini' };
        } catch (err: any) {
          console.warn(`[EmbeddingService] Gemini embedding model ${modelName} error: ${err.message}`);
        }
      }

      console.warn('[EmbeddingService] All Gemini embedding models failed. Using high-dimension local fallback.');
    }

    return {
      vectors: texts.map((t) => this.createLocalFallbackVector(t, EMBEDDING_DIMENSIONS)),
      space: 'local',
    };
  }

  /**
   * High-dimensional deterministic local feature vector generator (Fallback when no API key)
   */
  public static createLocalFallbackVector(text: string, dimensions: number = EMBEDDING_DIMENSIONS): number[] {
    const vector = new Array(dimensions).fill(0);
    const normalized = text.toLowerCase();
    const words = normalized.split(/[^a-z0-9_]+/);

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      if (!word) continue;

      let hash = 0;
      for (let j = 0; j < word.length; j++) {
        hash = (hash << 5) - hash + word.charCodeAt(j);
        hash |= 0;
      }
      const index = Math.abs(hash) % dimensions;
      vector[index] += 1.0 / Math.sqrt(words.length);
    }

    for (let i = 0; i < normalized.length - 2; i++) {
      const ngram = normalized.slice(i, i + 3);
      let hash = 0;
      for (let j = 0; j < ngram.length; j++) {
        hash = (hash << 5) - hash + ngram.charCodeAt(j);
        hash |= 0;
      }
      const index = Math.abs(hash) % dimensions;
      vector[index] += 0.5;
    }

    let sumSquares = 0;
    for (let i = 0; i < dimensions; i++) {
      sumSquares += vector[i] * vector[i];
    }
    const norm = Math.sqrt(sumSquares) || 1;
    for (let i = 0; i < dimensions; i++) {
      vector[i] /= norm;
    }

    return vector;
  }
}
