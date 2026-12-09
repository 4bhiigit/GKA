import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../config';

export interface ChatMessageParam {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const GEMINI_MODEL_FALLBACKS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-flash-latest',
  'gemini-2.5-flash',
];

function getGeminiModelCandidates(): string[] {
  return Array.from(new Set([config.geminiModel, ...GEMINI_MODEL_FALLBACKS].filter(Boolean)));
}

function sanitizeErrorMessage(err: any): string {
  const raw = String(err?.message || err || 'Unknown error');
  return raw.replace(/key=[^&\s]+/gi, 'key=[REDACTED]').slice(0, 240);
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
   * Stream response tokens from Gemini (primary model with automatic Gemini Flash fallbacks)
   */
  public static async *streamChat(messages: ChatMessageParam[]): AsyncGenerator<string, void, unknown> {
    const gemini = this.getGemini();

    if (!gemini) {
      yield `Notice: GEMINI_API_KEY is not configured on the backend server. Add GEMINI_API_KEY to your backend environment variables (Render / .env) and restart.\n\nRetrieved query:\n\n${messages[messages.length - 1]?.content || ''}`;
      return;
    }

    const prompt = buildGeminiPrompt(messages);
    let lastError = '';

    for (const modelName of getGeminiModelCandidates()) {
      try {
        const model = gemini.getGenerativeModel({
          model: modelName,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 3000,
          },
        });
        const result = await model.generateContentStream(prompt);
        let yieldedAny = false;

        for await (const chunk of result.stream) {
          let text = '';
          try {
            text = chunk.text();
          } catch {
            // Skip non-text / metadata-only trailing chunks
          }
          if (text) {
            yieldedAny = true;
            yield text;
          }
        }
        if (yieldedAny) return;
      } catch (err: any) {
        lastError = sanitizeErrorMessage(err);
        console.warn(`[LLMService] Gemini model ${modelName} stream error: ${lastError}`);
      }
    }

    yield `Notice: Unable to reach Gemini inference (${config.geminiModel}). Reason: ${lastError || 'No response returned'}.\n\nVerify GEMINI_API_KEY and quota on the backend server.\n\nRetrieved query:\n\n${messages[messages.length - 1]?.content || ''}`;
  }

  /**
   * One-shot non-streaming completion (used for summaries)
   */
  public static async generateSummary(systemPrompt: string, content: string): Promise<string> {
    const gemini = this.getGemini();
    if (!gemini) {
      return 'Summary generation unavailable: GEMINI_API_KEY is not configured on the backend server.';
    }

    for (const modelName of getGeminiModelCandidates()) {
      try {
        const model = gemini.getGenerativeModel({ model: modelName });
        const res = await model.generateContent(`${systemPrompt}\n\nUser Input:\n${content}`);
        const text = res.response.text();
        if (text) return text;
      } catch (err: any) {
        console.warn(`[LLMService] Gemini summary model ${modelName} error: ${sanitizeErrorMessage(err)}`);
      }
    }

    return 'Summary generation unavailable. Please check GEMINI_API_KEY and quota on the backend server.';
  }
}
