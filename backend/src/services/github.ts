import axios, { AxiosRequestConfig } from 'axios';
import crypto from 'crypto';
import { config } from '../config';
import { RepoFile } from '../types';

export interface GitHubRepoMetadata {
  owner: string;
  name: string;
  defaultBranch: string;
  description: string;
  language: string;
  stars: number;
  isPrivate: boolean;
}

const VALID_GITHUB_SEGMENT = /^[A-Za-z0-9_.-]+$/;
const MAX_CACHE_ENTRIES = 500;

// Set of allowed programming & configuration file extensions
const ALLOWED_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs',
  'py', 'pyw',
  'java', 'kt', 'kts', 'scala',
  'go',
  'rs',
  'c', 'cpp', 'cc', 'cxx', 'h', 'hpp',
  'cs',
  'php',
  'rb',
  'swift',
  'html', 'htm', 'css', 'scss', 'sass', 'less',
  'vue', 'svelte',
  'json', 'yaml', 'yml', 'toml', 'env',
  'md', 'markdown', 'mdx', 'txt',
  'sql', 'prisma',
  'sh', 'bash', 'zsh', 'bat', 'ps1',
  'dockerfile', 'makefile', 'graphql', 'proto',
  'readme', 'license', 'contributing', 'changelog',
]);

// Directories and file patterns to ignore
const IGNORED_PATHS = [
  'node_modules/', '.git/', '.github/', 'dist/', 'build/', '.next/', 'out/',
  'coverage/', '.nyc_output/', '__pycache__/', '.pytest_cache/', 'venv/', '.venv/',
  'env/', '.idea/', '.vscode/', 'target/', 'bin/', 'obj/', 'vendor/', '.turbo/',
  'packages/*/node_modules/', '.cache/'
];

const IGNORED_EXACT_FILES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb',
  'cargo.lock', 'gemfile.lock', 'poetry.lock', 'composer.lock',
  'ds_store', '.ds_store', 'thumbs.db'
]);

function encodeGitHubPath(filePath: string): string {
  return filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export class GitHubService {
  private static getHeaders(customToken?: string, useGlobalFallback: boolean = true) {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'GitHub-Knowledge-Assistant',
    };
    const token = customToken || (useGlobalFallback ? config.githubToken : '');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  }

  private static async githubGet(url: string, options: AxiosRequestConfig = {}, customToken?: string) {
    try {
      return await axios.get(url, {
        ...options,
        headers: {
          ...this.getHeaders(customToken),
          ...(options.headers || {}),
        },
      });
    } catch (error: any) {
      if (!customToken && config.githubToken && error.response?.status === 401) {
        console.warn('[GitHubService] Global GITHUB_TOKEN returned 401; retrying unauthenticated for public request.');
        return axios.get(url, {
          ...options,
          headers: {
            ...this.getHeaders(undefined, false),
            ...(options.headers || {}),
          },
        });
      }
      throw error;
    }
  }

  /**
   * Strictly parse and validate owner and repository name from a GitHub URL
   */
  public static parseRepoUrl(rawUrl: string): { owner: string; name: string } {
    if (!rawUrl || typeof rawUrl !== 'string') {
      throw new Error('Invalid GitHub repository URL. Format: https://github.com/owner/repo');
    }

    const trimmed = rawUrl.trim();
    let parsed: URL;
    try {
      const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      parsed = new URL(withScheme);
    } catch {
      throw new Error('Invalid GitHub repository URL format. Example: https://github.com/owner/repo');
    }

    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      throw new Error('Only github.com repository URLs are allowed');
    }
    if (parsed.username || parsed.password || parsed.port) {
      throw new Error('Invalid GitHub repository URL');
    }

    const parts = parsed.pathname
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '')
      .split('/')
      .filter(Boolean);

    if (parts.length < 2) {
      throw new Error('Invalid GitHub repository URL. Format: https://github.com/owner/repo');
    }

    const [owner, name] = parts;
    if (
      !VALID_GITHUB_SEGMENT.test(owner) ||
      !VALID_GITHUB_SEGMENT.test(name) ||
      owner === '.' ||
      owner === '..' ||
      name === '.' ||
      name === '..'
    ) {
      throw new Error('Invalid repository owner or name');
    }

    return { owner, name };
  }

  /**
   * Fetch repository metadata (default branch, description, etc.)
   */
  public static async getRepoMetadata(owner: string, repo: string, customToken?: string): Promise<GitHubRepoMetadata> {
    try {
      const response = await this.githubGet(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        { timeout: 15000 },
        customToken
      );

      return {
        owner: response.data.owner.login,
        name: response.data.name,
        defaultBranch: response.data.default_branch || 'main',
        description: response.data.description || '',
        language: response.data.language || 'Codebase',
        stars: response.data.stargazers_count || 0,
        isPrivate: !!response.data.private,
      };
    } catch (error: any) {
      const status = error.response?.status;
      if (status === 404) {
        throw new Error(`Repository ${owner}/${repo} not found or is private (sign in with GitHub to access private repos).`);
      }
      if (status === 401) {
        const err: any = new Error('GitHub token is expired or invalid. Please sign in with GitHub again.');
        err.statusCode = 401;
        throw err;
      }
      if (status === 403 && error.response?.headers['x-ratelimit-remaining'] === '0') {
        throw new Error('GitHub API rate limit exceeded. Please sign in with GitHub or configure GITHUB_TOKEN.');
      }
      throw new Error(`Failed to fetch repo metadata: ${error.message}`);
    }
  }

  /**
   * Fetch the full recursive file tree of the repository
   */
  public static async fetchRepoTree(owner: string, repo: string, branch: string, customToken?: string): Promise<RepoFile[]> {
    try {
      const response = await this.githubGet(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
        { timeout: 25000 },
        customToken
      );

      if (!response.data.tree || !Array.isArray(response.data.tree)) {
        throw new Error('Invalid tree response from GitHub API');
      }

      const allItems: any[] = response.data.tree;
      const filteredFiles: RepoFile[] = [];

      for (const item of allItems) {
        if (item.type !== 'blob') continue;

        const filePath: string = item.path;
        const normalizedPath = filePath.toLowerCase();

        if (IGNORED_PATHS.some((ignored) => normalizedPath.includes(ignored))) {
          continue;
        }

        const fileName = normalizedPath.split('/').pop() || '';
        if (IGNORED_EXACT_FILES.has(fileName)) {
          continue;
        }

        if (normalizedPath.endsWith('.min.js') || normalizedPath.endsWith('.min.css')) {
          continue;
        }

        const ext = fileName.includes('.') ? fileName.split('.').pop() || '' : fileName;
        if (!ALLOWED_EXTENSIONS.has(ext)) {
          continue;
        }

        if (item.size && item.size > config.maxFileSizeBytes) {
          continue;
        }

        filteredFiles.push({
          path: filePath,
          size: item.size || 0,
          type: 'blob',
          sha: item.sha,
          url: item.url,
          language: ext,
        });

        if (filteredFiles.length >= config.maxFilesPerRepo) {
          break;
        }
      }

      return filteredFiles;
    } catch (error: any) {
      const status = error.response?.status;
      if (status === 404) {
        throw new Error(`Failed to fetch tree for branch "${branch}". Verify repository and branch exist.`);
      }
      if (status === 401) {
        throw new Error('GitHub authorization expired or invalid while fetching repository tree.');
      }
      if (status === 403 && error.response?.headers?.['x-ratelimit-remaining'] === '0') {
        throw new Error('GitHub API rate limit exceeded while fetching repository tree.');
      }
      throw new Error(`GitHub tree fetch error: ${error.message}`);
    }
  }

  /**
   * Fetch raw content of a specific file from GitHub with retry
   */
  public static async fetchFileContent(
    owner: string,
    repo: string,
    branch: string,
    filePath: string,
    customToken?: string
  ): Promise<string> {
    const encodedPath = encodeGitHubPath(filePath);
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const encodedBranch = encodeURIComponent(branch);
    const rawUrl = `https://raw.githubusercontent.com/${encodedOwner}/${encodedRepo}/${encodedBranch}/${encodedPath}`;
    const maxRetries = 2;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await this.githubGet(
          rawUrl,
          {
            responseType: 'text',
            transformResponse: [(data) => data],
            timeout: 10000,
          },
          customToken
        );
        return typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
      } catch (err: any) {
        const status = err.response?.status;
        if (status === 401) {
          throw new Error('GitHub authorization expired or invalid while downloading files.');
        }

        if (attempt === maxRetries) {
          try {
            const apiRes = await this.githubGet(
              `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/contents/${encodedPath}?ref=${encodedBranch}`,
              { timeout: 10000 },
              customToken
            );
            if (apiRes.data && apiRes.data.content && apiRes.data.encoding === 'base64') {
              return Buffer.from(apiRes.data.content, 'base64').toString('utf-8');
            }
          } catch (apiErr: any) {
            if (apiErr.response?.status === 401) {
              throw new Error('GitHub authorization expired or invalid while downloading files.');
            }
            return '';
          }
          return '';
        }
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
    }
    return '';
  }

  private static fileDetailsCache = new Map<string, { data: any; expiresAt: number }>();

  private static setCache(key: string, data: any) {
    if (this.fileDetailsCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = this.fileDetailsCache.keys().next().value;
      if (oldestKey) this.fileDetailsCache.delete(oldestKey);
    }
    this.fileDetailsCache.set(key, { data, expiresAt: Date.now() + 5 * 60 * 1000 });
  }

  /**
   * Check if file is a binary/media format
   */
  public static isBinaryFile(filePath: string): boolean {
    const binaryExtensions = new Set([
      'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'ico', 'svg',
      'pdf', 'zip', 'tar', 'gz', '7z', 'rar',
      'exe', 'dll', 'so', 'dylib', 'wasm',
      'mp3', 'mp4', 'wav', 'ogg', 'mov', 'avi',
      'woff', 'woff2', 'ttf', 'eot', 'otf',
      'db', 'sqlite', 'sqlite3', 'bin', 'iso',
    ]);
    const ext = filePath.split('.').pop()?.toLowerCase() || '';
    return binaryExtensions.has(ext);
  }

  /**
   * Detect programming language from file path extension
   */
  public static detectLanguage(filePath: string): string {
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
      h: 'c',
      hpp: 'cpp',
      cs: 'csharp',
      rb: 'ruby',
      php: 'php',
      html: 'html',
      htm: 'html',
      css: 'css',
      scss: 'scss',
      sass: 'sass',
      less: 'less',
      json: 'json',
      yaml: 'yaml',
      yml: 'yaml',
      md: 'markdown',
      markdown: 'markdown',
      sql: 'sql',
      sh: 'shell',
      bash: 'shell',
      zsh: 'shell',
      dockerfile: 'dockerfile',
      env: 'shell',
      toml: 'toml',
      xml: 'xml',
      graphql: 'graphql',
      gql: 'graphql',
      prisma: 'prisma',
    };
    return map[ext] || 'text';
  }

  /**
   * Fetch detailed file metadata and content with bounded auth-scoped caching
   */
  public static async fetchFileWithDetails(
    owner: string,
    repo: string,
    branch: string,
    filePath: string,
    customToken?: string,
    isPrivate: boolean = false
  ): Promise<{
    path: string;
    content: string;
    size: number;
    encoding: string;
    language: string;
    sha?: string;
    isBinary: boolean;
  }> {
    const authScope = isPrivate && customToken
      ? `priv:${crypto.createHash('sha256').update(customToken).digest('hex').slice(0, 12)}`
      : isPrivate
      ? 'priv:none'
      : 'pub';
    const cacheKey = `${authScope}:${owner}/${repo}/${branch}:${filePath}`;
    const cached = this.fileDetailsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const isBinary = this.isBinaryFile(filePath);
    const language = this.detectLanguage(filePath);

    if (isBinary) {
      const result = {
        path: filePath,
        content: '',
        size: 0,
        encoding: 'binary',
        language,
        isBinary: true,
      };
      this.setCache(cacheKey, result);
      return result;
    }

    const encodedPath = encodeGitHubPath(filePath);
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const encodedBranch = encodeURIComponent(branch);

    try {
      const apiUrl = `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/contents/${encodedPath}?ref=${encodedBranch}`;
      const apiRes = await this.githubGet(apiUrl, { timeout: 10000 }, customToken);

      const data = apiRes.data;

      if (data && data.content && data.encoding === 'base64') {
        const decodedContent = Buffer.from(data.content, 'base64').toString('utf-8');
        const result = {
          path: filePath,
          content: decodedContent,
          size: data.size || decodedContent.length,
          encoding: 'utf-8',
          language,
          sha: data.sha,
          isBinary: false,
        };
        this.setCache(cacheKey, result);
        return result;
      }

      if (data && data.sha) {
        const blobRes = await this.githubGet(
          `https://api.github.com/repos/${encodedOwner}/${encodedRepo}/git/blobs/${encodeURIComponent(data.sha)}`,
          { timeout: 12000 },
          customToken
        );
        if (blobRes.data && blobRes.data.content && blobRes.data.encoding === 'base64') {
          const decodedContent = Buffer.from(blobRes.data.content, 'base64').toString('utf-8');
          const result = {
            path: filePath,
            content: decodedContent,
            size: blobRes.data.size || decodedContent.length,
            encoding: 'utf-8',
            language,
            sha: data.sha,
            isBinary: false,
          };
          this.setCache(cacheKey, result);
          return result;
        }
      }

      const rawContent = await this.fetchFileContent(owner, repo, branch, filePath, customToken);
      const result = {
        path: filePath,
        content: rawContent,
        size: rawContent.length,
        encoding: 'utf-8',
        language,
        isBinary: false,
      };
      this.setCache(cacheKey, result);
      return result;
    } catch (err: any) {
      if (err.response?.status !== 401 && err.response?.status !== 403 && err.response?.status !== 404) {
        try {
          const rawContent = await this.fetchFileContent(owner, repo, branch, filePath, customToken);
          if (rawContent) {
            const result = {
              path: filePath,
              content: rawContent,
              size: rawContent.length,
              encoding: 'utf-8',
              language,
              isBinary: false,
            };
            this.setCache(cacheKey, result);
            return result;
          }
        } catch {
          // Fall through to throw original error
        }
      }

      throw err;
    }
  }

  /**
   * Helper to build a clean JSON file tree hierarchy for frontend UI
   */
  public static buildFileTree(files: RepoFile[]): any[] {
    const root: any[] = [];

    files.forEach((file) => {
      const parts = file.path.split('/');
      let currentLevel = root;

      parts.forEach((part, index) => {
        const isFile = index === parts.length - 1;
        let existingPath = currentLevel.find((item: any) => item.name === part);

        if (!existingPath) {
          existingPath = {
            name: part,
            path: parts.slice(0, index + 1).join('/'),
            type: isFile ? 'file' : 'directory',
            size: isFile ? file.size : undefined,
            children: isFile ? undefined : [],
          };
          currentLevel.push(existingPath);
        }

        if (!isFile) {
          currentLevel = existingPath.children;
        }
      });
    });

    return root;
  }
}
