'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  FileCode,
  Copy,
  Check,
  ExternalLink,
  AlertCircle,
  EyeOff,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import { fetchRepoFile } from '../../lib/api';
import { RepoFileContent } from '../../lib/types';
import { highlightCodeWithLines, detectLanguageFromPath, HighlightedLine } from '../../lib/highlighter';

interface CodeViewerProps {
  repoId: string;
  owner: string;
  repoName: string;
  defaultBranch?: string;
  filePath: string;
  highlightLines?: [number, number];
  githubUrl?: string;
  isPrivate?: boolean;
  onClose?: () => void;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

export const CodeViewer: React.FC<CodeViewerProps> = ({
  repoId,
  owner,
  repoName,
  defaultBranch = 'main',
  filePath,
  highlightLines,
  githubUrl,
  isPrivate = false,
  onClose,
  isExpanded = false,
  onToggleExpand,
}) => {
  const [fileData, setFileData] = useState<RepoFileContent | null>(null);
  const [highlightedLines, setHighlightedLines] = useState<HighlightedLine[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; status?: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const targetLineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isCancelled = false;
    setIsLoading(true);
    setError(null);

    fetchRepoFile(repoId, filePath, defaultBranch, isPrivate, owner, repoName)
      .then((data) => {
        if (!isCancelled) {
          setFileData(data);
          const lang = data.language || detectLanguageFromPath(filePath);

          if (!data.isBinary && typeof data.content === 'string') {
            const lines = highlightCodeWithLines(data.content, lang, highlightLines);
            setHighlightedLines(lines);
          }
          setIsLoading(false);
        }
      })
      .catch((err: any) => {
        if (!isCancelled) {
          console.error('Failed to fetch file content:', err);
          setError({
            message: err.message || 'Failed to load file content',
            code: err.code,
            status: err.status,
          });
          setIsLoading(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [repoId, filePath, defaultBranch, isPrivate, owner, repoName]);

  useEffect(() => {
    if (fileData && !fileData.isBinary && fileData.content) {
      const lang = fileData.language || detectLanguageFromPath(filePath);
      const lines = highlightCodeWithLines(fileData.content, lang, highlightLines);
      setHighlightedLines(lines);
    }
  }, [highlightLines, fileData, filePath]);

  useEffect(() => {
    if (!isLoading && highlightLines && highlightLines[0] > 0) {
      const timer = setTimeout(() => {
        const lineId = `code-line-${highlightLines[0]}`;
        const el = document.getElementById(lineId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isLoading, highlightLines, filePath]);

  const handleCopyFull = () => {
    if (fileData?.content) {
      navigator.clipboard.writeText(fileData.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleCopySnippet = () => {
    if (fileData?.content && highlightLines && highlightLines[0] > 0) {
      const lines = fileData.content.split('\n');
      const start = Math.max(0, highlightLines[0] - 1);
      const end = Math.min(lines.length, highlightLines[1]);
      const snippet = lines.slice(start, end).join('\n');
      navigator.clipboard.writeText(snippet);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 2000);
    }
  };

  const externalGitHubUrl = githubUrl
    ? `${githubUrl}/blob/${defaultBranch}/${filePath}${
        highlightLines && highlightLines[0] > 0
          ? `#L${highlightLines[0]}-L${highlightLines[1]}`
          : ''
      }`
    : `https://github.com/${owner}/${repoName}/blob/${defaultBranch}/${filePath}`;

  return (
    <div className="h-full flex flex-col bg-canvas text-ink-primary relative overflow-hidden select-text">
      {/* Header */}
      <div className="h-12 flex items-center justify-between px-4 bg-deep border-b border-[#ededed]/[0.08] shrink-0 gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <FileCode className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
          <span className="text-xs font-mono font-medium text-ink-primary truncate max-w-[260px] sm:max-w-[360px]">
            {filePath}
          </span>
          {highlightLines && highlightLines[0] > 0 && (
            <span className="text-xs font-mono tabular-nums px-2 py-0.5 rounded-[4px] bg-raised text-ink-primary border border-[#ededed]/[0.10] shrink-0">
              L{highlightLines[0]}–{highlightLines[1]}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {highlightLines && highlightLines[0] > 0 && (
            <button
              onClick={handleCopySnippet}
              className="h-8 flex items-center gap-2 px-3 rounded-lg text-xs bg-card hover:bg-raised text-ink-secondary hover:text-ink-primary border border-[#ededed]/[0.08] transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              title="Copy cited lines"
            >
              {copiedSnippet ? (
                <>
                  <Check className="w-4 h-4 text-semantic-positive" strokeWidth={1.5} />
                  <span className="hidden sm:inline">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
                  <span className="hidden sm:inline">Copy cited</span>
                </>
              )}
            </button>
          )}

          <button
            onClick={handleCopyFull}
            className="h-8 flex items-center gap-2 px-3 rounded-lg text-xs bg-card hover:bg-raised text-ink-secondary hover:text-ink-primary border border-[#ededed]/[0.08] transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
            title="Copy full file"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-semantic-positive" strokeWidth={1.5} />
                <span className="hidden sm:inline">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
                <span className="hidden sm:inline">Copy file</span>
              </>
            )}
          </button>

          <a
            href={externalGitHubUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
            title="Open on GitHub"
          >
            <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
          </a>

          {onToggleExpand && (
            <button
              onClick={onToggleExpand}
              className="w-8 h-8 hidden sm:flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              title={isExpanded ? 'Collapse viewer' : 'Expand viewer'}
            >
              {isExpanded ? <Minimize2 className="w-4 h-4" strokeWidth={1.5} /> : <Maximize2 className="w-4 h-4" strokeWidth={1.5} />}
            </button>
          )}

          {onClose && (
            <button
              onClick={onClose}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
              title="Close viewer"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div ref={containerRef} className="flex-1 overflow-auto bg-canvas font-mono text-[13px] leading-6">
        {isLoading ? (
          <div className="p-6 space-y-3">
            <div className="h-4 bg-card rounded w-1/3" />
            <div className="h-4 bg-card rounded w-2/3" />
            <div className="h-4 bg-card rounded w-1/2" />
            <div className="h-4 bg-card rounded w-4/5" />
            <div className="h-4 bg-card rounded w-3/5" />
            <div className="h-4 bg-card rounded w-2/5" />
          </div>
        ) : error ? (
          <div className="p-6 text-center max-w-md mx-auto my-12 space-y-4 bg-card border border-[#ededed]/[0.08] rounded-xl">
            <AlertCircle className="w-5 h-5 text-semantic-negative mx-auto" strokeWidth={1.5} />
            <div className="space-y-1">
              <h4 className="text-sm font-medium text-ink-primary">
                {error.code === 'FILE_NOT_FOUND'
                  ? 'File not found on GitHub'
                  : error.code === 'RATE_LIMIT_OR_FORBIDDEN'
                  ? 'GitHub access rate-limited'
                  : 'Unable to load file'}
              </h4>
              <p className="text-xs text-ink-secondary leading-relaxed">{error.message}</p>
            </div>
            <a
              href={externalGitHubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-2 px-3 rounded-lg bg-raised hover:bg-[#2c2c30] text-xs font-medium text-ink-primary border border-[#ededed]/[0.08] transition-colors duration-150 ease-craft"
            >
              <ExternalLink className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
              <span>View on GitHub</span>
            </a>
          </div>
        ) : fileData?.isBinary ? (
          <div className="p-6 text-center max-w-md mx-auto my-12 space-y-4 bg-card border border-[#ededed]/[0.08] rounded-xl">
            <EyeOff className="w-5 h-5 text-ink-muted mx-auto" strokeWidth={1.5} />
            <div className="space-y-1">
              <h4 className="text-sm font-medium text-ink-primary">Binary file</h4>
              <p className="text-xs text-ink-secondary">
                {filePath.split('.').pop()?.toUpperCase()} assets cannot be rendered as source text.
              </p>
            </div>
            <a
              href={externalGitHubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-2 px-4 rounded-lg bg-ink-primary hover:bg-white text-canvas font-medium text-xs transition-colors duration-150 ease-craft"
            >
              <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
              <span>Open on GitHub</span>
            </a>
          </div>
        ) : (
          <div className="min-w-full py-2">
            {highlightedLines.map((line) => {
              const isTargetLine = highlightLines && highlightLines[0] === line.lineNumber;

              return (
                <div
                  key={line.lineNumber}
                  id={`code-line-${line.lineNumber}`}
                  ref={isTargetLine ? targetLineRef : undefined}
                  className={`flex items-start transition-colors duration-150 ease-craft group ${
                    line.isHighlighted
                      ? 'bg-raised border-l-2 border-[#ededed]'
                      : 'hover:bg-card border-l-2 border-transparent'
                  }`}
                >
                  <div
                    className={`w-14 px-3 py-0.5 text-right select-none shrink-0 font-mono text-xs tabular-nums ${
                      line.isHighlighted
                        ? 'text-ink-primary font-medium'
                        : 'text-ink-muted group-hover:text-ink-secondary'
                    }`}
                  >
                    {line.lineNumber}
                  </div>

                  <div
                    className="flex-1 px-3 py-0.5 whitespace-pre overflow-x-auto text-ink-primary"
                    dangerouslySetInnerHTML={{ __html: line.html }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      {fileData && !isLoading && !error && (
        <div className="h-9 px-4 bg-deep border-t border-[#ededed]/[0.08] flex items-center justify-between text-xs text-ink-muted shrink-0 font-mono tabular-nums">
          <div className="flex items-center gap-4">
            <span>{highlightedLines.length} lines</span>
            <span>{(fileData.size / 1024).toFixed(1)} KB</span>
          </div>
          <span className="text-ink-secondary">{fileData.language || 'text'}</span>
        </div>
      )}
    </div>
  );
};
