'use client';

import React, { useState, useMemo } from 'react';
import { FileNode } from '../lib/types';
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FileCode,
  FileText,
  Search,
  ChevronsDownUp,
  ChevronsUpDown,
  File,
  Braces,
} from 'lucide-react';

interface FileTreeExplorerProps {
  files: FileNode[];
  onSelectFile?: (filePath: string) => void;
}

export const FileTreeExplorer: React.FC<FileTreeExplorerProps> = ({ files, onSelectFile }) => {
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({
    src: true,
    lib: true,
    app: true,
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [allExpanded, setAllExpanded] = useState(false);

  const toggleFolder = (path: string) => {
    setExpandedFolders((prev) => ({
      ...prev,
      [path]: !prev[path],
    }));
  };

  const toggleAllFolders = () => {
    const nextState = !allExpanded;
    setAllExpanded(nextState);

    const newMap: Record<string, boolean> = {};
    const collect = (nodes: FileNode[]) => {
      nodes.forEach((n) => {
        if (n.type === 'directory') {
          newMap[n.path] = nextState;
          if (n.children) collect(n.children);
        }
      });
    };
    collect(files);
    setExpandedFolders(newMap);
  };

  const filteredFiles = useMemo(() => {
    if (!searchQuery.trim()) return files;

    const query = searchQuery.toLowerCase();
    const filterNodes = (nodes: FileNode[]): FileNode[] => {
      return nodes
        .map((node) => {
          if (node.type === 'file') {
            return node.name.toLowerCase().includes(query) || node.path.toLowerCase().includes(query)
              ? node
              : null;
          }
          if (node.children) {
            const filteredChildren = filterNodes(node.children);
            if (filteredChildren.length > 0) {
              return { ...node, children: filteredChildren };
            }
          }
          return node.name.toLowerCase().includes(query) ? node : null;
        })
        .filter(Boolean) as FileNode[];
    };

    return filterNodes(files);
  }, [files, searchQuery]);

  const getFileIcon = (fileName: string) => {
    const ext = fileName.split('.').pop()?.toLowerCase();
    switch (ext) {
      case 'ts':
      case 'tsx':
      case 'js':
      case 'jsx':
      case 'py':
      case 'go':
      case 'rs':
      case 'java':
        return <FileCode className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
      case 'json':
      case 'yaml':
      case 'yml':
      case 'toml':
        return <Braces className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
      case 'md':
      case 'txt':
        return <FileText className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
      default:
        return <File className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />;
    }
  };

  const renderTree = (nodes: FileNode[], level: number = 0) => {
    return nodes.map((node) => {
      const isDir = node.type === 'directory';
      const isExpanded = isDir ? (searchQuery ? true : !!expandedFolders[node.path]) : false;

      return (
        <div key={node.path} className="select-none">
          <button
            type="button"
            onClick={() => {
              if (isDir) {
                toggleFolder(node.path);
              } else if (onSelectFile) {
                onSelectFile(node.path);
              }
            }}
            style={{ paddingLeft: `${level * 12 + 8}px` }}
            className={`w-full h-8 flex items-center gap-2 pr-2 rounded-lg text-left transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40 ${
              isDir
                ? 'text-ink-secondary hover:text-ink-primary hover:bg-raised/70 text-[13px] font-medium'
                : 'text-ink-secondary hover:text-ink-primary hover:bg-raised/70 font-mono text-xs'
            }`}
          >
            {isDir ? (
              <>
                <span className="w-4 h-4 flex items-center justify-center text-ink-muted shrink-0">
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4" strokeWidth={1.5} />
                  ) : (
                    <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
                  )}
                </span>
                {isExpanded ? (
                  <FolderOpen className="w-4 h-4 text-ink-secondary shrink-0" strokeWidth={1.5} />
                ) : (
                  <Folder className="w-4 h-4 text-ink-muted shrink-0" strokeWidth={1.5} />
                )}
                <span className="truncate">{node.name}</span>
                {node.children && (
                  <span className="ml-auto text-xs text-ink-muted font-mono tabular-nums">
                    {node.children.length}
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="w-4 shrink-0" />
                {getFileIcon(node.name)}
                <span className="truncate">{node.name}</span>
                {node.size !== undefined && (
                  <span className="ml-auto text-xs text-ink-muted font-mono tabular-nums">
                    {Math.max(1, Math.round(node.size / 1024))} KB
                  </span>
                )}
              </>
            )}
          </button>

          {isDir && isExpanded && node.children && (
            <div className="relative">
              <div
                className="absolute top-0 bottom-0 border-l border-[#ededed]/[0.06] pointer-events-none"
                style={{ left: `${level * 12 + 16}px` }}
              />
              {renderTree(node.children, level + 1)}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <div className="h-full flex flex-col bg-deep text-ink-primary select-none">
      <div className="p-4 border-b border-[#ededed]/[0.08] space-y-3 shrink-0">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Folder className="w-4 h-4 text-ink-muted" strokeWidth={1.5} />
            <span className="text-xs font-medium text-ink-secondary">
              Files
            </span>
          </div>

          <button
            onClick={toggleAllFolders}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary hover:bg-raised transition-colors duration-150 ease-craft focus:outline-none focus-visible:ring-1 focus-visible:ring-[#ededed]/40"
            title={allExpanded ? 'Collapse all' : 'Expand all'}
          >
            {allExpanded ? (
              <ChevronsDownUp className="w-4 h-4" strokeWidth={1.5} />
            ) : (
              <ChevronsUpDown className="w-4 h-4" strokeWidth={1.5} />
            )}
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" strokeWidth={1.5} />
          <input
            type="text"
            placeholder="Filter files"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-9 bg-canvas border border-[#ededed]/[0.08] focus:border-[#ededed]/25 rounded-lg pl-9 pr-3 text-xs text-ink-primary placeholder-ink-muted focus:outline-none transition-colors duration-150 ease-craft font-mono"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {filteredFiles.length > 0 ? (
          renderTree(filteredFiles)
        ) : (
          <div className="p-4 text-center text-xs text-ink-muted">
            {searchQuery ? 'No matching files' : 'No indexed files'}
          </div>
        )}
      </div>
    </div>
  );
};
