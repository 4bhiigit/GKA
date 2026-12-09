import { Response } from 'express';
import { prisma } from '../db/prisma';
import { GitHubService } from '../services/github';
import { IngestionQueue } from '../services/queue';
import { VectorStoreService } from '../services/vectorStore';
import { LLMService } from '../services/llm';
import { AuthenticatedRequest, hasRepositoryAccess } from '../middleware/auth';
import { decryptSecret } from '../utils/security';
import { config } from '../config';

const SAFE_BRANCH_REGEX = /^[A-Za-z0-9._\/-]+$/;

function isValidFilePath(filePath: string): boolean {
  if (!filePath || filePath.length > 512) return false;
  if (filePath.includes('\0') || filePath.startsWith('/') || filePath.startsWith('\\')) return false;
  const segments = filePath.split(/[\\/]/);
  return !segments.some((seg) => seg === '' || seg === '.' || seg === '..');
}

async function loadAuthorizedRepo(
  id: string,
  req: AuthenticatedRequest,
  res: Response,
  includeUser: boolean = false
) {
  const repo = await prisma.repository.findUnique({
    where: { id },
    include: includeUser ? { user: true } : undefined,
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

export class RepoController {
  /**
   * POST /api/repos/import
   * Ingest and start indexing a GitHub repository
   */
  public static async importRepo(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const { githubUrl, branch } = req.body || {};
      const authUser = req.authUser;

      if (!authUser && !config.allowGuestAccess) {
        res.status(401).json({ error: 'Authentication required to import repositories', code: 'UNAUTHORIZED' });
        return;
      }

      if (!githubUrl || typeof githubUrl !== 'string') {
        res.status(400).json({ error: 'GitHub repository URL is required' });
        return;
      }

      if (branch !== undefined && branch !== null && branch !== '') {
        if (typeof branch !== 'string' || branch.length > 200 || !SAFE_BRANCH_REGEX.test(branch) || branch.includes('..')) {
          res.status(400).json({ error: 'Invalid branch name format' });
          return;
        }
      }

      // Decrypt user's personal OAuth token if logged in
      const userToken = authUser?.accessToken ? decryptSecret(authUser.accessToken) : undefined;

      // Strictly parse owner and repo name (prevents SSRF / malformed host injection)
      const { owner, name: repoName } = GitHubService.parseRepoUrl(githubUrl);
      const normalizedUrl = `https://github.com/${owner}/${repoName}`.toLowerCase();

      // Verify repository existence and user access on GitHub first
      const metadata = await GitHubService.getRepoMetadata(owner, repoName, userToken);
      const targetBranch = (typeof branch === 'string' && branch.trim()) || metadata.defaultBranch;

      if (metadata.isPrivate && !authUser) {
        res.status(401).json({
          error: 'Sign in with GitHub is required to import private repositories.',
          code: 'UNAUTHORIZED',
        });
        return;
      }

      const ownerUserId = authUser?.id ?? null;

      // Scope repository lookup per owner (or guest scope when unauthenticated) to isolate private repos & chats
      let repo = await prisma.repository.findFirst({
        where: {
          githubUrl: normalizedUrl,
          userId: ownerUserId,
        },
      });

      // If already ready, return it immediately
      if (repo && repo.status === 'ready') {
        res.status(200).json({
          message: 'Repository already indexed and ready',
          repository: repo,
        });
        return;
      }

      const queue = IngestionQueue.getInstance();

      // Prevent duplicate concurrent ingestion jobs for the same repository
      if (repo && (repo.status === 'indexing' || repo.status === 'pending') && queue.isActive(repo.id)) {
        res.status(202).json({
          message: 'Repository ingestion already in progress',
          repository: repo,
        });
        return;
      }

      if (!repo) {
        repo = await prisma.repository.create({
          data: {
            githubUrl: normalizedUrl,
            owner: metadata.owner,
            name: metadata.name,
            defaultBranch: targetBranch,
            description: metadata.description,
            isPrivate: metadata.isPrivate,
            userId: ownerUserId,
            status: 'pending',
            progress: 0,
            progressStage: 'Queued for indexing',
          },
        });
      } else {
        // Reset existing failed / stale pending record and clear stale vectors
        await VectorStoreService.deleteRepositoryVectors(repo.id);
        repo = await prisma.repository.update({
          where: { id: repo.id },
          data: {
            defaultBranch: targetBranch,
            description: metadata.description,
            status: 'pending',
            progress: 0,
            progressStage: 'Queued for re-indexing',
            errorMessage: null,
            isPrivate: metadata.isPrivate,
          },
        });
      }

      await queue.enqueue(repo.id, metadata.owner, metadata.name, targetBranch, userToken);

      res.status(202).json({
        message: 'Repository ingestion started',
        repository: repo,
      });
    } catch (error: any) {
      const status = error.statusCode && Number.isInteger(error.statusCode) ? error.statusCode : 400;
      console.error('[RepoController] importRepo error:', error.message);
      res.status(status).json({ error: error.message || 'Failed to import repository' });
    }
  }

  /**
   * GET /api/repos
   * List repositories belonging to current user + public unowned guest repositories
   */
  public static async listRepos(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const authUser = req.authUser;
      const whereClause = authUser
        ? { OR: [{ userId: authUser.id }, { userId: null, isPrivate: false }] }
        : { userId: null, isPrivate: false };

      const repos = await prisma.repository.findMany({
        where: whereClause,
        orderBy: { createdAt: 'desc' },
      });
      res.json({ repositories: repos });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to list repositories' });
    }
  }

  /**
   * GET /api/repos/:id
   * Get single repository details
   */
  public static async getRepo(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const repo = await loadAuthorizedRepo(id, req, res);
      if (!repo) return;

      res.json({ repository: repo });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to fetch repository' });
    }
  }

  /**
   * GET /api/repos/:id/status
   * Get real-time ingestion status
   */
  public static async getRepoStatus(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const repo = await loadAuthorizedRepo(id, req, res);
      if (!repo) return;

      const queue = IngestionQueue.getInstance();
      const liveProgress = queue.getProgress(id);

      if (liveProgress) {
        res.json({ progress: liveProgress });
        return;
      }

      res.json({
        progress: {
          repositoryId: repo.id,
          status: repo.status,
          progress: repo.progress,
          stage: repo.progressStage,
          totalFiles: repo.fileCount,
          indexedFiles: repo.fileCount,
          totalChunks: repo.chunkCount,
          error: repo.errorMessage || undefined,
        },
      });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to fetch repository status' });
    }
  }

  /**
   * GET /api/repos/:id/status/stream
   * Server-Sent Events stream for live ingestion progress
   */
  public static async getRepoStatusStream(req: AuthenticatedRequest, res: Response): Promise<void> {
    const id = String(req.params.id);
    const repo = await loadAuthorizedRepo(id, req, res);
    if (!repo) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    const queue = IngestionQueue.getInstance();

    const cleanup = () => {
      queue.off('progress', onProgress);
    };

    const onProgress = (prog: any) => {
      if (prog.repositoryId === id) {
        res.write(`data: ${JSON.stringify(prog)}\n\n`);
        if (prog.status === 'ready' || prog.status === 'failed') {
          cleanup();
          res.end();
        }
      }
    };

    const currentProgress = queue.getProgress(id);
    if (currentProgress) {
      res.write(`data: ${JSON.stringify(currentProgress)}\n\n`);
      if (currentProgress.status === 'ready' || currentProgress.status === 'failed') {
        res.end();
        return;
      }
    }

    queue.on('progress', onProgress);
    req.on('close', cleanup);
  }

  /**
   * GET /api/repos/:id/files
   * Get file tree hierarchy
   */
  public static async getRepoFiles(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const repo = await loadAuthorizedRepo(id, req, res);
      if (!repo) return;

      const tree = repo.fileTree ? JSON.parse(repo.fileTree) : [];
      res.json({ files: tree });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to fetch repository files' });
    }
  }

  /**
   * GET /api/repos/:id/file
   * Fetch specific raw file content and metadata from GitHub
   */
  public static async getRepoFile(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const filePath = String(req.query.path || '');
      const refQuery = req.query.ref as string | undefined;

      if (!isValidFilePath(filePath)) {
        res.status(400).json({ error: 'Valid file path query parameter (?path=...) is required' });
        return;
      }

      if (refQuery !== undefined && (!SAFE_BRANCH_REGEX.test(refQuery) || refQuery.includes('..'))) {
        res.status(400).json({ error: 'Invalid ref query parameter' });
        return;
      }

      const repo = await loadAuthorizedRepo(id, req, res, true);
      if (!repo) return;

      const branch = refQuery || repo.defaultBranch || 'main';
      const repoWithUser = repo as typeof repo & { user?: { accessToken: string } | null };
      const rawStoredToken = repoWithUser.user?.accessToken || req.authUser?.accessToken;
      const userToken = rawStoredToken ? decryptSecret(rawStoredToken) : undefined;

      try {
        const fileDetails = await GitHubService.fetchFileWithDetails(
          repo.owner,
          repo.name,
          branch,
          filePath,
          userToken,
          repo.isPrivate
        );

        res.json(fileDetails);
      } catch (err: any) {
        const status = err.response?.status;
        if (status === 404) {
          res.status(404).json({
            error: 'File not found. This file may have been moved, renamed, or deleted on GitHub.',
            code: 'FILE_NOT_FOUND',
          });
          return;
        }
        if (status === 403) {
          res.status(403).json({
            error: 'GitHub API rate limit exceeded or access forbidden.',
            code: 'RATE_LIMIT_OR_FORBIDDEN',
            resetAt: err.response?.headers?.['x-ratelimit-reset'],
          });
          return;
        }
        if (status === 401) {
          res.status(401).json({
            error: 'GitHub OAuth token has expired or is invalid. Please reconnect your GitHub account.',
            code: 'UNAUTHORIZED',
          });
          return;
        }

        res.status(502).json({ error: 'Failed to fetch file content from GitHub' });
      }
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to load repository file' });
    }
  }

  /**
   * POST /api/repos/:id/summary
   * Trigger or retrieve architecture overview summary
   */
  public static async getSummary(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const repo = await loadAuthorizedRepo(id, req, res);
      if (!repo) return;

      const forceRefresh = req.body?.refresh === true;
      if (repo.summary && !forceRefresh) {
        res.json({ summary: repo.summary });
        return;
      }

      const summary = await LLMService.generateSummary(
        'You are an expert software architect. Provide a high-level architecture overview and summary of this repository.',
        `Repository: ${repo.owner}/${repo.name}\nDescription: ${repo.description || 'None'}\nLanguages: ${repo.languages || '{}'}`
      );

      if (summary && !summary.startsWith('Summary generation unavailable')) {
        await prisma.repository.update({
          where: { id },
          data: { summary },
        });
      }

      res.json({ summary });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to generate architecture summary' });
    }
  }

  /**
   * DELETE /api/repos/:id
   * Delete repository, chat history and vector index
   */
  public static async deleteRepo(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const id = String(req.params.id);
      const repo = await loadAuthorizedRepo(id, req, res);
      if (!repo) return;

      await VectorStoreService.deleteRepositoryVectors(id);

      await prisma.repository.delete({
        where: { id },
      });

      res.json({ message: 'Repository deleted successfully' });
    } catch (error: any) {
      res.status(500).json({ error: 'Failed to delete repository' });
    }
  }
}
