import { Repository, IngestionProgress, FileNode, ChatMessage, Citation, User, GitHubUserRepo, RepoFileContent } from './types';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api';
const TOKEN_STORAGE_KEY = 'gka_token';
const USER_STORAGE_KEY = 'gka_user';
const LEGACY_USER_ID_KEY = 'gka_user_id';

export class ApiRequestError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
  }
}

export function getBackendOrigin(): string {
  if (API_BASE === '/api' || API_BASE === '/api/') {
    return '';
  }
  return API_BASE.replace(/\/api\/?$/, '');
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredSession(token: string, user: User): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(LEGACY_USER_ID_KEY);
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
}

export function clearStoredSession(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  localStorage.removeItem(LEGACY_USER_ID_KEY);
}

function getAuthHeaders(tokenOverride?: string): Record<string, string> {
  const token = tokenOverride || getStoredToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

function decodeBase64Utf8(base64Str: string): string {
  const clean = base64Str.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export async function fetchHealth(): Promise<any> {
  const res = await fetch(`${API_BASE}/health`);
  return res.json();
}

// Authentication API
export async function exchangeGitHubCode(code: string, state: string): Promise<{ user: User; token: string }> {
  const res = await fetch(`${API_BASE}/auth/github/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ code, state }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiRequestError(data.error || 'Failed to exchange GitHub code', res.status, data.code);
  }
  return data;
}

export async function logoutSession(): Promise<void> {
  try {
    await fetch(`${API_BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'include',
      headers: getAuthHeaders(),
    });
  } catch {
    // Ignore network failures during client sign-out
  } finally {
    clearStoredSession();
  }
}

export async function fetchCurrentUser(): Promise<User | null> {
  try {
    const token = getStoredToken();
    if (!token) {
      localStorage.removeItem(LEGACY_USER_ID_KEY);
      return null;
    }

    const res = await fetch(`${API_BASE}/auth/me`, {
      headers: getAuthHeaders(token),
      credentials: 'include',
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.user || null;
  } catch {
    return null;
  }
}

export async function fetchUserGitHubRepos(): Promise<GitHubUserRepo[]> {
  const res = await fetch(`${API_BASE}/auth/user-repos`, {
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiRequestError(
      data.error || 'Failed to fetch personal GitHub repositories',
      res.status,
      data.code
    );
  }
  return data.repos || [];
}

// Repositories API
export async function fetchRepos(): Promise<Repository[]> {
  const res = await fetch(`${API_BASE}/repos`, {
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  if (!res.ok) throw new Error('Failed to fetch repositories');
  const data = await res.json();
  return data.repositories || [];
}

export async function fetchRepo(id: string): Promise<Repository> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}`, {
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError(data.error || 'Failed to fetch repository', res.status, data.code);
  return data.repository;
}

export async function importRepository(
  githubUrl: string,
  branch?: string
): Promise<{ repository: Repository; message: string }> {
  const res = await fetch(`${API_BASE}/repos/import`, {
    method: 'POST',
    headers: getAuthHeaders(),
    credentials: 'include',
    body: JSON.stringify({ githubUrl, branch }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError(data.error || 'Failed to import repository', res.status, data.code);
  return data;
}

export async function fetchRepoStatus(id: string): Promise<IngestionProgress> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}/status`, {
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  if (!res.ok) throw new Error('Failed to fetch repository status');
  const data = await res.json();
  return data.progress;
}

export async function fetchRepoFiles(id: string): Promise<FileNode[]> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}/files`, {
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError(data.error || 'Failed to fetch files', res.status, data.code);
  return data.files || [];
}

export async function fetchRepoFile(
  id: string,
  filePath: string,
  branch: string = 'main',
  isPrivate: boolean = false,
  owner?: string,
  repoName?: string
): Promise<RepoFileContent> {
  const language = detectLanguageFromPath(filePath);
  const encodedPath = filePath.split('/').map((s) => encodeURIComponent(s)).join('/');

  // Use authenticated backend first for private repos or signed-in users
  if (isPrivate || getStoredToken()) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 12000);
    try {
      const params = new URLSearchParams({ path: filePath });
      if (branch) params.append('ref', branch);

      const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}/file?${params.toString()}`, {
        headers: getAuthHeaders(),
        credentials: 'include',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => null);
      if (res.ok && data && typeof data.content === 'string') {
        return data;
      }
      if (isPrivate || res.status === 401 || res.status === 403 || res.status === 404) {
        throw new ApiRequestError(
          data?.error || `Failed to load ${filePath}`,
          res.status,
          data?.code
        );
      }
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (isPrivate || err instanceof ApiRequestError) {
        throw err;
      }
      console.warn('Backend file fetch failed, attempting public CDN fallback:', err);
    }
  }

  // Public repository fallbacks (when guest mode or unauthenticated)
  if (!isPrivate && owner && repoName) {
    try {
      const jsDelivrUrl = `https://cdn.jsdelivr.net/gh/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}@${encodeURIComponent(branch)}/${encodedPath}`;
      const cdnRes = await fetch(jsDelivrUrl);
      if (cdnRes.ok) {
        const text = await cdnRes.text();
        return {
          path: filePath,
          content: text,
          size: text.length,
          encoding: 'utf-8',
          language,
          isBinary: false,
        };
      }
    } catch (cdnErr) {
      console.warn('jsDelivr CDN fetch error, falling back:', cdnErr);
    }

    try {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
      const apiRes = await fetch(apiUrl);
      if (apiRes.ok) {
        const data = await apiRes.json();
        if (data && data.content && data.encoding === 'base64') {
          const decoded = decodeBase64Utf8(data.content);
          return {
            path: filePath,
            content: decoded,
            size: data.size || decoded.length,
            encoding: 'utf-8',
            language,
            isBinary: false,
          };
        }
      }
    } catch (apiErr) {
      console.warn('GitHub API fetch error, falling back:', apiErr);
    }
  }

  // Final backend attempt for guest public repos
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);
  try {
    const params = new URLSearchParams({ path: filePath });
    if (branch) params.append('ref', branch);

    const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}/file?${params.toString()}`, {
      headers: getAuthHeaders(),
      credentials: 'include',
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data = await res.json().catch(() => null);
    if (res.ok && data && typeof data.content === 'string') {
      return data;
    }
    throw new ApiRequestError(
      data?.error || `Unable to load ${filePath}. The file may have been moved, renamed, or deleted on GitHub.`,
      res.status,
      data?.code
    );
  } catch (err: any) {
    clearTimeout(timeoutId);
    if (err instanceof ApiRequestError) throw err;
    throw new ApiRequestError(
      `Unable to load ${filePath}. The file may have been moved, renamed, or deleted on GitHub.`
    );
  }
}

function detectLanguageFromPath(filePath: string): string {
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    ts: 'typescript',
    tsx: 'tsx',
    js: 'javascript',
    jsx: 'jsx',
    py: 'python',
    go: 'go',
    rs: 'rust',
    java: 'java',
    c: 'c',
    cpp: 'cpp',
    cs: 'csharp',
    rb: 'ruby',
    php: 'php',
    html: 'html',
    css: 'css',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    md: 'markdown',
    sql: 'sql',
    sh: 'shell',
    dockerfile: 'dockerfile',
  };
  return map[ext] || 'text';
}

export async function fetchRepoSummary(id: string, refresh: boolean = false): Promise<string> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}/summary`, {
    method: 'POST',
    headers: getAuthHeaders(),
    credentials: 'include',
    body: JSON.stringify({ refresh }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError(data.error || 'Failed to generate summary', res.status, data.code);
  return data.summary || '';
}

export async function deleteRepository(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiRequestError(data.error || 'Failed to delete repository', res.status, data.code);
  }
}

export async function fetchChatHistory(repositoryId: string): Promise<ChatMessage[]> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(repositoryId)}/chats`, {
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError(data.error || 'Failed to fetch chat history', res.status, data.code);
  return data.chats || [];
}

export async function clearChatHistory(repositoryId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/repos/${encodeURIComponent(repositoryId)}/chats`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
    credentials: 'include',
  });
  if (!res.ok) throw new Error('Failed to clear chat history');
}

/**
 * Stream chat completions using Server-Sent Events (SSE)
 */
export async function streamChat(
  repositoryId: string,
  message: string,
  onToken: (token: string) => void,
  onCitations: (citations: Citation[]) => void,
  onDone: () => void,
  onError: (err: string, code?: string) => void
): Promise<() => void> {
  const controller = new AbortController();

  try {
    const headers = getAuthHeaders();
    headers['Accept'] = 'text/event-stream';

    const response = await fetch(`${API_BASE}/chat`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify({ repositoryId, message }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({ error: 'Chat request failed' }));
      const code = errData.code || (response.status === 404 ? 'NOT_FOUND' : undefined);
      onError(errData.error || `HTTP Error ${response.status}`, code);
      return () => {};
    }

    const reader = response.body?.getReader();
    if (!reader) {
      onError('Response body is not readable');
      return () => {};
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let currentEvent = 'message';
    let doneCalled = false;

    const finishOnce = () => {
      if (!doneCalled) {
        doneCalled = true;
        onDone();
      }
    };

    (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) {
              currentEvent = 'message';
              continue;
            }

            if (trimmed.startsWith('event:')) {
              currentEvent = trimmed.slice(6).trim();
              continue;
            }

            if (trimmed.startsWith('data:')) {
              const dataStr = trimmed.slice(5).trim();
              try {
                const data = JSON.parse(dataStr);
                if (currentEvent === 'citations') {
                  onCitations(data as Citation[]);
                } else if (currentEvent === 'token') {
                  if (data.token) onToken(data.token);
                } else if (currentEvent === 'done') {
                  finishOnce();
                } else if (currentEvent === 'error') {
                  onError(data.error || 'Chat stream error');
                }
              } catch {
                if (currentEvent === 'token') {
                  onToken(dataStr);
                }
              }
            }
          }
        }
        finishOnce();
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          onError(err.message || 'Stream read error');
        }
      }
    })();
  } catch (err: any) {
    if (err.name !== 'AbortError') {
      onError(err.message || 'Failed to connect to chat API');
    }
  }

  return () => controller.abort();
}
