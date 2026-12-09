import axios, { AxiosRequestConfig } from 'axios';
import crypto from 'crypto';
import zlib from 'zlib';
import { config } from '../config';
import { RepoFile } from '../types';

const MAX_ARCHIVE_COMPRESSED_BYTES = 25 * 1024 * 1024;
const MAX_ARCHIVE_DECOMPRESSED_BYTES = 80 * 1024 * 1024;
const MAX_ARCHIVE_CACHE_REPOS = 4;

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

function readNullTerminatedAscii(buf: Buffer, start: number, end: number): string {
  const slice = buf.subarray(start, end);
  const zeroIdx = slice.indexOf(0);
  return slice.subarray(0, zeroIdx === -1 ? slice.length : zeroIdx).toString('utf8');
}

function parsePaxPath(data: Buffer): string | null {
  let offset = 0;
  while (offset < data.length) {
    const spaceIdx = data.indexOf(0x20, offset);
    if (spaceIdx === -1) break;
    const len = parseInt(data.subarray(offset, spaceIdx).toString('ascii'), 10);
    if (!Number.isFinite(len) || len <= 0 || offset + len > data.length) break;
    const record = data.subarray(spaceIdx + 1, offset + len).toString('utf8').replace(/\n$/, '');
    if (record.startsWith('path=')) {
      return record.slice(5);
    }
    offset += len;
  }
  return null;
}

function isRateLimitError(error: any): boolean {
  const status = error?.response?.status;
  if (status === 429) return true;
  if (status !== 403) return false;
  const remaining = error?.response?.headers?.['x-ratelimit-remaining'];
  const message = String(error?.response?.data?.message || error?.message || '').toLowerCase();
  return remaining === '0' || message.includes('rate limit');
}

function evaluateEligibleFile(filePath: string, size: number): { ext: string } | null {
  if (!filePath || filePath.includes('\0') || filePath.startsWith('/') || filePath.startsWith('\\')) {
    return null;
  }
  const normalizedPath = filePath.toLowerCase();
  if (normalizedPath.split('/').some((seg) => seg === '..' || seg === '.')) {
    return null;
  }
  if (IGNORED_PATHS.some((ignored) => normalizedPath.includes(ignored))) {
    return null;
  }

  const fileName = normalizedPath.split('/').pop() || '';
  if (IGNORED_EXACT_FILES.has(fileName)) {
    return null;
  }
  if (normalizedPath.endsWith('.min.js') || normalizedPath.endsWith('.min.css')) {
    return null;
  }

  const ext = fileName.includes('.') ? fileName.split('.').pop() || '' : fileName;
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return null;
  }
  if (size > config.maxFileSizeBytes) {
    return null;
  }

  return { ext };
}

export class GitHubService {
  private static globalTokenRejected = false;
  private static publicArchiveCache = new Map<
    string,
    { tree: RepoFile[]; contents: Map<string, string>; expiresAt: number }
  >();

  private static getHeaders(customToken?: string, useGlobalFallback: boolean = true) {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.v3+json',
      'User-Agent': 'GitHub-Knowledge-Assistant',
    };
    const token = customToken || (useGlobalFallback && !this.globalTokenRejected ? config.githubToken : '');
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
      if (!customToken && config.githubToken && !this.globalTokenRejected && error.response?.status === 401) {
        this.globalTokenRejected = true;
        console.warn('[GitHubService] Global GITHUB_TOKEN returned 401; switching to unauthenticated public requests.');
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

  private static getCachedPublicArchive(owner: string, repo: string, branch: string) {
    const key = `${owner.toLowerCase()}/${repo.toLowerCase()}@${branch}`;
    const cached = this.publicArchiveCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached;
    }
    if (cached) {
      this.publicArchiveCache.delete(key);
    }
    return null;
  }

  private static async fetchPublicMetadataFallback(owner: string, repo: string): Promise<GitHubRepoMetadata> {
    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const refsUrl = `https://github.com/${encodedOwner}/${encodedRepo}.git/info/refs?service=git-upload-pack`;

    try {
      const response = await axios.get(refsUrl, {
        responseType: 'text',
        transformResponse: [(data) => data],
        timeout: 12000,
        headers: { 'User-Agent': 'git/2.40.0' },
      });

      const body = typeof response.data === 'string' ? response.data : '';
      const symrefMatch = body.match(/symref=HEAD:refs\/heads\/([^\s\0]+)/);
      const defaultBranch = symrefMatch?.[1] || 'main';

      return {
        owner,
        name: repo,
        defaultBranch,
        description: '',
        language: 'Codebase',
        stars: 0,
        isPrivate: false,
      };
    } catch (err: any) {
      const status = err?.response?.status;
      if (status === 401 || status === 403 || status === 404) {
        throw new Error(`Repository ${owner}/${repo} not found or is private (sign in with GitHub to access private repos).`);
      }
      throw err;
    }
  }

  private static async fetchPublicArchiveFallback(
    owner: string,
    repo: string,
    branch: string
  ): Promise<{ tree: RepoFile[]; contents: Map<string, string> }> {
    const existing = this.getCachedPublicArchive(owner, repo, branch);
    if (existing) {
      return existing;
    }

    const encodedOwner = encodeURIComponent(owner);
    const encodedRepo = encodeURIComponent(repo);
    const encodedBranch = encodeURIComponent(branch);
    const candidateUrls = [
      `https://codeload.github.com/${encodedOwner}/${encodedRepo}/tar.gz/refs/heads/${encodedBranch}`,
      `https://codeload.github.com/${encodedOwner}/${encodedRepo}/tar.gz/${encodedBranch}`,
    ];

    let compressedBuffer: Buffer | null = null;
    let lastError: any = null;
    for (const url of candidateUrls) {
      try {
        const res = await axios.get(url, {
          responseType: 'arraybuffer',
          timeout: 25000,
          maxContentLength: MAX_ARCHIVE_COMPRESSED_BYTES,
          maxBodyLength: MAX_ARCHIVE_COMPRESSED_BYTES,
          headers: { 'User-Agent': 'GitHub-Knowledge-Assistant' },
        });
        compressedBuffer = Buffer.from(res.data);
        break;
      } catch (err: any) {
        lastError = err;
      }
    }

    if (!compressedBuffer) {
      if (lastError?.response?.status === 404) {
        throw new Error(`Failed to fetch tree for branch "${branch}". Verify repository and branch exist.`);
      }
      throw new Error(`Failed to download public archive fallback: ${lastError?.message || 'unknown error'}`);
    }

    const tarBuffer = zlib.gunzipSync(compressedBuffer, {
      maxOutputLength: MAX_ARCHIVE_DECOMPRESSED_BYTES,
    });

    const tree: RepoFile[] = [];
    const contents = new Map<string, string>();
    let offset = 0;
    let paxPath: string | null = null;
    let gnuLongPath: string | null = null;

    while (offset + 512 <= tarBuffer.length) {
      const header = tarBuffer.subarray(offset, offset + 512);
      offset += 512;

      if (header.every((b) => b === 0)) break;

      const name = readNullTerminatedAscii(header, 0, 100);
      const sizeStr = readNullTerminatedAscii(header, 124, 136).trim();
      const size = parseInt(sizeStr, 8) || 0;
      const typeFlag = String.fromCharCode(header[156] || 48);
      const prefix = readNullTerminatedAscii(header, 345, 500);
      const rawEntryPath = prefix ? `${prefix}/${name}` : name;

      const paddedSize = Math.ceil(size / 512) * 512;
      if (offset + size > tarBuffer.length) break;
      const data = tarBuffer.subarray(offset, offset + size);
      offset += paddedSize;

      if (typeFlag === 'x') {
        paxPath = parsePaxPath(data);
        continue;
      }
      if (typeFlag === 'L') {
        gnuLongPath = data.toString('utf8').replace(/\0+$/, '');
        continue;
      }

      const fullEntryPath = paxPath || gnuLongPath || rawEntryPath;
      paxPath = null;
      gnuLongPath = null;

      if (typeFlag !== '0' && typeFlag !== '\0') {
        continue;
      }

      const slashIdx = fullEntryPath.indexOf('/');
      const relPath = slashIdx === -1 ? fullEntryPath : fullEntryPath.slice(slashIdx + 1);
      const eligible = evaluateEligibleFile(relPath, size);
      if (!eligible) continue;

      tree.push({
        path: relPath,
        size,
        type: 'blob',
        sha: '',
        url: '',
        language: eligible.ext,
      });
      contents.set(relPath, data.toString('utf8'));

      if (tree.length >= config.maxFilesPerRepo) {
        break;
      }
    }

    if (this.publicArchiveCache.size >= MAX_ARCHIVE_CACHE_REPOS) {
      const oldestKey = this.publicArchiveCache.keys().next().value;
      if (oldestKey) this.publicArchiveCache.delete(oldestKey);
    }
    const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}@${branch}`;
    const entry = { tree, contents, expiresAt: Date.now() + 10 * 60 * 1000 };
    this.publicArchiveCache.set(cacheKey, entry);
    return entry;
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
      if (isRateLimitError(error)) {
        if (!customToken) {
          console.warn(`[GitHubService] API rate limited on metadata for ${owner}/${repo}; falling back to public git refs.`);
          try {
            return await this.fetchPublicMetadataFallback(owner, repo);
          } catch (fallbackErr: any) {
            if (fallbackErr?.message?.includes('not found or is private')) {
              throw fallbackErr;
            }
          }
        }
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
        const size = item.size || 0;
        const eligible = evaluateEligibleFile(filePath, size);
        if (!eligible) {
          continue;
        }

        filteredFiles.push({
          path: filePath,
          size,
          type: 'blob',
          sha: item.sha,
          url: item.url,
          language: eligible.ext,
        });

        if (filteredFiles.length >= config.maxFilesPerRepo) {
          break;
        }
      }

      return filteredFiles;
    } catch (error: any) {
      const status = error.response?.status;
      if (isRateLimitError(error)) {
        if (!customToken) {
          console.warn(`[GitHubService] API rate limited on tree for ${owner}/${repo}@${branch}; falling back to public tarball.`);
          const archive = await this.fetchPublicArchiveFallback(owner, repo, branch);
          return archive.tree;
        }
        throw new Error('GitHub API rate limit exceeded while fetching repository tree.');
      }
      if (status === 404) {
        throw new Error(`Failed to fetch tree for branch "${branch}". Verify repository and branch exist.`);
      }
      if (status === 401) {
        throw new Error('GitHub authorization expired or invalid while fetching repository tree.');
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
    if (!customToken) {
      const archived = this.getCachedPublicArchive(owner, repo, branch);
      if (archived?.contents.has(filePath)) {
        return archived.contents.get(filePath) || '';
      }
    }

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
      const status = err.response?.status;
      const canFallbackPublicRaw =
        !isPrivate &&
        status !== 401 &&
        status !== 404 &&
        (status !== 403 || isRateLimitError(err));

      if (canFallbackPublicRaw) {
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
