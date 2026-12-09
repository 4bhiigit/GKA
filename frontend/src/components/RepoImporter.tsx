'use client';

import React, { useState, useEffect } from 'react';
import { X, Github, ArrowRight, Loader2, Lock, Search, FolderGit2, AlertCircle } from 'lucide-react';
import { importRepository, fetchRepo, fetchRepoStatus, fetchUserGitHubRepos, getBackendOrigin } from '../lib/api';
import { Repository, IngestionProgress, User, GitHubUserRepo } from '../lib/types';

interface RepoImporterProps {
  isOpen: boolean;
  user: User | null;
  initialUrl?: string;
  initialBranch?: string;
  autoStart?: boolean;
  onClose: () => void;
  onSuccess: (repo: Repository) => void;
}

const SAMPLE_REPOS = [
  { name: 'expressjs/express-paginate', url: 'https://github.com/expressjs/express-paginate', label: 'express-paginate' },
  { name: 'octocat/Hello-World', url: 'https://github.com/octocat/Hello-World', label: 'Hello-World' },
  { name: 'fastify/fastify-jwt', url: 'https://github.com/fastify/fastify-jwt', label: 'fastify-jwt' },
];

export const RepoImporter: React.FC<RepoImporterProps> = ({
  isOpen,
  user,
  initialUrl,
  initialBranch,
  autoStart = false,
  onClose,
  onSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'url' | 'my-repos'>('url');
  const [url, setUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [initialRepo, setInitialRepo] = useState<Repository | null>(null);
  const [progressData, setProgressData] = useState<IngestionProgress | null>(null);

  const [userRepos, setUserRepos] = useState<GitHubUserRepo[]>([]);
  const [loadingUserRepos, setLoadingUserRepos] = useState(false);
  const [userReposError, setUserReposError] = useState<string | null>(null);
  const [repoSearch, setRepoSearch] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    if (initialUrl) {
      setActiveTab('url');
      setUrl(initialUrl);
      setBranch(initialBranch || '');
      if (autoStart) {
        handleSubmit(initialUrl, initialBranch);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialUrl, initialBranch, autoStart]);

  useEffect(() => {
    if (isOpen && user && activeTab === 'my-repos' && userRepos.length === 0 && !userReposError) {
      setLoadingUserRepos(true);
      setUserReposError(null);
      fetchUserGitHubRepos()
        .then((repos) => setUserRepos(repos))
        .catch((err: any) => {
          console.error('Failed to load user repos:', err);
          setUserReposError(err.message || 'Failed to load GitHub repositories');
        })
        .finally(() => setLoadingUserRepos(false));
    }
  }, [isOpen, user, activeTab, userRepos.length, userReposError]);

  useEffect(() => {
    let interval: any = null;

    if (activeJobId && loading) {
      interval = setInterval(async () => {
        try {
          const status = await fetchRepoStatus(activeJobId);
          setProgressData(status);

          if (status.status === 'ready') {
            clearInterval(interval);
            setLoading(false);
            try {
              const readyRepo = await fetchRepo(activeJobId);
              onSuccess(readyRepo);
            } catch {
              if (initialRepo) {
                onSuccess({
                  ...initialRepo,
                  status: 'ready',
                  progress: 100,
                  progressStage: 'Ready',
                  fileCount: status.totalFiles,
                  chunkCount: status.totalChunks,
                });
              }
            }
          } else if (status.status === 'failed') {
            clearInterval(interval);
            setLoading(false);
            setError(status.error || 'Repository indexing failed');
          }
        } catch (err: any) {
          console.error('Status poll error:', err);
        }
      }, 1200);
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [activeJobId, loading, initialRepo, onSuccess]);

  if (!isOpen) return null;

  const handleSubmit = async (targetUrl?: string, targetBranch?: string) => {
    const urlToImport = targetUrl || url;
    if (!urlToImport.trim()) return;

    setError(null);
    setLoading(true);
    setProgressData({
      repositoryId: '',
      status: 'indexing',
      progress: 5,
      stage: 'Connecting to GitHub API',
      totalFiles: 0,
      indexedFiles: 0,
      totalChunks: 0,
    });

    try {
      const res = await importRepository(urlToImport.trim(), targetBranch || branch.trim() || undefined);
      setInitialRepo(res.repository);
      setActiveJobId(res.repository.id);

      if (res.repository.status === 'ready') {
        setLoading(false);
        onSuccess(res.repository);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to import repository');
      setLoading(false);
    }
  };

  const filteredUserRepos = userRepos.filter(
    (r) =>
      r.name.toLowerCase().includes(repoSearch.toLowerCase()) ||
      r.fullName.toLowerCase().includes(repoSearch.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-deep/80">
      <div className="relative w-full max-w-xl bg-card border border-[#ededed]/[0.12] rounded-2xl p-6 shadow-[0_24px_64px_rgba(0,0,0,0.6)] overflow-hidden max-h-[90vh] flex flex-col animate-modal-enter">
        {!loading && (
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center absolute top-5 right-5 rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        )}

        <div className="flex items-center gap-3 mb-5 shrink-0 pr-8">
          <div className="w-10 h-10 rounded-lg bg-deep border border-[#ededed]/[0.08] flex items-center justify-center text-ink-secondary shrink-0">
            <FolderGit2 className="w-5 h-5" strokeWidth={1.5} />
          </div>
          <div>
            <h2 className="text-base font-medium text-ink-primary">
              Import repository
            </h2>
            <p className="text-xs text-ink-secondary">
              Index source code for semantic search and cited Q&A
            </p>
          </div>
        </div>

        {!loading && user && (
          <div className="flex items-center gap-1 border-b border-[#ededed]/[0.08] mb-5 shrink-0">
            <button
              onClick={() => setActiveTab('url')}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors duration-150 ease-craft ${
                activeTab === 'url'
                  ? 'border-[#ededed] text-ink-primary'
                  : 'border-transparent text-ink-muted hover:text-ink-secondary'
              }`}
            >
              GitHub URL
            </button>
            <button
              onClick={() => {
                setUserReposError(null);
                setActiveTab('my-repos');
              }}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors duration-150 ease-craft flex items-center gap-2 ${
                activeTab === 'my-repos'
                  ? 'border-[#ededed] text-ink-primary'
                  : 'border-transparent text-ink-muted hover:text-ink-secondary'
              }`}
            >
              <Github className="w-4 h-4" strokeWidth={1.5} />
              <span>Your repositories</span>
              {userRepos.length > 0 && (
                <span className="text-xs font-mono tabular-nums text-ink-muted">
                  {userRepos.length}
                </span>
              )}
            </button>
          </div>
        )}

        {!loading && activeTab === 'url' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit();
            }}
            className="space-y-4 overflow-y-auto"
          >
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-2">
                Repository URL
              </label>
              <div className="relative">
                <Github className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
                <input
                  type="text"
                  placeholder="https://github.com/owner/repo"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  className="w-full h-10 bg-deep border border-[#ededed]/[0.08] focus:border-[#ededed]/25 rounded-lg pl-9 pr-3 text-ink-primary placeholder-ink-muted text-xs focus:outline-none transition-colors duration-150 ease-craft font-mono"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-2">
                Branch <span className="text-ink-muted font-normal">(optional)</span>
              </label>
              <input
                type="text"
                placeholder="Default branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full h-10 bg-deep border border-[#ededed]/[0.08] focus:border-[#ededed]/25 rounded-lg px-3 text-ink-primary placeholder-ink-muted text-xs focus:outline-none transition-colors duration-150 ease-craft font-mono"
              />
            </div>

            <div className="pt-1 space-y-2">
              <span className="text-xs text-ink-muted block">
                Sample repositories
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {SAMPLE_REPOS.map((sample) => (
                  <button
                    key={sample.name}
                    type="button"
                    onClick={() => setUrl(sample.url)}
                    title={sample.name}
                    className="h-9 px-3 rounded-lg bg-deep hover:bg-raised border border-[#ededed]/[0.08] hover:border-[#ededed]/[0.16] text-xs font-mono text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft truncate text-left"
                  >
                    {sample.name}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-deep border border-semantic-negative/40 text-semantic-negative text-xs">
                {error}
              </div>
            )}

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3 text-xs font-medium text-ink-secondary hover:text-ink-primary hover:bg-raised rounded-lg transition-colors duration-150 ease-craft"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 flex items-center gap-2 px-4 text-xs font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98]"
              >
                <span>Start indexing</span>
                <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          </form>
        )}

        {!loading && activeTab === 'my-repos' && (
          <div className="flex-1 flex flex-col min-h-0 space-y-3">
            <div className="relative shrink-0">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
              <input
                type="text"
                placeholder="Search repositories"
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                className="w-full h-10 bg-deep border border-[#ededed]/[0.08] focus:border-[#ededed]/25 rounded-lg pl-9 pr-3 text-xs text-ink-primary placeholder-ink-muted focus:outline-none transition-colors duration-150 ease-craft font-mono"
              />
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-deep border border-semantic-negative/40 text-semantic-negative text-xs shrink-0">
                {error}
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2 pr-1 max-h-[320px]">
              {loadingUserRepos ? (
                <div className="py-12 flex flex-col items-center justify-center space-y-2 text-center text-ink-secondary">
                  <Loader2 className="w-5 h-5 animate-spin text-ink-primary" strokeWidth={1.5} />
                  <p className="text-xs">Loading repositories</p>
                </div>
              ) : userReposError ? (
                <div className="py-8 px-4 text-center space-y-3 bg-deep border border-[#ededed]/[0.08] rounded-xl">
                  <AlertCircle className="w-5 h-5 text-semantic-negative mx-auto" strokeWidth={1.5} />
                  <p className="text-xs text-ink-secondary">{userReposError}</p>
                  <button
                    onClick={() => {
                      window.location.href = `${getBackendOrigin()}/api/auth/github`;
                    }}
                    className="h-9 inline-flex items-center gap-2 px-4 rounded-lg bg-ink-primary text-canvas text-xs font-medium hover:bg-white transition-colors duration-150 ease-craft"
                  >
                    <Github className="w-4 h-4" strokeWidth={1.5} />
                    <span>Reconnect GitHub</span>
                  </button>
                </div>
              ) : filteredUserRepos.length === 0 ? (
                <div className="py-8 text-center text-xs text-ink-muted">
                  No matching repositories
                </div>
              ) : (
                filteredUserRepos.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-xl bg-deep hover:bg-raised border border-[#ededed]/[0.08] flex items-center justify-between gap-3 transition-colors duration-150 ease-craft"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-xs font-medium text-ink-primary truncate">
                          {r.name}
                        </span>
                        {r.isPrivate && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-xs bg-card border border-[#ededed]/[0.08] text-ink-muted">
                            <Lock className="w-3 h-3" strokeWidth={1.5} /> Private
                          </span>
                        )}
                        {r.language && (
                          <span className="text-xs text-ink-muted font-mono">
                            {r.language}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-ink-secondary truncate max-w-sm">
                        {r.description || 'No description'}
                      </p>
                    </div>

                    <button
                      onClick={() => {
                        setUrl(r.htmlUrl);
                        setBranch(r.defaultBranch);
                        handleSubmit(r.htmlUrl, r.defaultBranch);
                      }}
                      className="h-8 shrink-0 flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg bg-ink-primary text-canvas hover:bg-white transition-colors duration-150 ease-craft"
                    >
                      <span>Import</span>
                      <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {loading && (
          <div className="py-6 space-y-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-ink-primary" strokeWidth={1.5} />
                <h3 className="text-sm font-medium text-ink-primary">
                  Indexing repository
                </h3>
              </div>
              <p className="text-xs text-ink-muted font-mono truncate">
                {url}
              </p>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs tabular-nums">
                <span className="text-ink-secondary">
                  {progressData?.stage || 'Processing repository'}
                </span>
                <span className="text-ink-primary font-mono">
                  {progressData?.progress || 10}%
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-deep border border-[#ededed]/[0.08] overflow-hidden">
                <div
                  className="h-full bg-ink-primary transition-[width] duration-300 ease-craft"
                  style={{ width: `${Math.max(5, progressData?.progress || 10)}%` }}
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 pt-1 font-mono tabular-nums">
              <div className="p-3 rounded-lg bg-deep border border-[#ededed]/[0.08]">
                <div className="text-xs text-ink-muted">Files</div>
                <div className="text-sm font-medium text-ink-primary mt-1">
                  {progressData?.totalFiles || '0'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-deep border border-[#ededed]/[0.08]">
                <div className="text-xs text-ink-muted">Chunks</div>
                <div className="text-sm font-medium text-ink-primary mt-1">
                  {progressData?.totalChunks || '0'}
                </div>
              </div>
              <div className="p-3 rounded-lg bg-deep border border-[#ededed]/[0.08]">
                <div className="text-xs text-ink-muted">Status</div>
                <div className="text-sm font-medium text-ink-primary capitalize mt-1">
                  {progressData?.status || 'Indexing'}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
