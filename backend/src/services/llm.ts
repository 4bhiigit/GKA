import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config';

export interface ChatMessageParam {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function buildGeminiPrompt(messages: ChatMessageParam[]): string {
  const systemMessage = messages.find((m) => m.role === 'system')?.content || '';
  const conversationHistory = messages
    .filter((m) => m.role !== 'system')
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n\n');

  return `${systemMessage ? `System Instructions:\n${systemMessage}\n\n` : ''}${conversationHistory}`;
}

export class LLMService {
  private static geminiClient: GoogleGenerativeAI | null = null;

  private static getGemini(): GoogleGenerativeAI | null {
    if (!this.geminiClient && config.geminiApiKey) {
      this.geminiClient = new GoogleGenerativeAI(config.geminiApiKey);
    }
    return this.geminiClient;
  }

  /**
   * Stream response tokens from the single configured Gemini model
   */
  public static async *streamChat(messages: ChatMessageParam[]): AsyncGenerator<string, void, unknown> {
    const gemini = this.getGemini();

    if (gemini) {
      try {
        const model = gemini.getGenerativeModel({
          model: config.geminiModel,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 3000,
          },
        });
        const result = await model.generateContentStream(buildGeminiPrompt(messages));

        for await (const chunk of result.stream) {
          const text = chunk.text();
          if (text) yield text;
        }
        return;
      } catch (err: any) {
        console.warn(`[LLMService] Gemini model ${config.geminiModel} stream error: ${err.message}`);
      }
    }

    yield `Notice: Unable to reach Gemini inference (${config.geminiModel}). Verify GEMINI_API_KEY in .env.\n\nRetrieved context for query:\n\n${messages[messages.length - 1]?.content || ''}`;
  }

  /**
   * One-shot non-streaming completion (used for summaries)
   */
  public static async generateSummary(systemPrompt: string, content: string): Promise<string> {
    const gemini = this.getGemini();

    if (gemini) {
      try {
        const model = gemini.getGenerativeModel({ model: config.geminiModel });
        const res = await model.generateContent(`${systemPrompt}\n\nUser Input:\n${content}`);
        const text = res.response.text();
        if (text) return text;
      } catch (err: any) {
        console.warn(`[LLMService] Gemini summary model ${config.geminiModel} error: ${err.message}`);
      }
    }

    return 'Summary generation unavailable. Please check GEMINI_API_KEY.';
  }
}
