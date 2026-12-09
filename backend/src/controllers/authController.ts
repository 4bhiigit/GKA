import { Request, Response } from 'express';
import axios from 'axios';
import { prisma } from '../db/prisma';
import { config } from '../config';
import {
  consumeOAuthState,
  createOAuthState,
  decryptSecret,
  encryptSecret,
  parseCookies,
  signSessionToken,
} from '../utils/security';
import { AuthenticatedRequest, SESSION_COOKIE_NAME } from '../middleware/auth';

const OAUTH_STATE_COOKIE = 'gka_oauth_state';

function getCookieOptions(maxAgeMs: number) {
  const isHttps = config.frontendUrl.startsWith('https://');
  return {
    httpOnly: true,
    sameSite: (isHttps ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    maxAge: maxAgeMs,
    path: '/',
  };
}

export class AuthController {
  /**
   * GET /api/auth/github
   * Initiate GitHub OAuth redirect with single-use CSRF state
   */
  public static githubLogin(req: Request, res: Response): void {
    if (!config.githubClientId) {
      res.status(500).json({ error: 'GITHUB_CLIENT_ID is not configured in .env' });
      return;
    }

    const { state, nonce } = createOAuthState();
    res.cookie(OAUTH_STATE_COOKIE, nonce, getCookieOptions(10 * 60 * 1000));

    const redirectUri = `${config.frontendUrl}/auth/callback`;
    const githubAuthUrl =
      `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(config.githubClientId.trim())}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&scope=${encodeURIComponent('read:user repo user:email')}` +
      `&state=${encodeURIComponent(state)}`;

    res.redirect(githubAuthUrl);
  }

  /**
   * POST /api/auth/github/exchange
   * Validate CSRF state, exchange OAuth code for token, encrypt token at rest, and issue signed session JWT
   */
  public static async githubExchange(req: Request, res: Response): Promise<void> {
    try {
      const { code, state } = req.body || {};

      if (!code || typeof code !== 'string') {
        res.status(400).json({ error: 'Authorization code is required' });
        return;
      }

      if (!state || typeof state !== 'string') {
        res.status(400).json({ error: 'Missing OAuth state parameter', code: 'INVALID_OAUTH_STATE' });
        return;
      }

      const cookies = parseCookies(req.headers.cookie);
      const cookieNonce = cookies[OAUTH_STATE_COOKIE];
      res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });

      if (!consumeOAuthState(state, cookieNonce)) {
        res.status(400).json({
          error: 'Invalid or expired OAuth state. Please restart GitHub sign-in.',
          code: 'INVALID_OAUTH_STATE',
        });
        return;
      }

      if (!config.githubClientId || !config.githubClientSecret) {
        res.status(500).json({ error: 'GitHub OAuth Client ID or Secret is not configured in backend .env' });
        return;
      }

      // 1. Exchange code for access token with GitHub API
      const tokenResponse = await axios.post(
        'https://github.com/login/oauth/access_token',
        {
          client_id: config.githubClientId.trim(),
          client_secret: config.githubClientSecret.trim(),
          code: code.trim(),
          redirect_uri: `${config.frontendUrl}/auth/callback`,
        },
        {
          headers: {
            Accept: 'application/json',
          },
          timeout: 15000,
        }
      );

      const { access_token, error, error_description } = tokenResponse.data || {};

      if (error || !access_token) {
        console.error('[AuthController] Token exchange error from GitHub:', error || 'no_token');
        res.status(400).json({ error: error_description || error || 'Failed to obtain access token from GitHub' });
        return;
      }

      // 2. Fetch authenticated GitHub user details
      const userResponse = await axios.get('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${access_token}`,
          Accept: 'application/vnd.github.v3+json',
          'User-Agent': 'GitHub-Knowledge-Assistant',
        },
        timeout: 10000,
      });

      const userData = userResponse.data;
      if (!userData?.id || !userData?.login) {
        res.status(502).json({ error: 'Invalid user profile response from GitHub' });
        return;
      }

      const avatar = userData.avatar_url || `https://github.com/${userData.login}.png`;
      const encryptedAccessToken = encryptSecret(access_token);

      // 3. Upsert user in database with encrypted accessToken
      const user = await prisma.user.upsert({
        where: { githubId: String(userData.id) },
        update: {
          username: userData.login,
          name: userData.name || userData.login,
          avatarUrl: avatar,
          email: userData.email || undefined,
          accessToken: encryptedAccessToken,
        },
        create: {
          githubId: String(userData.id),
          username: userData.login,
          name: userData.name || userData.login,
          avatarUrl: avatar,
          email: userData.email || undefined,
          accessToken: encryptedAccessToken,
        },
      });

      // 4. Issue signed session JWT
      const sessionToken = signSessionToken({
        id: user.id,
        githubId: user.githubId,
        username: user.username,
      });

      res.cookie(SESSION_COOKIE_NAME, sessionToken, getCookieOptions(7 * 24 * 60 * 60 * 1000));

      res.json({
        user: {
          id: user.id,
          githubId: user.githubId,
          username: user.username,
          name: user.name,
          avatarUrl: user.avatarUrl || `https://github.com/${user.username}.png`,
          email: user.email,
          createdAt: user.createdAt,
        },
        token: sessionToken,
      });
    } catch (err: any) {
      console.error('[AuthController] OAuth Exchange Error:', err.response?.data?.message || err.message);
      res.status(500).json({ error: err.response?.data?.message || 'OAuth exchange failed' });
    }
  }

  /**
   * POST /api/auth/logout
   * Clear session cookie
   */
  public static logout(req: Request, res: Response): void {
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });
    res.json({ message: 'Signed out successfully' });
  }

  /**
   * GET /api/auth/me
   * Get current authenticated user (requires valid signed session token)
   */
  public static async getMe(req: AuthenticatedRequest, res: Response): Promise<void> {
    if (!req.authUser) {
      res.status(401).json({ user: null, error: 'Not authenticated' });
      return;
    }

    res.json({
      user: {
        id: req.authUser.id,
        githubId: req.authUser.githubId,
        username: req.authUser.username,
        name: req.authUser.name,
        avatarUrl: req.authUser.avatarUrl || `https://github.com/${req.authUser.username}.png`,
        email: req.authUser.email,
        createdAt: req.authUser.createdAt,
      },
    });
  }

  /**
   * GET /api/auth/user-repos
   * Fetch authenticated user's personal GitHub repositories for 1-click import
   */
  public static async getUserGitHubRepos(req: AuthenticatedRequest, res: Response): Promise<void> {
    try {
      const user = req.authUser;
      if (!user || !user.accessToken) {
        res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
        return;
      }

      const accessToken = decryptSecret(user.accessToken);
      if (!accessToken) {
        res.status(401).json({ error: 'GitHub session expired or invalid. Please sign in again.', code: 'GITHUB_TOKEN_INVALID' });
        return;
      }

      const reposResponse = await axios.get(
        'https://api.github.com/user/repos?sort=updated&per_page=100&type=all',
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'GitHub-Knowledge-Assistant',
          },
          timeout: 15000,
        }
      );

      const repos = (reposResponse.data || []).map((r: any) => ({
        id: r.id,
        name: r.name,
        fullName: r.full_name,
        owner: r.owner.login,
        description: r.description,
        isPrivate: r.private,
        htmlUrl: r.html_url,
        defaultBranch: r.default_branch || 'main',
        language: r.language,
        stars: r.stargazers_count,
        updatedAt: r.updated_at,
      }));

      res.json({ repos });
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 401) {
        res.status(401).json({
          error: 'GitHub authorization was revoked or expired. Please sign in with GitHub again.',
          code: 'GITHUB_TOKEN_INVALID',
        });
        return;
      }
      if (status === 403) {
        res.status(403).json({
          error: 'GitHub API access forbidden or rate limit exceeded.',
          code: 'RATE_LIMIT_OR_FORBIDDEN',
        });
        return;
      }
      console.error('[AuthController] getUserGitHubRepos error:', err.response?.data?.message || err.message);
      res.status(502).json({ error: 'Failed to fetch user repositories from GitHub' });
    }
  }
}
