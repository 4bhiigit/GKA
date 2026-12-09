import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db/prisma';
import { parseCookies, verifySessionToken } from '../utils/security';

export interface AuthenticatedUser {
  id: string;
  githubId: string;
  username: string;
  name: string | null;
  avatarUrl: string | null;
  email: string | null;
  accessToken: string;
  createdAt: Date;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

export const SESSION_COOKIE_NAME = 'gka_session';

export function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;
  }

  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }

  // Support EventSource / SSE query token ONLY as a verified signed JWT (never raw userId)
  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }

  return null;
}

async function resolveAuthenticatedUser(req: Request): Promise<AuthenticatedUser | null> {
  const token = extractSessionToken(req);
  if (!token) return null;

  const payload = verifySessionToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      githubId: true,
      username: true,
      name: true,
      avatarUrl: true,
      email: true,
      accessToken: true,
      createdAt: true,
    },
  });

  return user;
}

/**
 * Populate req.authUser if a valid signed session token is present.
 * Rejects malformed/expired tokens only on routes that explicitly require auth.
 */
export async function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    req.authUser = (await resolveAuthenticatedUser(req)) || undefined;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Require a valid, verified signed session token.
 */
export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in with GitHub.', code: 'UNAUTHORIZED' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Verify that the current caller has access to a repository record.
 * - Private repos or user-owned repos require the owning user's valid session.
 * - Unowned public repos (userId === null && !isPrivate) are accessible in guest mode.
 */
export function hasRepositoryAccess(
  repo: { userId: string | null; isPrivate: boolean },
  authUser?: AuthenticatedUser
): boolean {
  if (repo.isPrivate || repo.userId !== null) {
    return !!authUser && repo.userId === authUser.id;
  }
  return true;
}
