import fs from 'fs';
import path from 'path';
import { QdrantClient } from '@qdrant/js-client-rest';
import { config } from '../config';
import { CodeChunk, VectorSearchResult } from '../types';
import { EmbeddingSpace } from './embedding';

interface StoredVectorItem {
  id: string;
  repositoryId: string;
  filePath: string;
  startLine: number;
  endLine: number;
  content: string;
  language: string;
  vector: number[];
  embeddingSpace?: EmbeddingSpace;
}

const STOP_WORDS = new Set([
  'the', 'is', 'in', 'at', 'of', 'on', 'to', 'for', 'and', 'or', 'a', 'an', 'how',
  'what', 'where', 'why', 'when', 'does', 'do', 'this', 'that', 'with', 'from', 'are',
  'code', 'codebase', 'file', 'files', 'repo', 'repository', 'explain', 'work', 'works',
]);

function extractQueryTerms(queryText: string): string[] {
  return Array.from(
    new Set(
      queryText
        .toLowerCase()
        .split(/[^a-z0-9_.-]+/)
        .filter((t) => t.length >= 2 && !STOP_WORDS.has(t))
    )
  );
}

function computeLexicalScore(filePath: string, content: string, terms: string[]): number {
  if (!terms.length) return 0;
  const pathLower = filePath.toLowerCase();
  const contentLower = content.toLowerCase();

  let matchedWeight = 0;
  for (const term of terms) {
    if (pathLower.includes(term)) {
      matchedWeight += 1.5;
    } else if (contentLower.includes(term)) {
      matchedWeight += 1.0;
    }
  }
  return Math.min(1, matchedWeight / terms.length);
}

export class VectorStoreService {
  private static qdrantClient: QdrantClient | null = null;
  private static readonly QDRANT_COLLECTION = 'gka_codebase_chunks';
  private static readonly STORAGE_DIR = path.resolve(__dirname, '../../.storage');

  public static async init(): Promise<void> {
    if (config.vectorStoreType === 'qdrant') {
      try {
        this.qdrantClient = new QdrantClient({
          url: config.qdrantUrl,
          apiKey: config.qdrantApiKey || undefined,
        });

        const collections = await this.qdrantClient.getCollections();
        const exists = collections.collections.some((c) => c.name === this.QDRANT_COLLECTION);

        if (!exists) {
          await this.qdrantClient.createCollection(this.QDRANT_COLLECTION, {
            vectors: {
              size: 768,
              distance: 'Cosine',
            },
          });
          console.log(`[VectorStore] Created Qdrant collection "${this.QDRANT_COLLECTION}"`);
        }
      } catch (err: any) {
        console.warn(`[VectorStore] Qdrant connection failed (${err.message}). Falling back to embedded local vector store.`);
        config.vectorStoreType = 'embedded';
      }
    }

    if (!fs.existsSync(this.STORAGE_DIR)) {
      fs.mkdirSync(this.STORAGE_DIR, { recursive: true });
    }
  }

  /**
   * Detect which embedding space was used to index a repository so query vectors always match.
   */
  public static getRepositoryEmbeddingSpace(repositoryId: string): EmbeddingSpace | undefined {
    const repoFile = path.join(this.STORAGE_DIR, `repo_${repositoryId}.json`);
    if (!fs.existsSync(repoFile)) return undefined;
    try {
      const items: StoredVectorItem[] = JSON.parse(fs.readFileSync(repoFile, 'utf-8'));
      return items[0]?.embeddingSpace;
    } catch {
      return undefined;
    }
  }

  /**
   * Upsert chunks and their vectors
   */
  public static async upsertChunks(
    repositoryId: string,
    chunks: CodeChunk[],
    vectors: number[][],
    embeddingSpace: EmbeddingSpace = 'gemini'
  ): Promise<void> {
    if (!chunks.length) return;

    if (config.vectorStoreType === 'qdrant' && this.qdrantClient) {
      try {
        const points = chunks.map((chunk, index) => ({
          id: chunk.id,
          vector: vectors[index],
          payload: {
            repositoryId: chunk.repositoryId,
            filePath: chunk.filePath,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            content: chunk.content,
            language: chunk.language,
            embeddingSpace,
          },
        }));

        const batchSize = 50;
        for (let i = 0; i < points.length; i += batchSize) {
          await this.qdrantClient.upsert(this.QDRANT_COLLECTION, {
            wait: true,
            points: points.slice(i, i + batchSize),
          });
        }
        return;
      } catch (err: any) {
        console.warn(`[VectorStore] Qdrant upsert failed: ${err.message}. Using embedded local store.`);
      }
    }

    const repoFile = path.join(this.STORAGE_DIR, `repo_${repositoryId}.json`);
    const itemMap = new Map<string, StoredVectorItem>();

    if (fs.existsSync(repoFile)) {
      try {
        const data = fs.readFileSync(repoFile, 'utf-8');
        const existing: StoredVectorItem[] = JSON.parse(data);
        for (const item of existing) {
          itemMap.set(item.id, item);
        }
      } catch {
        itemMap.clear();
      }
    }

    chunks.forEach((chunk, index) => {
      itemMap.set(chunk.id, {
        id: chunk.id,
        repositoryId: chunk.repositoryId,
        filePath: chunk.filePath,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        content: chunk.content,
        language: chunk.language,
        vector: vectors[index],
        embeddingSpace,
      });
    });

    fs.writeFileSync(repoFile, JSON.stringify(Array.from(itemMap.values())), 'utf-8');
  }

  /**
   * Search for top-K most relevant chunks using hybrid semantic similarity + lexical code path boost
   */
  public static async search(
    repositoryId: string,
    queryVector: number[],
    topK: number = 6,
    queryText?: string
  ): Promise<VectorSearchResult[]> {
    const queryTerms = queryText ? extractQueryTerms(queryText) : [];

    if (config.vectorStoreType === 'qdrant' && this.qdrantClient) {
      try {
        const clientAny = this.qdrantClient as any;
        const searchFn = clientAny.search ? clientAny.search.bind(this.qdrantClient) : clientAny.query?.bind(this.qdrantClient);
        if (searchFn) {
          const searchResult = await searchFn(this.QDRANT_COLLECTION, {
            vector: queryVector,
            filter: {
              must: [{ key: 'repositoryId', match: { value: repositoryId } }],
            },
            limit: topK,
          });

          return (searchResult || []).map((res: any) => ({
            id: String(res.id),
            repositoryId: (res.payload?.repositoryId as string) || repositoryId,
            filePath: (res.payload?.filePath as string) || '',
            startLine: Number(res.payload?.startLine) || 1,
            endLine: Number(res.payload?.endLine) || 1,
            content: (res.payload?.content as string) || '',
            language: (res.payload?.language as string) || 'text',
            score: res.score || 0,
          }));
        }
      } catch (err: any) {
        console.warn(`[VectorStore] Qdrant search error: ${err.message}. Trying embedded store.`);
      }
    }

    const repoFile = path.join(this.STORAGE_DIR, `repo_${repositoryId}.json`);
    if (!fs.existsSync(repoFile)) {
      return [];
    }

    try {
      const data = fs.readFileSync(repoFile, 'utf-8');
      const items: StoredVectorItem[] = JSON.parse(data);

      const scoredItems = items.map((item) => {
        const semanticScore = Math.max(0, this.calculateCosineSimilarity(queryVector, item.vector));
        const lexicalScore = computeLexicalScore(item.filePath, item.content, queryTerms);
        const score = queryTerms.length > 0 ? semanticScore * 0.72 + lexicalScore * 0.28 : semanticScore;

        return {
          id: item.id,
          repositoryId: item.repositoryId,
          filePath: item.filePath,
          startLine: item.startLine,
          endLine: item.endLine,
          content: item.content,
          language: item.language,
          score,
        };
      });

      scoredItems.sort((a, b) => b.score - a.score);
      return scoredItems.slice(0, topK);
    } catch {
      return [];
    }
  }

  public static async deleteRepositoryVectors(repositoryId: string): Promise<void> {
    if (config.vectorStoreType === 'qdrant' && this.qdrantClient) {
      try {
        await this.qdrantClient.delete(this.QDRANT_COLLECTION, {
          filter: {
            must: [{ key: 'repositoryId', match: { value: repositoryId } }],
          },
        });
      } catch (err: any) {
        console.warn(`[VectorStore] Qdrant delete failed: ${err.message}`);
      }
    }

    const repoFile = path.join(this.STORAGE_DIR, `repo_${repositoryId}.json`);
    if (fs.existsSync(repoFile)) {
      try {
        fs.unlinkSync(repoFile);
      } catch {}
    }
  }

  private static calculateCosineSimilarity(vecA: number[], vecB: number[]): number {
    if (vecA.length !== vecB.length || vecA.length === 0) {
      return 0;
    }
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < vecA.length; i++) {
      dotProduct += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }

    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}
