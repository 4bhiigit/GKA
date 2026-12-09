import { Response } from 'express';
import { prisma } from '../db/prisma';
import { RAGService } from '../services/rag';
import { AuthenticatedRequest, hasRepositoryAccess } from '../middleware/auth';

const MAX_CHAT_MESSAGE_LENGTH = 10000;

async function loadAuthorizedChatRepo(repositoryId: string, req: AuthenticatedRequest, res: Response) {
  if (!repositoryId || typeof repositoryId !== 'string') {
    res.status(400).json({ error: 'repositoryId is required' });
    return null;
  }

  const repo = await prisma.repository.findUnique({
    where: { id: repositoryId },
  });

  if (!repo) {
    res.status(404).json({ error: 'Repository not found', code: 'NOT_FOUND' });
    return null;
  }

  if (!hasRepositoryAccess(repo, req.authUser)) {
    const status = req.authUser ? 403 : 401;
    res.status(status).json({
      error: req.authUser
        ? 'You do not have permission to access this repository.'
        : 'Authentication required to access this repository.',
      code: req.authUser ? 'FORBIDDEN' : 'UNAUTHORIZED',
    });
    return null;
  }

  return repo;
}

export class ChatController {
  /**
   * POST /api/chat
   * Stream codebase chat response via Server-Sent Events
   */
  public static async chat(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { repositoryId, message } = req.body || {};

      if (!repositoryId || typeof repositoryId !== 'string' || !message || typeof message !== 'string') {
        res.status(400).json({ error: 'repositoryId and non-empty message are required' });
        return;
      }

      const trimmedMessage = message.trim();
      if (!trimmedMessage || trimmedMessage.length > MAX_CHAT_MESSAGE_LENGTH) {
        res.status(400).json({
          error: `Message must be between 1 and ${MAX_CHAT_MESSAGE_LENGTH} characters`,
        });
        return;
      }

      const repo = await loadAuthorizedChatRepo(repositoryId, req, res);
      if (!repo) return;

      if (repo.status !== 'ready') {
        res.status(400).json({
          error: `Repository is currently ${repo.status}. Please wait until indexing is complete.`,
        });
        return;
      }

      // Fetch recent chat history
      const previousChats = await prisma.chat.findMany({
        where: { repositoryId },
        orderBy: { createdAt: 'desc' },
        take: 6,
      });

      const historyFormatted = previousChats
        .reverse()
        .map((c) => ({
          role: c.role as 'user' | 'assistant',
          content: c.content,
        }));

      // Save user message to database
      await prisma.chat.create({
        data: {
          repositoryId,
          role: 'user',
          content: trimmedMessage,
        },
      });

      // Set SSE headers
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      // Query RAG pipeline
      const ragResult = await RAGService.queryCodebase(
        repositoryId,
        `${repo.owner}/${repo.name}`,
        trimmedMessage,
        historyFormatted
      );

      // Send citations metadata first
      res.write(`event: citations\ndata: ${JSON.stringify(ragResult.citations)}\n\n`);

      // Stream LLM tokens
      let fullAssistantReply = '';

      for await (const chunk of ragResult.stream) {
        fullAssistantReply += chunk;
        res.write(`event: token\ndata: ${JSON.stringify({ token: chunk })}\n\n`);
      }

      // Save assistant message with citations to database
      if (fullAssistantReply) {
        await prisma.chat.create({
          data: {
            repositoryId,
            role: 'assistant',
            content: fullAssistantReply,
            sourceFiles: JSON.stringify(ragResult.citations),
          },
        });
      }

      res.write(`event: done\ndata: {}\n\n`);
      res.end();
    } catch (error: any) {
      console.error('[ChatController] chat error:', error.message);
      if (!res.headersSent) {
        res.status(500).json({ error: 'RAG query failed' });
      } else {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'Chat stream failed' })}\n\n`);
        res.end();
      }
    }
  }

  /**
   * GET /api/repos/:repositoryId/chats
   * Retrieve conversation history for a repository
   */
  public static async getChatHistory(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const repositoryId = String(req.params.repositoryId);
      const repo = await loadAuthorizedChatRepo(repositoryId, req, res);
      if (!repo) return;

      const chats = await prisma.chat.findMany({
        where: { repositoryId },
        orderBy: { createdAt: 'asc' },
      });

      const parsedChats = chats.map((c) => ({
        id: c.id,
        role: c.role,
        content: c.content,
        sourceFiles: c.sourceFiles ? JSON.parse(c.sourceFiles) : [],
        createdAt: c.createdAt,
      }));

      res.json({ chats: parsedChats });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to retrieve chat history' });
    }
  }

  /**
   * DELETE /api/repos/:repositoryId/chats
   * Clear chat history
   */
  public static async clearChatHistory(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const repositoryId = String(req.params.repositoryId);
      const repo = await loadAuthorizedChatRepo(repositoryId, req, res);
      if (!repo) return;

      await prisma.chat.deleteMany({
        where: { repositoryId },
      });

      res.json({ message: 'Chat history cleared' });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to clear chat history' });
    }
  }
}
