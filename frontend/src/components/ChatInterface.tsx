'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Repository, ChatMessage, Citation } from '../lib/types';
import { streamChat, clearChatHistory } from '../lib/api';
import {
  Send,
  Bot,
  User as UserIcon,
  Trash2,
  Download,
  FileCode,
  Check,
  Copy,
  Layers,
  Terminal,
  ShieldAlert,
  Compass,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { CitationBadge } from './CitationBadge';

const renderTextWithCitations = (text: string, onCitationClick: (c: Citation) => void) => {
  const citationRegex = /\[([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+):(\d+)(?:-(\d+))?\]/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match;

  while ((match = citationRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.substring(lastIndex, match.index));
    }
    const filePath = match[1];
    const startLine = parseInt(match[2], 10);
    const endLine = match[3] ? parseInt(match[3], 10) : startLine;

    parts.push(
      <CitationBadge
        key={`cite_${match.index}_${filePath}`}
        filePath={filePath}
        startLine={startLine}
        endLine={endLine}
        onClick={onCitationClick}
      />
    );
    lastIndex = citationRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.substring(lastIndex));
  }

  return parts.length > 0 ? parts : text;
};

interface ChatInterfaceProps {
  repository: Repository;
  initialMessages?: ChatMessage[];
  onCitationClick: (citation: Citation) => void;
  onReindexRepo?: () => void;
  onBackToRepos?: () => void;
}

const QUICK_STARTERS = [
  {
    label: 'Architecture overview',
    icon: Layers,
    prompt: 'Summarize the core modules, directory roles, and main entrypoints.',
  },
  {
    label: 'Routes and endpoints',
    icon: Terminal,
    prompt: 'List the main API routes or exported handlers and trace their flow.',
  },
  {
    label: 'Security and edge cases',
    icon: ShieldAlert,
    prompt: 'Identify authentication checks, validation gaps, or failure modes.',
  },
  {
    label: 'Setup and dependencies',
    icon: Compass,
    prompt: 'Explain the required runtime dependencies and environment configuration.',
  },
];

export const ChatInterface: React.FC<ChatInterfaceProps> = ({
  repository,
  initialMessages = [],
  onCitationClick,
  onReindexRepo,
  onBackToRepos,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [repoMissing, setRepoMissing] = useState(false);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isStreaming]);

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  };

  const handleSend = async (customPrompt?: string) => {
    const textToSend = customPrompt || input;
    if (!textToSend.trim() || isStreaming) return;

    const userMessage: ChatMessage = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: textToSend.trim(),
      createdAt: new Date().toISOString(),
    };

    const assistantId = `ast_${Date.now()}`;
    const initialAssistantMessage: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      sourceFiles: [],
      createdAt: new Date().toISOString(),
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMessage, initialAssistantMessage]);
    if (!customPrompt) setInput('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setIsStreaming(true);

    try {
      await streamChat(
        repository.id,
        userMessage.content,
        (token) => {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId
                ? { ...msg, content: msg.content + token }
                : msg
            )
          );
        },
        (citations) => {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId ? { ...msg, sourceFiles: citations } : msg
            )
          );
        },
        () => {
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId ? { ...msg, isStreaming: false } : msg
            )
          );
          setIsStreaming(false);
        },
        (errorMsg, errorCode) => {
          if (errorCode === 'NOT_FOUND' || errorMsg.toLowerCase().includes('repository not found')) {
            setRepoMissing(true);
          }
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId
                ? {
                    ...msg,
                    content: msg.content + `\n\nError: ${errorMsg}`,
                    isStreaming: false,
                  }
                : msg
            )
          );
          setIsStreaming(false);
        }
      );
    } catch (err: any) {
      console.error('Chat stream error:', err);
      setIsStreaming(false);
    }
  };

  const handleClearHistory = async () => {
    if (!confirm('Clear conversation history for this repository?')) return;
    try {
      await clearChatHistory(repository.id);
      setMessages([]);
    } catch (err) {
      console.error('Failed to clear history:', err);
    }
  };

  const handleExportMarkdown = () => {
    if (messages.length === 0) return;
    const mdContent = messages
      .map(
        (m) =>
          `### ${m.role === 'user' ? 'User' : 'Assistant'} (${new Date(
            m.createdAt
          ).toLocaleTimeString()})\n\n${m.content}\n\n${
            m.sourceFiles && m.sourceFiles.length > 0
              ? `**Sources**:\n` +
                m.sourceFiles
                  .map((s) => `- \`${s.filePath}:${s.startLine}-${s.endLine}\``)
                  .join('\n') +
                '\n\n'
              : ''
          }---\n`
      )
      .join('\n');

    const blob = new Blob([mdContent], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${repository.name}-chat-export.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyMessageText = (text: string, index: number) => {
    navigator.clipboard.writeText(text);
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 2000);
  };

  const copyCodeSnippet = (codeText: string, id: string) => {
    navigator.clipboard.writeText(codeText);
    setCopiedCodeId(id);
    setTimeout(() => setCopiedCodeId(null), 2000);
  };

  return (
    <div className="flex flex-col h-full bg-canvas text-ink-primary relative">
      {/* Top Status Bar */}
      <div className="h-12 px-4 bg-deep border-b border-[#ededed]/[0.08] flex items-center justify-between shrink-0 gap-4">
        <div className="flex items-center gap-3 min-w-0 text-xs font-mono tabular-nums text-ink-secondary">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              repository.status === 'ready'
                ? 'bg-semantic-positive'
                : repository.status === 'failed'
                ? 'bg-semantic-negative'
                : 'bg-ink-secondary'
            }`}
          />
          <span className="truncate">
            Gemini 3.5 Flash Lite
          </span>
          <span className="text-ink-muted">·</span>
          <span className="text-ink-muted truncate">
            {repository.fileCount} {repository.fileCount === 1 ? 'file' : 'files'} · {repository.chunkCount} {repository.chunkCount === 1 ? 'chunk' : 'chunks'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {messages.length > 0 && (
            <>
              <button
                onClick={handleExportMarkdown}
                className="h-8 flex items-center gap-2 px-3 text-xs font-medium text-ink-secondary hover:text-ink-primary hover:bg-raised rounded-lg transition-colors duration-150 ease-craft"
                title="Export chat as markdown"
              >
                <Download className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
                <span className="hidden sm:inline">Export</span>
              </button>
              <button
                onClick={handleClearHistory}
                className="h-8 flex items-center gap-2 px-3 text-xs font-medium text-ink-secondary hover:text-semantic-negative hover:bg-raised rounded-lg transition-colors duration-150 ease-craft"
                title="Clear chat history"
              >
                <Trash2 className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
                <span className="hidden sm:inline">Clear</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center max-w-2xl mx-auto py-8">
            <div className="w-full space-y-6">
              <div className="space-y-2">
                <h3 className="text-lg font-medium text-ink-primary">
                  Ask about {repository.owner}/{repository.name}
                </h3>
                <p className="text-sm text-ink-secondary leading-relaxed">
                  Questions retrieve matching code chunks from the repository index and attach line-range citations you can inspect side by side.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                {QUICK_STARTERS.map((starter) => {
                  const Icon = starter.icon;
                  return (
                    <button
                      key={starter.label}
                      onClick={() => handleSend(starter.prompt)}
                      className="p-4 rounded-xl bg-card hover:bg-raised border border-[#ededed]/[0.08] hover:border-[#ededed]/[0.16] transition-[background-color,border-color] duration-150 ease-craft text-left space-y-2 group focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
                    >
                      <div className="flex items-center gap-2 text-sm font-medium text-ink-primary">
                        <Icon className="w-4 h-4 text-ink-muted group-hover:text-ink-secondary shrink-0" strokeWidth={1.5} />
                        <span>{starter.label}</span>
                      </div>
                      <p className="text-xs text-ink-secondary line-clamp-2 leading-relaxed">
                        {starter.prompt}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          messages.map((message, idx) => (
            <div
              key={message.id || idx}
              className={`flex gap-3 max-w-3xl mx-auto ${
                message.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              {message.role === 'assistant' && (
                <div className="w-8 h-8 rounded-lg bg-card border border-[#ededed]/[0.08] flex items-center justify-center text-ink-secondary shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" strokeWidth={1.5} />
                </div>
              )}

              <div
                className={`group relative rounded-xl text-sm leading-relaxed max-w-[88%] sm:max-w-[84%] ${
                  message.role === 'user'
                    ? 'bg-raised border border-[#ededed]/[0.10] text-ink-primary px-4 py-3'
                    : 'bg-card border border-[#ededed]/[0.08] text-ink-primary px-5 py-4'
                }`}
              >
                <button
                  onClick={() => copyMessageText(message.content, idx)}
                  className="w-7 h-7 flex items-center justify-center absolute top-2 right-2 rounded-[6px] bg-raised border border-[#ededed]/[0.08] text-ink-muted hover:text-ink-primary opacity-0 group-hover:opacity-100 transition-opacity duration-150 ease-craft"
                  title="Copy message"
                >
                  {copiedIndex === idx ? (
                    <Check className="w-3.5 h-3.5 text-semantic-positive" strokeWidth={1.5} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.5} />
                  )}
                </button>

                {message.role === 'user' ? (
                  <p className="whitespace-pre-wrap text-sm">{message.content}</p>
                ) : (
                  <div className="prose prose-invert prose-sm max-w-none space-y-3 text-ink-primary">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        p({ children }) {
                          if (typeof children === 'string') {
                            return <p>{renderTextWithCitations(children, onCitationClick)}</p>;
                          }
                          if (Array.isArray(children)) {
                            return (
                              <p>
                                {children.map((child, cIdx) =>
                                  typeof child === 'string' ? (
                                    <React.Fragment key={cIdx}>
                                      {renderTextWithCitations(child, onCitationClick)}
                                    </React.Fragment>
                                  ) : (
                                    child
                                  )
                                )}
                              </p>
                            );
                          }
                          return <p>{children}</p>;
                        },
                        li({ children }) {
                          if (typeof children === 'string') {
                            return <li>{renderTextWithCitations(children, onCitationClick)}</li>;
                          }
                          if (Array.isArray(children)) {
                            return (
                              <li>
                                {children.map((child, cIdx) =>
                                  typeof child === 'string' ? (
                                    <React.Fragment key={cIdx}>
                                      {renderTextWithCitations(child, onCitationClick)}
                                    </React.Fragment>
                                  ) : (
                                    child
                                  )
                                )}
                              </li>
                            );
                          }
                          return <li>{children}</li>;
                        },
                        code({ node, inline, className, children, ...props }: any) {
                          const match = /language-(\w+)/.exec(className || '');
                          const codeString = String(children).replace(/\n$/, '');
                          const codeId = `code_${idx}_${codeString.length}_${codeString.slice(0, 24)}`;

                          return !inline && match ? (
                            <div className="relative my-3 rounded-lg overflow-hidden border border-[#ededed]/[0.08] bg-deep">
                              <div className="h-9 flex items-center justify-between px-3 bg-card border-b border-[#ededed]/[0.08] text-xs font-mono text-ink-muted">
                                <span>{match[1]}</span>
                                <button
                                  onClick={() => copyCodeSnippet(codeString, codeId)}
                                  className="flex items-center gap-1.5 text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft"
                                >
                                  {copiedCodeId === codeId ? (
                                    <>
                                      <Check className="w-3.5 h-3.5 text-semantic-positive" strokeWidth={1.5} />
                                      <span>Copied</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3.5 h-3.5 text-ink-muted" strokeWidth={1.5} />
                                      <span>Copy</span>
                                    </>
                                  )}
                                </button>
                              </div>
                              <pre className="p-3 overflow-x-auto text-xs font-mono text-ink-primary leading-6">
                                <code>{children}</code>
                              </pre>
                            </div>
                          ) : (
                            <code
                              className="px-1.5 py-0.5 rounded-[4px] bg-raised border border-[#ededed]/[0.08] font-mono text-xs text-ink-primary"
                              {...props}
                            >
                              {children}
                            </code>
                          );
                        },
                      }}
                    >
                      {message.content}
                    </ReactMarkdown>

                    {message.isStreaming && (
                      <span className="inline-block w-1.5 h-4 bg-ink-primary ml-1 align-middle" />
                    )}
                  </div>
                )}

                {message.sourceFiles && message.sourceFiles.length > 0 && (
                  <div className="mt-4 pt-3 border-t border-[#ededed]/[0.08] space-y-2">
                    <div className="text-xs font-mono text-ink-muted flex items-center gap-2 tabular-nums">
                      <FileCode className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
                      <span>Referenced lines ({message.sourceFiles.length})</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {message.sourceFiles.map((citation, cIdx) => (
                        <CitationBadge
                          key={cIdx}
                          filePath={citation.filePath}
                          startLine={citation.startLine}
                          endLine={citation.endLine}
                          onClick={onCitationClick}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {message.role === 'user' && (
                <div className="w-8 h-8 rounded-lg bg-ink-primary flex items-center justify-center text-canvas shrink-0 mt-0.5">
                  <UserIcon className="w-4 h-4" strokeWidth={1.5} />
                </div>
              )}
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Composer */}
      <div className="p-4 bg-canvas border-t border-[#ededed]/[0.08] shrink-0 space-y-3">
        {repoMissing && (
          <div className="max-w-3xl mx-auto p-3 rounded-xl bg-card border border-[#ededed]/[0.12] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-ink-secondary leading-relaxed">
              This repository index is no longer on the server after a backend restart. Re-index it to continue chatting.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              {onBackToRepos && (
                <button
                  type="button"
                  onClick={onBackToRepos}
                  className="h-8 px-3 rounded-lg bg-deep hover:bg-raised border border-[#ededed]/[0.08] text-xs text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft"
                >
                  Repositories
                </button>
              )}
              {onReindexRepo && (
                <button
                  type="button"
                  onClick={onReindexRepo}
                  className="h-8 px-3 rounded-lg bg-ink-primary hover:bg-white text-canvas text-xs font-medium transition-colors duration-150 ease-craft"
                >
                  Re-index repository
                </button>
              )}
            </div>
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="max-w-3xl mx-auto rounded-xl bg-card border border-[#ededed]/[0.08] focus-within:border-[#ededed]/25 transition-colors duration-150 ease-craft overflow-hidden"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            onChange={handleTextareaChange}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder={`Ask about ${repository.name}`}
            className="w-full bg-transparent px-4 py-3 text-sm text-ink-primary placeholder-ink-muted focus:outline-none resize-none leading-relaxed max-h-[180px]"
            disabled={isStreaming}
          />

          <div className="px-4 py-2 bg-deep border-t border-[#ededed]/[0.08] flex items-center justify-between text-xs text-ink-muted">
            <span className="font-mono hidden sm:inline">
              Enter to send · Shift+Enter for newline
            </span>
            <button
              type="submit"
              disabled={!input.trim() || isStreaming}
              className={`h-8 flex items-center gap-2 px-3 rounded-lg text-xs font-medium transition-[background-color,color,transform] duration-150 ease-craft ${
                input.trim() && !isStreaming
                  ? 'bg-ink-primary text-canvas hover:bg-white active:scale-[0.98]'
                  : 'bg-raised text-ink-muted cursor-not-allowed'
              }`}
            >
              <span>Ask</span>
              <Send className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
