'use client';

import React from 'react';
import { X, FileCode, Braces, FileText, File } from 'lucide-react';

export interface CodeTab {
  path: string;
  highlightLines?: [number, number];
}

interface CodeViewerTabsProps {
  tabs: CodeTab[];
  activeTabPath: string | null;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string, e: React.MouseEvent) => void;
  onCloseAll?: () => void;
}

export const CodeViewerTabs: React.FC<CodeViewerTabsProps> = ({
  tabs,
  activeTabPath,
  onSelectTab,
  onCloseTab,
  onCloseAll,
}) => {
  if (tabs.length === 0) return null;

  const getTabIcon = (filePath: string) => {
    const ext = filePath.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'ts':
      case 'tsx':
      case 'js':
      case 'jsx':
      case 'py':
      case 'go':
      case 'rs':
      case 'java':
      case 'c':
      case 'cpp':
      case 'cs':
      case 'rb':
      case 'php':
        return <FileCode className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
      case 'json':
      case 'yaml':
      case 'yml':
      case 'toml':
        return <Braces className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
      case 'md':
      case 'txt':
      case 'markdown':
        return <FileText className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
      default:
        return <File className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
    }
  };

  return (
    <div className="flex items-center justify-between bg-deep border-b border-[#ededed]/[0.08] px-2 py-2 select-none overflow-x-auto no-scrollbar gap-2">
      <div className="flex items-center gap-1 min-w-0">
        {tabs.map((tab) => {
          const isActive = tab.path === activeTabPath;
          const fileName = tab.path.split('/').pop() || tab.path;

          return (
            <div
              key={tab.path}
              onClick={() => onSelectTab(tab.path)}
              title={tab.path}
              className={`group relative h-8 flex items-center gap-2 px-3 rounded-[6px] text-xs font-mono cursor-pointer transition-colors duration-150 ease-craft border ${
                isActive
                  ? 'bg-raised text-ink-primary border-[#ededed]/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)] font-medium'
                  : 'bg-transparent text-ink-muted border-transparent hover:bg-card hover:text-ink-secondary'
              }`}
            >
              {getTabIcon(tab.path)}
              <span className="truncate max-w-[140px]">{fileName}</span>

              {tab.highlightLines && tab.highlightLines[0] > 0 && (
                <span className="text-xs font-mono tabular-nums px-1.5 py-0.5 rounded-[4px] bg-card text-ink-secondary border border-[#ededed]/[0.08]">
                  :{tab.highlightLines[0]}–{tab.highlightLines[1]}
                </span>
              )}

              <button
                onClick={(e) => onCloseTab(tab.path, e)}
                className="w-5 h-5 flex items-center justify-center rounded-[4px] hover:bg-card text-ink-muted hover:text-ink-primary transition-colors duration-150 ease-craft"
                title="Close tab"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            </div>
          );
        })}
      </div>

      {tabs.length > 2 && onCloseAll && (
        <button
          onClick={onCloseAll}
          className="text-xs text-ink-muted hover:text-ink-primary px-2 py-1 rounded-[6px] hover:bg-card transition-colors duration-150 ease-craft shrink-0"
          title="Close all tabs"
        >
          Close all
        </button>
      )}
    </div>
  );
};
