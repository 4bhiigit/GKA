'use client';

import React, { useState } from 'react';
import { Repository } from '../lib/types';
import {
  FolderGit2,
  Trash2,
  ArrowRight,
  MessageSquare,
  Layers,
  FileCode2,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Search,
} from 'lucide-react';

interface RepoListProps {
  repositories: Repository[];
  onSelectRepo: (repo: Repository) => void;
  onDeleteRepo: (id: string, e: React.MouseEvent) => void;
  onOpenImporter: () => void;
}

export const RepoList: React.FC<RepoListProps> = ({
  repositories,
  onSelectRepo,
  onDeleteRepo,
  onOpenImporter,
}) => {
  const [search, setSearch] = useState('');

  const filteredRepos = repositories.filter(
    (r) =>
      r.name.toLowerCase().includes(search.toLowerCase()) ||
      r.owner.toLowerCase().includes(search.toLowerCase()) ||
      (r.description && r.description.toLowerCase().includes(search.toLowerCase()))
  );

  if (repositories.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#ededed]/[0.08]">
          <div>
            <h1 className="text-2xl font-medium text-ink-primary">
              Repositories
            </h1>
            <p className="text-sm text-ink-secondary mt-1">
              Index a GitHub codebase to browse its file tree and ask grounded questions
            </p>
          </div>
          <button
            onClick={onOpenImporter}
            className="h-9 inline-flex items-center gap-2 px-4 rounded-lg bg-ink-primary hover:bg-white text-canvas text-xs font-medium transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98] shrink-0"
          >
            <FolderGit2 className="w-4 h-4" strokeWidth={1.5} />
            <span>Import repository</span>
            <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-2xl bg-card border border-[#ededed]/[0.08] p-6 space-y-4">
            <div className="flex items-center gap-3">
              <FolderGit2 className="w-5 h-5 text-ink-secondary" strokeWidth={1.5} />
              <h2 className="text-base font-medium text-ink-primary">
                No indexed repositories yet
              </h2>
            </div>
            <p className="text-sm text-ink-secondary leading-relaxed max-w-xl">
              Paste any public GitHub URL or choose one of the built-in benchmark repositories to build an embedded code index and open the split-pane citation viewer.
            </p>
            <div className="pt-2">
              <button
                onClick={onOpenImporter}
                className="h-10 inline-flex items-center gap-2 px-4 rounded-lg bg-ink-primary hover:bg-white text-canvas text-sm font-medium transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98]"
              >
                <span>Import first repository</span>
                <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-card border border-[#ededed]/[0.08] p-6 space-y-3">
            <h3 className="text-sm font-medium text-ink-primary">
              Indexing pipeline
            </h3>
            <ul className="space-y-2 text-xs text-ink-secondary leading-relaxed">
              <li className="flex items-center gap-2">
                <span className="font-mono text-ink-muted">01</span>
                <span>Fetch filtered source tree via GitHub API</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="font-mono text-ink-muted">02</span>
                <span>Chunk files along class and function boundaries</span>
              </li>
              <li className="flex items-center gap-2">
                <span className="font-mono text-ink-muted">03</span>
                <span>Embed locally or via Gemini with line-range citations</span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#ededed]/[0.08]">
        <div>
          <h1 className="text-2xl font-medium text-ink-primary">
            Repositories
          </h1>
          <p className="text-sm text-ink-secondary mt-1">
            Select a repository to inspect files and chat with the codebase
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
            <input
              type="text"
              placeholder="Search repositories"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full sm:w-56 h-9 bg-card border border-[#ededed]/[0.08] focus:border-[#ededed]/25 rounded-lg pl-9 pr-3 text-xs text-ink-primary placeholder-ink-muted focus:outline-none transition-colors duration-150 ease-craft font-mono"
            />
          </div>
          <span className="text-xs text-ink-muted font-mono tabular-nums">
            {filteredRepos.length} total
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredRepos.map((repo) => {
          let languagesObj: Record<string, number> = {};
          try {
            if (repo.languages) languagesObj = JSON.parse(repo.languages);
          } catch {}

          const topLanguages = Object.entries(languagesObj)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([lang]) => lang);

          return (
            <div
              key={repo.id}
              onClick={() => repo.status === 'ready' && onSelectRepo(repo)}
              className={`rounded-xl bg-card border border-[#ededed]/[0.08] p-5 flex flex-col justify-between transition-[border-color,background-color] duration-150 ease-craft ${
                repo.status === 'ready'
                  ? 'cursor-pointer hover:border-[#ededed]/[0.18] hover:bg-[#1d1d20]'
                  : 'opacity-80'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-deep border border-[#ededed]/[0.08] flex items-center justify-center text-ink-secondary shrink-0">
                      <FolderGit2 className="w-4 h-4" strokeWidth={1.5} />
                    </div>
                    <div className="min-w-0">
                      <h4 className="font-medium text-ink-primary text-sm truncate">
                        {repo.name}
                      </h4>
                      <p className="text-xs text-ink-muted font-mono truncate">
                        {repo.owner}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0">
                    {repo.status === 'ready' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-ink-secondary">
                        <CheckCircle2 className="w-3.5 h-3.5 text-semantic-positive" strokeWidth={1.5} />
                        Ready
                      </span>
                    )}
                    {repo.status === 'indexing' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-ink-secondary">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-ink-primary" strokeWidth={1.5} />
                        Indexing
                      </span>
                    )}
                    {repo.status === 'failed' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-mono text-semantic-negative">
                        <AlertCircle className="w-3.5 h-3.5" strokeWidth={1.5} />
                        Failed
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-xs text-ink-secondary line-clamp-2 min-h-[2.25rem] mb-4 leading-relaxed">
                  {repo.description || 'No description provided'}
                </p>

                <div className="grid grid-cols-2 gap-3 py-3 border-y border-[#ededed]/[0.08] mb-3 text-xs text-ink-secondary font-mono tabular-nums">
                  <div className="flex items-center gap-2">
                    <FileCode2 className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
                    <span>{repo.fileCount} {repo.fileCount === 1 ? 'file' : 'files'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
                    <span>{repo.chunkCount} {repo.chunkCount === 1 ? 'chunk' : 'chunks'}</span>
                  </div>
                </div>

                {topLanguages.length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap mb-4">
                    {topLanguages.map((lang) => (
                      <span
                        key={lang}
                        className="text-xs font-mono px-2 py-0.5 rounded-[4px] bg-deep border border-[#ededed]/[0.08] text-ink-muted"
                      >
                        .{lang}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2 text-xs">
                <div className="flex items-center gap-2 text-ink-muted font-mono tabular-nums">
                  <Clock className="w-3.5 h-3.5" strokeWidth={1.5} />
                  <span>{new Date(repo.createdAt).toLocaleDateString()}</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={(e) => onDeleteRepo(repo.id, e)}
                    className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-semantic-negative hover:bg-raised transition-colors duration-150 ease-craft"
                    title="Delete repository"
                  >
                    <Trash2 className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                  {repo.status === 'ready' && (
                    <button
                      onClick={() => onSelectRepo(repo)}
                      className="h-8 flex items-center gap-2 px-3 rounded-lg bg-ink-primary text-canvas hover:bg-white text-xs font-medium transition-colors duration-150 ease-craft"
                    >
                      <MessageSquare className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Open</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
