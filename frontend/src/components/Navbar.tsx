'use client';

import React, { useState, useEffect } from 'react';
import { Repository, User } from '../lib/types';
import { getBackendOrigin } from '../lib/api';
import { BrandMark } from './BrandMark';
import { GitBranch, Plus, Database, Github, LogOut, User as UserIcon } from 'lucide-react';

interface NavbarProps {
  repositories: Repository[];
  activeRepo: Repository | null;
  user: User | null;
  onSelectRepo: (repo: Repository) => void;
  onOpenImporter: () => void;
  onOpenArchitecture?: () => void;
  onLogout: () => void;
}

const UserAvatar: React.FC<{ username: string; avatarUrl?: string; className?: string }> = ({
  username,
  avatarUrl,
  className = 'w-6 h-6',
}) => {
  const candidates = Array.from(
    new Set(
      [
        avatarUrl,
        `https://github.com/${encodeURIComponent(username)}.png?size=80`,
        `https://images.weserv.nl/?url=github.com/${encodeURIComponent(username)}.png&w=80&h=80&fit=cover`,
        `https://unavatar.io/github/${encodeURIComponent(username)}`,
      ].filter(Boolean) as string[]
    )
  );

  const [candidateIndex, setCandidateIndex] = useState(0);

  useEffect(() => {
    setCandidateIndex(0);
  }, [username, avatarUrl]);

  if (candidateIndex >= candidates.length) {
    return (
      <div
        className={`${className} rounded-full border border-[#ededed]/10 bg-raised flex items-center justify-center text-ink-secondary shrink-0`}
      >
        <UserIcon className="w-3.5 h-3.5" strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img
      src={candidates[candidateIndex]}
      alt={username}
      referrerPolicy="no-referrer"
      className={`${className} rounded-full border border-[#ededed]/10 object-cover bg-raised shrink-0`}
      onError={() => setCandidateIndex((idx) => idx + 1)}
    />
  );
};

export const Navbar: React.FC<NavbarProps> = ({
  repositories,
  activeRepo,
  user,
  onSelectRepo,
  onOpenImporter,
  onOpenArchitecture,
  onLogout,
}) => {
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);

  const handleGitHubLogin = () => {
    window.location.href = `${getBackendOrigin()}/api/auth/github`;
  };

  return (
    <header className="sticky top-0 z-40 w-full h-14 border-b border-[#ededed]/[0.08] bg-deep">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-4">
        {/* Left: Wordmark */}
        <div className="flex items-center gap-2 text-ink-primary shrink-0">
          <BrandMark className="w-5 h-5 text-ink-secondary" />
          <span className="font-medium text-sm text-ink-primary">
            GitHub Knowledge Assistant
          </span>
        </div>

        {/* Center: Active Repository & Architecture */}
        <div className="flex items-center gap-2 min-w-0">
          {repositories.length > 0 && (
            <div className="relative flex items-center">
              <select
                value={activeRepo?.id || ''}
                onChange={(e) => {
                  const selected = repositories.find((r) => r.id === e.target.value);
                  if (selected) onSelectRepo(selected);
                }}
                aria-label="Select repository"
                className="h-9 bg-card border border-[#ededed]/[0.08] hover:border-[#ededed]/[0.16] text-ink-primary text-xs font-mono rounded-lg pl-3 pr-8 appearance-none cursor-pointer transition-colors duration-150 ease-craft max-w-[200px] sm:max-w-[260px] truncate focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              >
                {repositories.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.owner}/{repo.name} ({repo.defaultBranch})
                  </option>
                ))}
              </select>
              <GitBranch
                className="pointer-events-none w-4 h-4 text-ink-muted absolute right-2.5 top-1/2 -translate-y-1/2"
                strokeWidth={1.5}
              />
            </div>
          )}

          {activeRepo && onOpenArchitecture && (
            <button
              onClick={onOpenArchitecture}
              className="h-9 flex items-center gap-2 px-3 text-xs font-medium rounded-lg bg-card hover:bg-raised border border-[#ededed]/[0.08] hover:border-[#ededed]/[0.16] text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              title="Architecture summary"
            >
              <Database className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
              <span className="hidden sm:inline">Architecture</span>
            </button>
          )}
        </div>

        {/* Right: Import & Account */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onOpenImporter}
            className="h-9 flex items-center gap-2 px-3 text-xs font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
          >
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            <span className="hidden sm:inline">Import</span>
            <kbd className="hidden lg:inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono bg-canvas/10 text-canvas/80 rounded-[4px]">
              ⌘K
            </kbd>
          </button>

          {user ? (
            <div className="relative">
              <button
                onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                className="h-9 flex items-center gap-2 px-2.5 rounded-lg bg-card hover:bg-raised border border-[#ededed]/[0.08] transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              >
                <UserAvatar username={user.username} avatarUrl={user.avatarUrl} className="w-5 h-5" />
                <span className="text-xs font-medium text-ink-primary hidden md:inline max-w-[120px] truncate">
                  {user.username}
                </span>
              </button>

              {isUserMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-card border border-[#ededed]/[0.12] rounded-xl p-1 z-50 animate-modal-enter shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
                  <div className="px-3 py-2 border-b border-[#ededed]/[0.08] flex items-center gap-3 mb-1">
                    <UserAvatar username={user.username} avatarUrl={user.avatarUrl} className="w-7 h-7" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-ink-primary truncate">{user.name || user.username}</p>
                      <p className="text-xs text-ink-muted font-mono truncate">@{user.username}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      setIsUserMenuOpen(false);
                      onLogout();
                    }}
                    className="w-full h-8 flex items-center gap-2 px-3 text-xs text-semantic-negative hover:bg-raised rounded-lg transition-colors duration-150 ease-craft text-left"
                  >
                    <LogOut className="w-4 h-4" strokeWidth={1.5} />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              onClick={handleGitHubLogin}
              className="h-9 flex items-center gap-2 px-3 text-xs font-medium rounded-lg bg-card hover:bg-raised border border-[#ededed]/[0.08] hover:border-[#ededed]/[0.16] text-ink-primary transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              title="Sign in with GitHub for private repositories"
            >
              <Github className="w-4 h-4 text-ink-secondary" strokeWidth={1.5} />
              <span className="hidden sm:inline">Sign in</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
