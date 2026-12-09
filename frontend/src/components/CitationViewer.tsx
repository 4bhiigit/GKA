'use client';

import React, { useState } from 'react';
import { X, Copy, Check, FileCode, ExternalLink } from 'lucide-react';
import { Citation } from '../lib/types';

interface CitationViewerProps {
  citation: Citation | null;
  onClose: () => void;
  repoUrl?: string;
  defaultBranch?: string;
}

export const CitationViewer: React.FC<CitationViewerProps> = ({
  citation,
  onClose,
  repoUrl,
  defaultBranch = 'main',
}) => {
  const [copied, setCopied] = useState(false);

  if (!citation) return null;

  const handleCopy = () => {
    if (citation.snippet) {
      navigator.clipboard.writeText(citation.snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const githubFileUrl = repoUrl
    ? `${repoUrl}/blob/${defaultBranch}/${citation.filePath}#L${citation.startLine}-L${citation.endLine}`
    : undefined;

  return (
    <div className="fixed inset-y-0 right-0 z-50 w-full sm:max-w-lg bg-card border-l border-[#ededed]/[0.10] flex flex-col animate-modal-enter shadow-[0_16px_48px_rgba(0,0,0,0.45)]">
      <div className="h-14 px-4 border-b border-[#ededed]/[0.08] flex items-center justify-between bg-deep">
        <div className="flex items-center gap-3 min-w-0">
          <FileCode className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-ink-primary truncate">
              {citation.filePath.split('/').pop()}
            </h3>
            <p className="text-xs text-ink-muted font-mono truncate">
              {citation.filePath}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {githubFileUrl && (
            <a
              href={githubFileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft"
              title="View on GitHub"
            >
              <ExternalLink className="w-4 h-4" strokeWidth={1.5} />
            </a>
          )}
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      <div className="h-10 px-4 bg-card border-b border-[#ededed]/[0.08] flex items-center justify-between text-xs text-ink-secondary">
        <span className="font-mono tabular-nums">
          Lines {citation.startLine}–{citation.endLine}
        </span>
        <button
          onClick={handleCopy}
          className="flex items-center gap-2 text-xs text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft"
        >
          {copied ? <Check className="w-4 h-4 text-semantic-positive" strokeWidth={1.5} /> : <Copy className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>

      <div className="flex-1 p-4 overflow-y-auto font-mono text-xs text-ink-primary bg-canvas">
        {citation.snippet ? (
          <pre className="whitespace-pre-wrap break-words leading-6 text-ink-secondary">
            {citation.snippet}
          </pre>
        ) : (
          <div className="text-ink-muted py-8 text-center text-xs">
            No preview snippet available for this citation
          </div>
        )}
      </div>
    </div>
  );
};
