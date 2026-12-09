import { Router, Request, Response } from 'express';
import { RepoController } from '../controllers/repoController';
import { ChatController } from '../controllers/chatController';
import { AuthController } from '../controllers/authController';
import { config } from '../config';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { createRateLimiter } from '../middleware/rateLimit';

const router = Router();

const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 60, keyPrefix: 'auth' });
const importLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: 'import' });
const chatLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30, keyPrefix: 'chat' });

// Health Check
router.get('/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    config: {
      vectorStoreType: config.vectorStoreType,
      llmModel: config.geminiModel,
      embeddingModel: config.geminiEmbeddingModel,
      embeddingProvider: config.embeddingProvider,
      geminiConfigured: !!config.geminiApiKey,
      githubTokenConfigured: !!config.githubToken,
      githubOAuthConfigured: !!(config.githubClientId && config.githubClientSecret),
      allowGuestAccess: config.allowGuestAccess,
    },
  });
});

// Authentication Routes
router.get('/auth/github', authLimiter, AuthController.githubLogin);
router.post('/auth/github/exchange', authLimiter, AuthController.githubExchange);
router.post('/auth/logout', AuthController.logout);
router.get('/auth/me', requireAuth, AuthController.getMe);
router.get('/auth/user-repos', requireAuth, AuthController.getUserGitHubRepos);

// Repository Management Routes (protected via ownership / public guest access rules)
router.post('/repos/import', importLimiter, optionalAuth, RepoController.importRepo);
router.get('/repos', optionalAuth, RepoController.listRepos);
router.get('/repos/:id', optionalAuth, RepoController.getRepo);
router.get('/repos/:id/status', optionalAuth, RepoController.getRepoStatus);
router.get('/repos/:id/status/stream', optionalAuth, RepoController.getRepoStatusStream);
router.get('/repos/:id/files', optionalAuth, RepoController.getRepoFiles);
router.get('/repos/:id/file', optionalAuth, RepoController.getRepoFile);
router.post('/repos/:id/summary', optionalAuth, RepoController.getSummary);
router.delete('/repos/:id', optionalAuth, RepoController.deleteRepo);

// Chat & RAG Routes
router.post('/chat', chatLimiter, optionalAuth, ChatController.chat);
router.get('/repos/:repositoryId/chats', optionalAuth, ChatController.getChatHistory);
router.delete('/repos/:repositoryId/chats', optionalAuth, ChatController.clearChatHistory);

export default router;
