'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  FolderInput,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Home,
  Trash2,
  Plus,
  Pencil,
  NotebookPen,
  Search,
  X,
} from 'lucide-react';
import { useRouter, usePathname } from 'next/navigation';
import { useSidebar } from './SidebarProvider';
import type { CurrentMeeting } from '@/components/Sidebar/SidebarProvider';
import { ConfirmationModal } from '../ConfirmationModel/confirmation-modal';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { TranscriptModelProps } from '@/components/TranscriptSettings';
import { invoke } from '@tauri-apps/api/core';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useTopicBrowser } from '@/components/Notebooks';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import Logo from '../Logo';
import Info from '../Info';
import packageJson from '../../../package.json';
import { saveSummarySettings } from '@/lib/summary-settings-api';
import {
  formatMeetingFullTime,
  formatMeetingShortTime,
  groupMeetingsByTime,
} from '@/lib/meeting-time';

const appVersion = packageJson.version;

interface SidebarItem {
  id: string;
  title: string;
  type: 'folder' | 'file';
  created_at?: string;
  children?: SidebarItem[];
}

const Sidebar: React.FC = () => {
  const router = useRouter();
  const browser = useTopicBrowser(() => router.push('/'));
  const pathname = usePathname();
  const {
    currentMeeting,
    setCurrentMeeting,
    sidebarItems,
    isCollapsed,
    toggleCollapse,
    searchTranscripts,
    searchResults,
    isSearching,
    meetings,
    setMeetings,
    serverAddress,
  } = useSidebar();

  const { isRecording } = useRecordingState();
  const { openImportDialog } = useImportDialog();
  const { betaFeatures } = useConfig();

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['meetings']));
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showModelSettings, setShowModelSettings] = useState(false);
  const [modelConfig, setModelConfig] = useState<ModelConfig>({
    provider: 'ollama',
    model: '',
    whisperModel: '',
    apiKey: null,
    ollamaEndpoint: null,
  });
  const [transcriptModelConfig, setTranscriptModelConfig] = useState<TranscriptModelProps>({
    provider: 'parakeet',
    model: 'parakeet-tdt-0.6b-v3-int8',
  });
  const [editModalState, setEditModalState] = useState<{
    isOpen: boolean;
    meetingId: string | null;
    currentTitle: string;
  }>({
    isOpen: false,
    meetingId: null,
    currentTitle: '',
  });
  const [editingTitle, setEditingTitle] = useState<string>('');
  const [deleteModalState, setDeleteModalState] = useState<{
    isOpen: boolean;
    itemId: string | null;
  }>({ isOpen: false, itemId: null });

  useEffect(() => {
    if (!expandedFolders.has('meetings')) {
      const next = new Set(expandedFolders);
      next.add('meetings');
      setExpandedFolders(next);
    }
  }, [expandedFolders]);

  useEffect(() => {
    const fetchModelConfig = async () => {
      if (!serverAddress) return;
      try {
        const data = (await invoke('api_get_model_config')) as any;
        if (data && data.provider !== null) {
          if (data.provider !== 'ollama' && !data.apiKey) {
            try {
              data.apiKey = (await invoke('api_get_api_key', {
                provider: data.provider,
              })) as string;
            } catch (err) {
              console.error('Failed to fetch API key:', err);
            }
          }
          setModelConfig(data);
        }
      } catch (error) {
        console.error('Failed to fetch model config:', error);
      }
    };
    fetchModelConfig();
  }, [serverAddress]);

  useEffect(() => {
    const fetchTranscriptSettings = async () => {
      if (!serverAddress) return;
      try {
        const data = (await invoke('api_get_transcript_config')) as any;
        if (data && data.provider !== null) {
          setTranscriptModelConfig(data);
        }
      } catch (error) {
        console.error('Failed to fetch transcript settings:', error);
      }
    };
    fetchTranscriptSettings();
  }, [serverAddress]);

  useEffect(() => {
    const setupListener = async () => {
      const { listen } = await import('@tauri-apps/api/event');
      return listen<ModelConfig>('model-config-updated', (event) => {
        setModelConfig(event.payload);
      });
    };
    let cleanup: (() => void) | undefined;
    setupListener().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, []);

  // Preserve tray openSettings hook
  useEffect(() => {
    (window as any).openSettings = () => {
      setShowModelSettings(true);
      router.push('/settings');
    };
    return () => {
      delete (window as any).openSettings;
    };
  }, [router]);

  // Keep references used by internal sync helpers available
  void showModelSettings;
  void modelConfig;
  void transcriptModelConfig;
  void saveSummarySettings;

  const handleSearchChange = useCallback(
    async (value: string) => {
      setSearchQuery(value);
      if (!value.trim()) return;
      await searchTranscripts(value);
      if (!expandedFolders.has('meetings')) {
        const next = new Set(expandedFolders);
        next.add('meetings');
        setExpandedFolders(next);
      }
    },
    [expandedFolders, searchTranscripts]
  );

  const filteredSidebarItems = useMemo(() => {
    if (!searchQuery.trim()) return sidebarItems;
    const lower = searchQuery.toLowerCase();

    if (searchResults.length > 0) {
      const matchedMeetingIds = new Set(searchResults.map((result) => result.id));
      return sidebarItems
        .map((folder) => {
          if (folder.type === 'folder') {
            if (!folder.children) return folder;
            const filteredChildren = folder.children.filter(
              (item) => matchedMeetingIds.has(item.id) || item.title.toLowerCase().includes(lower)
            );
            return { ...folder, children: filteredChildren };
          }
          return matchedMeetingIds.has(folder.id) || folder.title.toLowerCase().includes(lower)
            ? folder
            : undefined;
        })
        .filter((item): item is SidebarItem => item !== undefined);
    }

    return sidebarItems
      .map((folder) => {
        if (folder.type === 'folder') {
          if (!folder.children) return folder;
          const filteredChildren = folder.children.filter((item) =>
            item.title.toLowerCase().includes(lower)
          );
          return { ...folder, children: filteredChildren };
        }
        return folder.title.toLowerCase().includes(lower) ? folder : undefined;
      })
      .filter((item): item is SidebarItem => item !== undefined);
  }, [sidebarItems, searchQuery, searchResults]);

  const handleDelete = async (itemId: string) => {
    try {
      const { invoke: coreInvoke } = await import('@tauri-apps/api/core');
      await coreInvoke('api_delete_meeting', { meetingId: itemId });
      const updatedMeetings = meetings.filter((m: CurrentMeeting) => m.id !== itemId);
      setMeetings(updatedMeetings);
      toast.success('会议已删除', { description: '关联数据已移除' });
      if (currentMeeting?.id === itemId) {
        setCurrentMeeting({ id: 'intro-call', title: '+ 新会议' });
        router.push('/');
      }
    } catch (error) {
      console.error('Failed to delete meeting:', error);
      toast.error('删除会议失败', {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleDeleteConfirm = () => {
    if (deleteModalState.itemId) {
      void handleDelete(deleteModalState.itemId);
    }
    setDeleteModalState({ isOpen: false, itemId: null });
  };

  const handleEditStart = (meetingId: string, currentTitle: string) => {
    setEditModalState({ isOpen: true, meetingId, currentTitle });
    setEditingTitle(currentTitle);
  };

  const handleEditConfirm = async () => {
    const newTitle = editingTitle.trim();
    const meetingId = editModalState.meetingId;
    if (!meetingId) return;
    if (!newTitle) {
      toast.error('会议标题不能为空');
      return;
    }

    try {
      await invoke('api_save_meeting_title', { meetingId, title: newTitle });
      setMeetings(
        meetings.map((m: CurrentMeeting) =>
          m.id === meetingId ? { ...m, title: newTitle } : m
        )
      );
      if (currentMeeting?.id === meetingId) {
        setCurrentMeeting({ id: meetingId, title: newTitle });
      }
      toast.success('会议标题已更新');
      setEditModalState({ isOpen: false, meetingId: null, currentTitle: '' });
      setEditingTitle('');
    } catch (error) {
      console.error('Failed to update meeting title:', error);
      toast.error('更新会议标题失败', {
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleEditCancel = () => {
    setEditModalState({ isOpen: false, meetingId: null, currentTitle: '' });
    setEditingTitle('');
  };

  const toggleFolder = (folderId: string) => {
    const next = new Set(expandedFolders);
    if (next.has(folderId)) next.delete(folderId);
    else next.add(folderId);
    setExpandedFolders(next);
  };

  const findMatchingSnippet = (itemId: string) => {
    if (!searchQuery.trim() || !searchResults.length) return null;
    return searchResults.find((result) => result.id === itemId);
  };

  const isHomePage = pathname === '/';
  const isMeetingPage = pathname?.includes('/meeting-details');
  const isSettingsPage = pathname === '/settings';

  const renderMeetingItem = (item: SidebarItem) => {
    const isActive = item.type === 'file' && currentMeeting?.id === item.id && isMeetingPage;
    const isMeetingItem = item.id.includes('-') && !item.id.startsWith('intro-call');
    const matchingResult = isMeetingItem ? findMatchingSnippet(item.id) : null;
    const hasTranscriptMatch = !!matchingResult;
    const shortTime = formatMeetingShortTime(item.created_at);
    const fullTime = formatMeetingFullTime(item.created_at);

    const navigateToItem = () => {
      if (browser.selected && isMeetingItem) return browser.toggle(item.id);
      setCurrentMeeting({ id: item.id, title: item.title, created_at: item.created_at });
      const basePath = item.id.startsWith('intro-call')
        ? '/'
        : item.id.includes('-')
          ? `/meeting-details?id=${item.id}`
          : `/notes/${item.id}`;
      router.push(basePath);
    };

    return (
      <div
        key={item.id}
        draggable={isMeetingItem}
        onDragStart={event => event.dataTransfer.setData('application/x-meeting',item.id)}
        role="button"
        tabIndex={0}
        aria-current={isActive ? 'page' : undefined}
        title={fullTime ? `${item.title}\n记录时间：${fullTime}` : item.title}
        onClick={navigateToItem}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            navigateToItem();
          }
        }}
        className={`focus-ring group relative my-1 flex cursor-pointer flex-col rounded-xl border px-2.5 py-2.5 text-sm transition-all duration-150 ${
          isActive
            ? 'border-primary/45 bg-accent/85 text-accent-foreground shadow-sm'
            : hasTranscriptMatch
              ? 'border-warning/35 bg-warning/10 text-foreground hover:bg-warning/15'
              : 'border-border/45 bg-card/55 text-foreground/90 hover:border-primary/35 hover:bg-card/90 hover:text-foreground'
        }`}
      >
        {browser.selected && isMeetingItem && <span className="text-xs text-primary">{browser.selected.includes(item.id) ? '☑ 已选择' : '☐ 选择'}</span>}
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute bottom-2.5 left-0.5 top-2.5 w-1 rounded-full bg-primary"
          />
        )}
        <div className="flex w-full items-start gap-2">
          <div
            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${
              isActive
                ? 'bg-primary/15 text-primary'
                : isMeetingItem
                  ? 'bg-secondary/80 text-muted-foreground group-hover:text-primary'
                  : 'bg-accent text-primary'
            }`}
          >
            {isMeetingItem ? (
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className={`truncate text-[13px] leading-snug ${isActive ? 'font-semibold' : 'font-medium'}`}>
              {item.title}
            </div>
            {shortTime && (
              <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Clock className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                <span className="truncate">{shortTime}</span>
              </div>
            )}
          </div>
          {isMeetingItem && (
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEditStart(item.id, item.title);
                }}
                className="focus-ring rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-primary"
                aria-label={`编辑「${item.title}」标题`}
                title="重命名"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleteModalState({ isOpen: true, itemId: item.id });
                }}
                className="focus-ring rounded-md p-1 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                aria-label={`删除「${item.title}」`}
                title="删除会议"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {hasTranscriptMatch && (
          <div className="mt-1.5 ml-8 line-clamp-2 rounded-lg border border-warning/25 bg-warning/10 px-2 py-1 text-[11px] text-muted-foreground">
            <span className="font-medium text-warning">匹配：</span>
            {matchingResult.matchContext}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="主导航侧栏"
      className={`relative z-30 h-screen shrink-0 p-2.5 pr-1.5 transition-[width] duration-300 ease-out ${
        isCollapsed ? 'w-[5.25rem]' : 'w-[17.5rem]'
      }`}
    >
      <div className="glass-panel flex h-full w-full flex-col overflow-hidden rounded-2xl">
        {/* Top brand + collapse control */}
        <div
          className={`flex shrink-0 items-center border-b border-border/60 ${
            isCollapsed ? 'flex-col gap-2 px-2 py-3' : 'justify-between gap-1 px-3 py-3'
          }`}
        >
          <div className={isCollapsed ? '' : 'min-w-0 flex-1'}>
            <Logo isCollapsed={isCollapsed} />
          </div>
          <TooltipProvider delayDuration={200}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={toggleCollapse}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? '展开侧栏' : '收起侧栏'}
                  className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  {isCollapsed ? (
                    <PanelLeftOpen className="h-4 w-4" />
                  ) : (
                    <PanelLeftClose className="h-4 w-4" />
                  )}
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>{isCollapsed ? '展开侧栏' : '收起侧栏'}</p>
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        {isCollapsed ? (
          /* Collapsed Rail */
          <TooltipProvider delayDuration={150}>
            <nav aria-label="快捷导航" className="flex flex-1 flex-col items-center justify-between py-3">
              <div className="flex flex-col items-center gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => router.push('/')}
                      aria-current={isHomePage ? 'page' : undefined}
                      aria-label="首页与录音"
                      className={`focus-ring flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                        isHomePage
                          ? 'bg-accent text-primary shadow-sm'
                          : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                      }`}
                    >
                      <Home className="h-5 w-5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">首页与录音</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => {
                        toggleCollapse();
                        if (!expandedFolders.has('meetings')) toggleFolder('meetings');
                      }}
                      aria-label="展开会议笔记库"
                      className={`focus-ring flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                        isMeetingPage
                          ? 'bg-accent text-primary shadow-sm'
                          : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                      }`}
                    >
                      <NotebookPen className="h-5 w-5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    会议笔记库 ({meetings.length})
                  </TooltipContent>
                </Tooltip>

                {betaFeatures.importAndRetranscribe && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() => openImportDialog()}
                        aria-label="导入音频文件"
                        className="focus-ring flex h-10 w-10 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-secondary hover:text-primary"
                      >
                        <FolderInput className="h-5 w-5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right">导入音频文件</TooltipContent>
                  </Tooltip>
                )}
              </div>

              <div className="flex flex-col items-center gap-2">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => router.push('/settings')}
                      aria-current={isSettingsPage ? 'page' : undefined}
                      aria-label="设置"
                      className={`focus-ring flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
                        isSettingsPage
                          ? 'bg-accent text-primary shadow-sm'
                          : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                      }`}
                    >
                      <Settings className="h-5 w-5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">设置</TooltipContent>
                </Tooltip>
                <Info isCollapsed />
              </div>
            </nav>
          </TooltipProvider>
        ) : (
          /* Expanded Sidebar */
          <>
            {/* Primary Navigation */}
            <nav aria-label="主要页面" className="shrink-0 px-3 pt-2.5">
              <button
                type="button"
                onClick={() => router.push('/')}
                aria-current={isHomePage ? 'page' : undefined}
                className={`focus-ring flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                  isHomePage
                    ? 'bg-accent/85 text-accent-foreground shadow-sm'
                    : 'text-foreground/85 hover:bg-secondary/75 hover:text-foreground'
                }`}
              >
                <Home className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>首页与录音</span>
              </button>
            </nav>

            {/* Prominent Note Library Section */}
            <div className="mt-2.5 flex min-h-0 flex-1 flex-col px-2.5">
              {filteredSidebarItems
                .filter((item) => item.type === 'folder')
                .map((folder) => {
                  const isExpanded = expandedFolders.has(folder.id);
                  const children = (folder.children ?? []).filter(item => folder.id !== 'meetings' || browser.match(item));
                  const count = children.length;
                  const grouped = groupMeetingsByTime(children);
                  return (
                    <div
                      key={folder.id}
                      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border/65 bg-secondary/25"
                    >
                      <div className="shrink-0 border-b border-border/50 bg-card/55 px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => toggleFolder(folder.id)}
                          aria-expanded={isExpanded}
                          className="focus-ring flex w-full items-center justify-between rounded-lg px-1 py-0.5 text-left transition-colors hover:text-primary"
                        >
                          <span className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/15 text-primary">
                              <NotebookPen className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                            <span className="text-xs font-bold tracking-wide text-foreground">
                              {folder.title}
                            </span>
                            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              {count} 篇
                            </span>
                          </span>
                          <span className="flex items-center gap-1 text-muted-foreground">
                            {searchQuery && folder.id === 'meetings' && isSearching && (
                              <span className="text-[10px] font-normal text-primary animate-pulse">
                                搜索中…
                              </span>
                            )}
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </span>
                        </button>

                        {/* Search directly inside the Note Library */}
                        {isExpanded && (
                          <div className="relative mt-2 flex items-center">
                            <Search
                              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <Input
                              type="search"
                              aria-label="搜索会议标题或转写内容"
                              placeholder="搜索笔记标题或正文…"
                              value={searchQuery}
                              onChange={(e) => void handleSearchChange(e.target.value)}
                              className="h-8 rounded-lg bg-background/70 pl-8 pr-7 text-xs"
                            />
                            {searchQuery && (
                              <button
                                type="button"
                                onClick={() => void handleSearchChange('')}
                                aria-label="清除搜索"
                                className="focus-ring absolute right-1.5 rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 py-2">
                          {folder.id === 'meetings' && browser.panel}
                          {children.length > 0 ? (
                            <div className="space-y-3">
                              {grouped.map((group) => (
                                <div key={group.key}>
                                  <div className="mb-1 flex items-center justify-between px-1.5">
                                    <span className="text-[10px] font-semibold tracking-wider text-muted-foreground">
                                      {group.label}
                                    </span>
                                    <span className="text-[10px] text-muted-foreground/75">
                                      {group.items.length}
                                    </span>
                                  </div>
                                  <div>{group.items.map((child) => renderMeetingItem(child))}</div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="rounded-xl border border-dashed border-border/70 bg-card/45 px-3 py-6 text-center text-xs text-muted-foreground">
                              {searchQuery ? '没有找到匹配的会议笔记' : '笔记库还是空的，开始第一场录音吧'}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            {/* Clean Footer Navigation (no duplicate recording/theme clutter) */}
            <div className="shrink-0 space-y-2 border-t border-border/60 bg-card/35 p-3">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => router.push('/settings')}
                  aria-current={isSettingsPage ? 'page' : undefined}
                  className={`focus-ring flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium transition-colors ${
                    isSettingsPage
                      ? 'bg-accent text-accent-foreground'
                      : 'bg-secondary/60 text-secondary-foreground hover:bg-secondary'
                  }`}
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>设置</span>
                </button>
                <div className="flex items-center">
                  <Info isCollapsed={false} />
                </div>
              </div>

              <div className="text-center text-[11px] text-muted-foreground/80">
                生煎包 v{appVersion}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Confirmation Modal for Delete */}
      <ConfirmationModal
        isOpen={deleteModalState.isOpen}
        text="确认删除此会议？删除后无法撤销。"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteModalState({ isOpen: false, itemId: null })}
      />

      {/* Edit Meeting Title Modal */}
      <Dialog
        open={editModalState.isOpen}
        onOpenChange={(open) => {
          if (!open) handleEditCancel();
        }}
      >
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>编辑会议标题</DialogTitle>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <label htmlFor="meeting-title" className="block text-sm font-medium text-foreground">
              会议标题
            </label>
            <Input
              id="meeting-title"
              type="text"
              value={editingTitle}
              onChange={(e) => setEditingTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  void handleEditConfirm();
                } else if (e.key === 'Escape') {
                  handleEditCancel();
                }
              }}
              placeholder="输入会议标题"
              autoFocus
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={handleEditCancel}>
              取消
            </Button>
            <Button type="button" onClick={() => void handleEditConfirm()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
};

export default Sidebar;
