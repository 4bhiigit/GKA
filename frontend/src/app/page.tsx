'use client';

import React, { useState, useEffect } from 'react';
import { Navbar } from '../components/Navbar';
import { BrandMark } from '../components/BrandMark';
import { RepoImporter } from '../components/RepoImporter';
import { RepoList } from '../components/RepoList';
import { ChatInterface } from '../components/ChatInterface';
import { FileTreeExplorer } from '../components/FileTreeExplorer';
import { ArchitectureModal } from '../components/ArchitectureModal';
import { CodeViewer } from '../components/CodeViewer/CodeViewer';
import { CodeViewerTabs, CodeTab } from '../components/CodeViewer/CodeViewerTabs';
import { Repository, FileNode, ChatMessage, User } from '../lib/types';
import {
  fetchRepos,
  fetchRepoFiles,
  fetchChatHistory,
  deleteRepository,
  fetchCurrentUser,
  fetchHealth,
  logoutSession,
  clearStoredSession,
  getStoredToken,
  getBackendOrigin,
} from '../lib/api';
import {
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  Github,
  ArrowRight,
  FileCode,
  Folder,
  FolderOpen,
  Code2,
  ChevronLeft,
  X,
} from 'lucide-react';

const PREVIEW_CODE_LINES = [
  { num: 12, text: 'export async function requireAuth(', cited: false },
  { num: 13, text: '  req: AuthRequest, res: Response,', cited: false },
  { num: 14, text: '  next: NextFunction', cited: true },
  { num: 15, text: ') {', cited: true },
  { num: 16, text: '  const user = await resolveUser(req);', cited: true },
  { num: 17, text: '  if (!user) return res.sendStatus(401);', cited: true },
  { num: 18, text: '  req.authUser = user;', cited: true },
  { num: 19, text: '  next();', cited: false },
  { num: 20, text: '}', cited: false },
];

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [guestMode, setGuestMode] = useState(false);
  const [oauthConfigured, setOauthConfigured] = useState(true);
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [activeRepo, setActiveRepo] = useState<Repository | null>(null);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'chat'>('dashboard');

  const [files, setFiles] = useState<FileNode[]>([]);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);

  const [isImporterOpen, setIsImporterOpen] = useState(false);
  const [importerSeed, setImporterSeed] = useState<{ url?: string; branch?: string; autoStart?: boolean }>({});
  const [isArchModalOpen, setIsArchModalOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  const [codeTabs, setCodeTabs] = useState<CodeTab[]>([]);
  const [activeCodeTabPath, setActiveCodeTabPath] = useState<string | null>(null);
  const [isCodeViewerExpanded, setIsCodeViewerExpanded] = useState(false);
  const [isMobileCodeViewerOpen, setIsMobileCodeViewerOpen] = useState(false);

  const openFileInCodeViewer = (filePath: string, highlightLines?: [number, number]) => {
    setCodeTabs((prev) => {
      const existingIndex = prev.findIndex((t) => t.path === filePath);
      if (existingIndex !== -1) {
        const updated = [...prev];
        if (highlightLines) {
          updated[existingIndex] = { ...updated[existingIndex], highlightLines };
        }
        return updated;
      }
      const nextTabs = prev.length >= 8 ? prev.slice(1) : prev;
      return [...nextTabs, { path: filePath, highlightLines }];
    });
    setActiveCodeTabPath(filePath);

    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsMobileCodeViewerOpen(true);
    }
  };

  const handleCloseTab = (filePath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCodeTabs((prev) => {
      const updated = prev.filter((t) => t.path !== filePath);
      if (activeCodeTabPath === filePath) {
        const nextActive = updated.length > 0 ? updated[updated.length - 1].path : null;
        setActiveCodeTabPath(nextActive);
        if (!nextActive) {
          setIsMobileCodeViewerOpen(false);
        }
      }
      return updated;
    });
  };

  const handleCloseAllTabs = () => {
    setCodeTabs([]);
    setActiveCodeTabPath(null);
    setIsMobileCodeViewerOpen(false);
  };

  const activeCodeTab = codeTabs.find((t) => t.path === activeCodeTabPath) || null;

  useEffect(() => {
    fetchHealth()
      .then((h) => {
        if (h?.config && typeof h.config.githubOAuthConfigured === 'boolean') {
          setOauthConfigured(h.config.githubOAuthConfigured);
        }
      })
      .catch(() => {});

    const savedToken = getStoredToken();
    if (savedToken) {
      fetchCurrentUser().then((currentUser) => {
        if (currentUser) {
          setUser(currentUser);
          loadRepositories();
        } else {
          clearStoredSession();
          setUser(null);
          if (typeof window !== 'undefined' && sessionStorage.getItem('gka_guest') === '1') {
            setGuestMode(true);
            loadRepositories();
          }
        }
      });
    } else if (typeof window !== 'undefined' && sessionStorage.getItem('gka_guest') === '1') {
      setGuestMode(true);
      loadRepositories();
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        if (user || guestMode) {
          setIsImporterOpen((prev) => !prev);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [user, guestMode]);

  const loadRepositories = async () => {
    try {
      const repos = await fetchRepos();
      setRepositories(repos);

      if (!activeRepo && repos.length > 0) {
        const readyRepo = repos.find((r) => r.status === 'ready') || repos[0];
        if (readyRepo) {
          handleSelectRepo(readyRepo);
        }
      }
    } catch (err) {
      console.error('Failed to load repos:', err);
    }
  };

  const handleSelectRepo = async (repo: Repository) => {
    setActiveRepo(repo);
    setActiveTab('chat');
    setCodeTabs([]);
    setActiveCodeTabPath(null);

    try {
      const [repoFiles, chats] = await Promise.all([
        fetchRepoFiles(repo.id).catch(() => []),
        fetchChatHistory(repo.id).catch(() => []),
      ]);
      setFiles(repoFiles);
      setChatHistory(chats);
    } catch (err) {
      console.error('Failed to load repo files/chat:', err);
    }
  };

  const handleDeleteRepo = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm('Delete this repository index and chat history?')) {
      return;
    }

    try {
      await deleteRepository(id);
      setRepositories((prev) => prev.filter((r) => r.id !== id));
      if (activeRepo?.id === id) {
        setActiveRepo(null);
        setActiveTab('dashboard');
      }
    } catch (err) {
      console.error('Failed to delete repository:', err);
      alert('Failed to delete repository.');
    }
  };

  const handleImportSuccess = (newRepo: Repository) => {
    setIsImporterOpen(false);
    setRepositories((prev) => [newRepo, ...prev.filter((r) => r.id !== newRepo.id)]);
    handleSelectRepo(newRepo);
  };

  const handleLogout = async () => {
    await logoutSession();
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('gka_guest');
    }
    setUser(null);
    setGuestMode(false);
    setRepositories([]);
    setActiveRepo(null);
    setCodeTabs([]);
    setActiveCodeTabPath(null);
  };

  const handleGitHubLogin = () => {
    window.location.href = `${getBackendOrigin()}/api/auth/github`;
  };

  const handleEnterGuestMode = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem('gka_guest', '1');
    }
    setGuestMode(true);
    loadRepositories();
  };

  const handleReindexActiveRepo = () => {
    if (!activeRepo) return;
    setImporterSeed({
      url: activeRepo.githubUrl,
      branch: activeRepo.defaultBranch,
      autoStart: true,
    });
    setIsImporterOpen(true);
  };

  // 1. Landing Screen
  if (!user && !guestMode) {
    return (
      <div className="min-h-screen bg-canvas text-ink-primary flex flex-col">
        {/* Quiet Top Navigation */}
        <header className="w-full h-16 border-b border-[#ededed]/[0.08] bg-deep">
          <div className="max-w-[1360px] mx-auto px-6 h-full flex items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-ink-primary min-w-0">
              <BrandMark className="w-5 h-5 text-ink-secondary shrink-0" />
              <span className="font-medium text-sm text-ink-primary truncate">
                GitHub Knowledge Assistant
              </span>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              {oauthConfigured ? (
                <>
                  <button
                    onClick={handleEnterGuestMode}
                    className="hidden sm:inline-flex text-sm text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft px-2 py-1 rounded-lg focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                  >
                    Public repositories
                  </button>
                  <button
                    onClick={handleGitHubLogin}
                    className="h-9 flex items-center gap-2 px-4 text-xs font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98] whitespace-nowrap focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                  >
                    <Github className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                    <span className="hidden sm:inline">Sign in with GitHub</span>
                    <span className="sm:hidden">Sign in</span>
                  </button>
                </>
              ) : (
                <button
                  onClick={handleEnterGuestMode}
                  className="h-9 flex items-center gap-2 px-4 text-xs font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98] whitespace-nowrap focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                >
                  <span className="hidden sm:inline">Open workspace</span>
                  <span className="sm:hidden">Workspace</span>
                  <ArrowRight className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Asymmetric Split Hero + Live Workspace Preview */}
        <main className="flex-1 max-w-[1360px] w-full mx-auto px-6 py-12 lg:py-20 flex flex-col justify-between gap-12 animate-hero-enter">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left Copy & Actions */}
            <div className="lg:col-span-5 text-left space-y-6">
              <h1 className="text-4xl lg:text-5xl font-medium tracking-[-0.025em] leading-[1.06] text-ink-primary">
                Ask questions across any GitHub codebase
              </h1>
              <p className="text-base lg:text-lg leading-7 text-ink-secondary max-w-md">
                Index repository source files, retrieve relevant context, and verify every answer directly against exact source lines.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                {oauthConfigured ? (
                  <>
                    <button
                      onClick={handleGitHubLogin}
                      className="h-11 flex items-center gap-2 px-5 text-sm font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                    >
                      <Github className="w-4 h-4" strokeWidth={1.5} />
                      <span>Continue with GitHub</span>
                    </button>
                    <button
                      onClick={handleEnterGuestMode}
                      className="h-11 flex items-center gap-2 px-4 text-sm font-medium rounded-lg bg-card hover:bg-raised border border-[#ededed]/[0.10] text-ink-primary transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                    >
                      <span>Browse public repos</span>
                      <ArrowRight className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
                    </button>
                  </>
                ) : (
                  <button
                    onClick={handleEnterGuestMode}
                    className="h-11 flex items-center gap-2 px-5 text-sm font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-[background-color,transform] duration-150 ease-craft active:scale-[0.98] focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                  >
                    <span>Browse public repos</span>
                    <ArrowRight className="w-4 h-4" strokeWidth={1.5} />
                  </button>
                )}
              </div>

              {!oauthConfigured && (
                <p className="text-xs text-ink-muted">
                  Guest mode is active for public repositories; configure GitHub OAuth credentials to enable private repository sign-in.
                </p>
              )}
            </div>

            {/* Right Multi-Pane Workspace Preview */}
            <div className="lg:col-span-7">
              <div className="rounded-2xl bg-deep border border-[#ededed]/[0.10] overflow-hidden shadow-[0_24px_64px_rgba(0,0,0,0.45)]">
                {/* Preview Top Chrome */}
                <div className="h-10 px-4 bg-card border-b border-[#ededed]/[0.08] flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-xs font-mono text-ink-secondary min-w-0">
                    <span className="w-2 h-2 rounded-full bg-semantic-positive shrink-0" />
                    <span className="truncate">4bhiigit/gka</span>
                    <span className="text-ink-muted shrink-0">·</span>
                    <span className="text-ink-muted shrink-0">main</span>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-ink-muted shrink-0">
                    28 files · 142 chunks
                  </div>
                </div>

                {/* Preview 3-Pane Body */}
                <div className="grid grid-cols-1 md:grid-cols-12 min-h-[340px]">
                  {/* File Tree Column */}
                  <div className="hidden md:block md:col-span-3 bg-deep border-r border-[#ededed]/[0.08] p-3 space-y-1 font-mono text-xs">
                    <div className="h-7 flex items-center gap-2 px-2 text-ink-secondary">
                      <FolderOpen className="w-3.5 h-3.5 text-ink-muted shrink-0" strokeWidth={1.5} />
                      <span>src</span>
                    </div>
                    <div className="h-7 flex items-center gap-2 pl-5 pr-2 rounded-[6px] bg-raised text-ink-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
                      <FileCode className="w-3.5 h-3.5 text-ink-secondary shrink-0" strokeWidth={1.5} />
                      <span className="truncate">auth.ts</span>
                    </div>
                    <div className="h-7 flex items-center gap-2 pl-5 pr-2 text-ink-muted">
                      <FileCode className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                      <span className="truncate">repo.ts</span>
                    </div>
                    <div className="h-7 flex items-center gap-2 pl-5 pr-2 text-ink-muted">
                      <FileCode className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                      <span className="truncate">rag.ts</span>
                    </div>
                    <div className="h-7 flex items-center gap-2 px-2 text-ink-muted">
                      <Folder className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
                      <span>prisma</span>
                    </div>
                  </div>

                  {/* Grounded Q&A Column */}
                  <div className="md:col-span-4 bg-canvas p-4 border-b md:border-b-0 md:border-r border-[#ededed]/[0.08] flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="rounded-lg bg-raised border border-[#ededed]/[0.08] px-3 py-2 text-xs text-ink-primary">
                        Where are bearer tokens verified on incoming requests?
                      </div>
                      <div className="rounded-lg bg-card border border-[#ededed]/[0.08] p-3 space-y-3 text-xs text-ink-secondary leading-relaxed">
                        <p>
                          Token signatures are verified in{' '}
                          <span className="font-mono text-ink-primary">requireAuth</span> before loading the user record.
                        </p>
                        <div className="pt-2 border-t border-[#ededed]/[0.08] flex items-center justify-between">
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] bg-raised border border-[#ededed]/[0.10] font-mono text-xs tabular-nums text-ink-primary">
                            <FileCode className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.5} />
                            auth.ts:14–18
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="h-8 rounded-lg bg-card border border-[#ededed]/[0.08] px-3 flex items-center justify-between text-xs text-ink-muted font-mono">
                      <span className="truncate">Ask about gka</span>
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-raised text-ink-secondary text-[11px] shrink-0">⌘K</span>
                    </div>
                  </div>

                  {/* Source Code Column */}
                  <div className="md:col-span-5 bg-deep flex flex-col">
                    <div className="h-9 px-3 bg-card border-b border-[#ededed]/[0.08] flex items-center justify-between text-xs font-mono">
                      <span className="text-ink-primary truncate">auth.ts</span>
                      <span className="text-ink-muted tabular-nums">L14–18</span>
                    </div>
                    <div className="py-2 font-mono text-[11px] leading-6 overflow-x-auto">
                      {PREVIEW_CODE_LINES.map((line) => (
                        <div
                          key={line.num}
                          className={`flex items-start ${
                            line.cited
                              ? 'bg-raised border-l-2 border-[#ededed] text-ink-primary'
                              : 'border-l-2 border-transparent text-ink-muted'
                          }`}
                        >
                          <span className="w-8 px-2 text-right select-none shrink-0 tabular-nums">
                            {line.num}
                          </span>
                          <span className="px-2 whitespace-pre">{line.text}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Editorial Capability Index */}
          <div className="pt-8 border-t border-[#ededed]/[0.08] grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="space-y-2">
              <div className="text-xs font-mono text-ink-muted">01</div>
              <h2 className="text-sm font-medium text-ink-primary">
                Isolated public and private indexing
              </h2>
              <p className="text-xs text-ink-secondary leading-relaxed">
                GitHub OAuth tokens are encrypted at rest and repositories are scoped per signed-in account.
              </p>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-mono text-ink-muted">02</div>
              <h2 className="text-sm font-medium text-ink-primary">
                Synchronized line citations
              </h2>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Click any referenced file badge in a response to scroll directly to the cited line range.
              </p>
            </div>
            <div className="space-y-2">
              <div className="text-xs font-mono text-ink-muted">03</div>
              <h2 className="text-sm font-medium text-ink-primary">
                Local vector store and streaming answers
              </h2>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Chunk files along function boundaries and stream grounded answers with Gemini Flash.
              </p>
            </div>
          </div>
        </main>

        <footer className="w-full border-t border-[#ededed]/[0.08] py-5">
          <div className="max-w-[1360px] mx-auto px-6 flex items-center justify-between text-xs text-ink-muted">
            <span>GitHub Knowledge Assistant</span>
            <span className="font-mono">Local RAG &amp; Citation Inspector</span>
          </div>
        </footer>
      </div>
    );
  }

  // 2. Main IDE / Dashboard Workspace
  return (
    <div className="flex flex-col h-screen overflow-hidden bg-canvas text-ink-primary">
      <Navbar
        repositories={repositories}
        activeRepo={activeRepo}
        user={user}
        onSelectRepo={handleSelectRepo}
        onOpenImporter={() => setIsImporterOpen(true)}
        onOpenArchitecture={() => setIsArchModalOpen(true)}
        onLogout={handleLogout}
      />

      <div className="flex-1 flex overflow-hidden">
        {activeTab === 'dashboard' || !activeRepo ? (
          <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-8 max-w-[1440px] mx-auto w-full">
            <RepoList
              repositories={repositories}
              onSelectRepo={handleSelectRepo}
              onDeleteRepo={handleDeleteRepo}
              onOpenImporter={() => setIsImporterOpen(true)}
            />
          </main>
        ) : (
          <div className="flex-1 flex overflow-hidden relative">
            <div
              className={`border-r border-[#ededed]/[0.08] z-20 shrink-0 ${
                isSidebarCollapsed ? 'hidden' : 'w-64'
              }`}
            >
              <FileTreeExplorer
                files={files}
                onSelectFile={(filePath) => {
                  openFileInCodeViewer(filePath);
                }}
              />
            </div>

            <main
              className={`flex flex-col min-w-0 overflow-hidden relative ${
                codeTabs.length > 0 && activeCodeTab && !isCodeViewerExpanded
                  ? 'w-full lg:w-1/2 flex-1 border-r border-[#ededed]/[0.08]'
                  : isCodeViewerExpanded
                  ? 'hidden'
                  : 'flex-1'
              }`}
            >
              <div className="h-10 px-4 bg-deep border-b border-[#ededed]/[0.08] flex items-center justify-between text-xs shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
                    className="w-7 h-7 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft"
                    title={isSidebarCollapsed ? 'Show file tree' : 'Hide file tree'}
                  >
                    {isSidebarCollapsed ? (
                      <PanelLeftOpen className="w-4 h-4" strokeWidth={1.5} />
                    ) : (
                      <PanelLeftClose className="w-4 h-4" strokeWidth={1.5} />
                    )}
                  </button>
                  <span className="text-ink-secondary font-mono text-xs">
                    {activeRepo.owner}/{activeRepo.name} ({activeRepo.defaultBranch})
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {codeTabs.length > 0 && (
                    <button
                      onClick={() => {
                        if (activeCodeTabPath) {
                          setIsMobileCodeViewerOpen(true);
                        }
                      }}
                      className="h-7 flex lg:hidden items-center gap-1.5 px-2.5 rounded-lg bg-raised border border-[#ededed]/[0.10] text-ink-primary text-xs font-mono tabular-nums"
                    >
                      <Code2 className="w-3.5 h-3.5 text-ink-secondary" strokeWidth={1.5} />
                      <span>Code ({codeTabs.length})</span>
                    </button>
                  )}

                  <button
                    onClick={() => setActiveTab('dashboard')}
                    className="h-7 flex items-center gap-2 px-2.5 rounded-lg text-ink-secondary hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft text-xs"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.5} />
                    <span>Repositories</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-hidden">
                <ChatInterface
                  key={activeRepo.id}
                  repository={activeRepo}
                  initialMessages={chatHistory}
                  onCitationClick={(citation) => {
                    openFileInCodeViewer(citation.filePath, [citation.startLine, citation.endLine]);
                  }}
                  onReindexRepo={handleReindexActiveRepo}
                  onBackToRepos={() => {
                    loadRepositories();
                    setActiveTab('dashboard');
                  }}
                />
              </div>
            </main>

            {codeTabs.length > 0 && activeCodeTab && (
              <aside
                className={`hidden lg:flex flex-col overflow-hidden relative ${
                  isCodeViewerExpanded ? 'flex-1 w-full' : 'w-1/2 flex-1'
                }`}
              >
                <CodeViewerTabs
                  tabs={codeTabs}
                  activeTabPath={activeCodeTabPath}
                  onSelectTab={(path) => setActiveCodeTabPath(path)}
                  onCloseTab={handleCloseTab}
                  onCloseAll={handleCloseAllTabs}
                />
                <div className="flex-1 overflow-hidden">
                  <CodeViewer
                    key={`${activeRepo.id}:${activeCodeTab.path}`}
                    repoId={activeRepo.id}
                    owner={activeRepo.owner}
                    repoName={activeRepo.name}
                    defaultBranch={activeRepo.defaultBranch}
                    filePath={activeCodeTab.path}
                    highlightLines={activeCodeTab.highlightLines}
                    githubUrl={activeRepo.githubUrl}
                    isPrivate={activeRepo.isPrivate}
                    onClose={() => handleCloseTab(activeCodeTab.path, { stopPropagation: () => {} } as any)}
                    isExpanded={isCodeViewerExpanded}
                    onToggleExpand={() => setIsCodeViewerExpanded(!isCodeViewerExpanded)}
                  />
                </div>
              </aside>
            )}
          </div>
        )}
      </div>

      {isMobileCodeViewerOpen && activeCodeTab && activeRepo && (
        <div className="fixed inset-0 z-50 bg-canvas flex flex-col lg:hidden">
          <div className="h-12 flex items-center justify-between px-3 bg-deep border-b border-[#ededed]/[0.08] shrink-0">
            <button
              onClick={() => setIsMobileCodeViewerOpen(false)}
              className="h-8 flex items-center gap-1.5 px-3 rounded-lg text-xs font-medium text-ink-secondary hover:text-ink-primary bg-card border border-[#ededed]/[0.08]"
            >
              <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
              <span>Back to chat</span>
            </button>

            <span className="text-xs font-mono text-ink-secondary truncate max-w-[160px]">
              {activeCodeTab.path.split('/').pop()}
            </span>

            <button
              onClick={() => setIsMobileCodeViewerOpen(false)}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary bg-card border border-[#ededed]/[0.08]"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>

          <CodeViewerTabs
            tabs={codeTabs}
            activeTabPath={activeCodeTabPath}
            onSelectTab={(path) => setActiveCodeTabPath(path)}
            onCloseTab={handleCloseTab}
            onCloseAll={handleCloseAllTabs}
          />

          <div className="flex-1 overflow-hidden">
            <CodeViewer
              key={`mobile:${activeRepo.id}:${activeCodeTab.path}`}
              repoId={activeRepo.id}
              owner={activeRepo.owner}
              repoName={activeRepo.name}
              defaultBranch={activeRepo.defaultBranch}
              filePath={activeCodeTab.path}
              highlightLines={activeCodeTab.highlightLines}
              githubUrl={activeRepo.githubUrl}
              isPrivate={activeRepo.isPrivate}
              onClose={() => setIsMobileCodeViewerOpen(false)}
            />
          </div>
        </div>
      )}

      <RepoImporter
        isOpen={isImporterOpen}
        user={user}
        initialUrl={importerSeed.url}
        initialBranch={importerSeed.branch}
        autoStart={importerSeed.autoStart}
        onClose={() => {
          setIsImporterOpen(false);
          setImporterSeed({});
        }}
        onSuccess={(repo) => {
          setImporterSeed({});
          handleImportSuccess(repo);
        }}
      />

      {activeRepo && (
        <ArchitectureModal
          key={activeRepo.id}
          isOpen={isArchModalOpen}
          onClose={() => setIsArchModalOpen(false)}
          repositoryId={activeRepo.id}
          repoName={`${activeRepo.owner}/${activeRepo.name}`}
          initialSummary={activeRepo.summary}
        />
      )}
    </div>
  );
}
