'use client';

import React from 'react';
import { FileCode } from 'lucide-react';
import { Citation } from '../lib/types';

interface CitationBadgeProps {
  filePath: string;
  startLine: number;
  endLine?: number;
  onClick: (citation: Citation) => void;
  className?: string;
}

export const CitationBadge: React.FC<CitationBadgeProps> = ({
  filePath,
  startLine,
  endLine,
  onClick,
  className = '',
}) => {
  const actualEndLine = endLine || startLine;
  const fileName = filePath.split('/').pop() || filePath;

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onClick({
      filePath,
      startLine,
      endLine: actualEndLine,
    });
  };

  return (
    <button
      onClick={handleClick}
      type="button"
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 my-0.5 mx-1 rounded-[4px] text-xs font-mono tabular-nums bg-raised hover:bg-[#2c2c30] border border-[#ededed]/[0.10] hover:border-[#ededed]/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-ink-primary transition-[background-color,border-color,transform] duration-150 ease-craft active:scale-[0.98] align-middle cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40 ${className}`}
      title={`${filePath} lines ${startLine}-${actualEndLine}`}
    >
      <FileCode className="w-3.5 h-3.5 text-ink-muted shrink-0" strokeWidth={1.5} />
      <span className="font-medium text-ink-primary truncate max-w-[160px]">
        {fileName}
      </span>
      <span className="text-ink-secondary">
        :{startLine}{actualEndLine !== startLine ? `–${actualEndLine}` : ''}
      </span>
    </button>
  );
};
