import { EmbeddingService } from './embedding';
import { VectorStoreService } from './vectorStore';
import { LLMService, ChatMessageParam } from './llm';
import { Citation, VectorSearchResult } from '../types';

export interface RAGQueryResult {
  stream: AsyncGenerator<string, void, unknown>;
  citations: Citation[];
  retrievedChunks: VectorSearchResult[];
}

export class RAGService {
  /**
   * Process user question using RAG against indexed repository
   */
  public static async queryCodebase(
    repositoryId: string,
    repoName: string,
    userMessage: string,
    chatHistory: { role: 'user' | 'assistant'; content: string }[] = []
  ): Promise<RAGQueryResult> {
    // 1. Match the embedding space that was used when indexing this repository
    const indexedSpace = VectorStoreService.getRepositoryEmbeddingSpace(repositoryId);
    const { vector: queryVector } = await EmbeddingService.embedText(userMessage, 'query', indexedSpace);

    // 2. Hybrid vector + lexical retrieval (top 6 relevant chunks)
    const topChunks = await VectorStoreService.search(repositoryId, queryVector, 6, userMessage);

    // 3. Extract citations
    const citations: Citation[] = topChunks.map((chunk) => ({
      filePath: chunk.filePath,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      snippet: chunk.content.slice(0, 300),
    }));

    // 4. Construct grounded context
    let contextBlock = '';
    if (topChunks.length === 0) {
      contextBlock = 'No relevant code chunks found in the index for this repository.';
    } else {
      contextBlock = topChunks
        .map((c, idx) => {
          const trimmedContent =
            c.content.length > 1400 ? c.content.slice(0, 1400) + '\n... [content truncated]' : c.content;
          return `### [Chunk ${idx + 1}] File: \`${c.filePath}\` (Lines ${c.startLine}-${c.endLine})\n\`\`\`${c.language || 'text'}\n${trimmedContent}\n\`\`\``;
        })
        .join('\n\n');
    }

    // 5. System instruction
    const systemPrompt = `You are GitHub Knowledge Assistant (GKA), an expert software engineer assistant for repository **${repoName}**.
Answer the developer's question directly based on the Code Context below.
Always cite the exact file path and line numbers when referencing code (e.g. \`[src/index.js:10-25]\`).
If the user asks for interview/viva questions or high-level explanations, ground every point and question in the actual files and functions shown in the Code Context.
Be concise, clear, and helpful.

---
CODE CONTEXT:
${contextBlock}
---`;

    // 6. Build messages payload
    const messages: ChatMessageParam[] = [{ role: 'system', content: systemPrompt }];

    const recentHistory = chatHistory.slice(-2);
    for (const chat of recentHistory) {
      messages.push({
        role: chat.role,
        content: chat.content.slice(0, 500),
      });
    }

    messages.push({
      role: 'user',
      content: userMessage,
    });

    // 7. Invoke streaming Gemini LLM
    const stream = LLMService.streamChat(messages);

    return {
      stream,
      citations,
      retrievedChunks: topChunks,
    };
  }
}
