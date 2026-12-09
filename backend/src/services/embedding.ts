import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config';

const EMBEDDING_DIMENSIONS = 768;
const GEMINI_EMBEDDING_MODELS = ['gemini-embedding-001', 'gemini-embedding-2'];

export class EmbeddingService {
  private static geminiClient: GoogleGenerativeAI | null = null;

  private static getGeminiClient(): GoogleGenerativeAI | null {
    if (!this.geminiClient && config.geminiApiKey) {
      this.geminiClient = new GoogleGenerativeAI(config.geminiApiKey);
    }
    return this.geminiClient;
  }

  /**
   * Generate an embedding vector for a single text string
   */
  public static async embedText(text: string): Promise<number[]> {
    const vectors = await this.embedBatch([text]);
    return vectors[0] || this.createLocalFallbackVector(text, EMBEDDING_DIMENSIONS);
  }

  /**
   * Batch generate embeddings with model fallback and deterministic local fallback
   */
  public static async embedBatch(texts: string[]): Promise<number[][]> {
    if (!texts.length) return [];

    const gemini = this.getGeminiClient();

    if (gemini && config.embeddingProvider === 'gemini') {
      const modelsToTry = Array.from(new Set([config.geminiEmbeddingModel, ...GEMINI_EMBEDDING_MODELS]));

      for (const modelName of modelsToTry) {
        try {
          const model = gemini.getGenerativeModel({ model: modelName });
          const results: number[][] = [];
          const batchSize = 15;

          for (let i = 0; i < texts.length; i += batchSize) {
            const chunkBatch = texts.slice(i, i + batchSize);
            const batchPromises = chunkBatch.map(async (text) => {
              const cleanText = text.slice(0, 8000);
              const request = {
                content: { role: 'user', parts: [{ text: cleanText }] },
                outputDimensionality: EMBEDDING_DIMENSIONS,
              } as any;
              const res = await model.embedContent(request);
              return res.embedding.values;
            });

            const batchVectors = await Promise.all(batchPromises);
            results.push(...batchVectors);

            if (i + batchSize < texts.length) {
              await new Promise((r) => setTimeout(r, 200));
            }
          }

          return results;
        } catch (err: any) {
          console.warn(`[EmbeddingService] Gemini embedding model ${modelName} error: ${err.message}`);
        }
      }

      console.warn('[EmbeddingService] All Gemini embedding models failed. Using high-dimension local fallback.');
    }

    return texts.map((t) => this.createLocalFallbackVector(t, EMBEDDING_DIMENSIONS));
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
