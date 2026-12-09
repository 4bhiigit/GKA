'use client';

import React, { useState, useEffect } from 'react';
import { X, Database, RefreshCw } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { fetchRepoSummary } from '../lib/api';

interface ArchitectureModalProps {
  isOpen: boolean;
  onClose: () => void;
  repositoryId: string;
  repoName: string;
  initialSummary?: string;
}

export const ArchitectureModal: React.FC<ArchitectureModalProps> = ({
  isOpen,
  onClose,
  repositoryId,
  repoName,
  initialSummary,
}) => {
  const [summary, setSummary] = useState(initialSummary || '');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSummary(initialSummary || '');
    setError(null);
  }, [repositoryId, initialSummary]);

  if (!isOpen) return null;

  const handleRefresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchRepoSummary(repositoryId, true);
      setSummary(res);
    } catch (err: any) {
      console.error('Failed to regenerate architecture summary', err);
      setError(err.message || 'Failed to regenerate architecture summary');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-deep/80">
      <div className="relative w-full max-w-xl bg-card border border-[#ededed]/[0.12] rounded-2xl p-6 shadow-[0_24px_64px_rgba(0,0,0,0.6)] max-h-[85vh] flex flex-col animate-modal-enter">
        <div className="flex items-center justify-between pb-4 border-b border-[#ededed]/[0.08] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-deep border border-[#ededed]/[0.08] flex items-center justify-center text-ink-secondary">
              <Database className="w-4 h-4" strokeWidth={1.5} />
            </div>
            <div>
              <h2 className="text-sm font-medium text-ink-primary">
                Architecture overview
              </h2>
              <p className="text-xs text-ink-muted font-mono">
                {repoName}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto py-4 pr-1">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center text-center space-y-2">
              <RefreshCw className="w-5 h-5 text-ink-primary animate-spin" strokeWidth={1.5} />
              <p className="text-xs text-ink-secondary">
                Synthesizing architecture summary
              </p>
            </div>
          ) : error ? (
            <div className="p-3 rounded-lg bg-deep border border-semantic-negative/40 text-semantic-negative text-xs">
              {error}
            </div>
          ) : summary ? (
            <div className="prose prose-invert prose-sm max-w-none text-ink-secondary leading-relaxed">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {summary}
              </ReactMarkdown>
            </div>
          ) : (
            <div className="py-12 text-center text-ink-muted text-xs">
              No architecture summary cached yet. Select Regenerate to create one.
            </div>
          )}
        </div>

        <div className="pt-4 border-t border-[#ededed]/[0.08] flex items-center justify-between shrink-0">
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="h-9 flex items-center gap-2 px-3 text-xs font-medium rounded-lg bg-deep hover:bg-raised border border-[#ededed]/[0.08] text-ink-secondary hover:text-ink-primary transition-colors duration-150 ease-craft disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.5} />
            <span>Regenerate</span>
          </button>

          <button
            onClick={onClose}
            className="h-9 px-4 text-xs font-medium rounded-lg bg-ink-primary hover:bg-white text-canvas transition-colors duration-150 ease-craft"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
