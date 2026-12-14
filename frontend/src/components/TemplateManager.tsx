'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  FileJson,
  FolderInput,
  LayoutTemplate,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { BentoCard } from '@/components/design-system/BentoGrid';

export interface TemplateSection {
  title: string;
  instruction: string;
  format: 'list' | 'paragraph' | 'string';
  item_format?: string | null;
}

export interface FullTemplateItem {
  id: string;
  name: string;
  description: string;
  sections: TemplateSection[];
  isBuiltin: boolean;
  isCustom: boolean;
  isOverridden: boolean;
}

const EMPTY_SECTION = (): TemplateSection => ({
  title: '',
  instruction: '',
  format: 'list',
  item_format: '',
});

export function TemplateManager() {
  const [templates, setTemplates] = useState<FullTemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingIsNew, setEditingIsNew] = useState(true);
  const [draftId, setDraftId] = useState('');
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftSections, setDraftSections] = useState<TemplateSection[]>([EMPTY_SECTION()]);
  const [saving, setSaving] = useState(false);

  const [importId, setImportId] = useState('');
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchTemplates = async () => {
    setLoading(true);
    try {
      const list = await invoke<FullTemplateItem[]>('api_list_templates_detailed');
      setTemplates(list.filter((t) => t.id !== 'auto'));
    } catch (error) {
      toast.error('加载纪要模板失败', { description: String(error) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchTemplates();
  }, []);

  const openCreate = () => {
    setEditingIsNew(true);
    setDraftId(`custom_${Date.now().toString().slice(-6)}`);
    setDraftName('');
    setDraftDesc('');
    setDraftSections([
      {
        title: '核心结论',
        instruction: '用 3-5 条简明列出本次会议达成的关键决议',
        format: 'list',
        item_format: '',
      },
      {
        title: '行动项与负责人',
        instruction: '提取待办事项、责任人与截止时间',
        format: 'list',
        item_format: '[负责人] 事项内容（截止日期）',
      },
    ]);
    setEditorOpen(true);
  };

  const openEdit = (tpl: FullTemplateItem) => {
    setEditingIsNew(false);
    setDraftId(tpl.id);
    setDraftName(tpl.name);
    setDraftDesc(tpl.description);
    setDraftSections(
      tpl.sections.length > 0
        ? tpl.sections.map((s) => ({
            title: s.title,
            instruction: s.instruction,
            format: (s.format === 'paragraph' || s.format === 'string' ? s.format : 'list'),
            item_format: s.item_format ?? '',
          }))
        : [EMPTY_SECTION()]
    );
    setEditorOpen(true);
  };

  const openClone = (tpl: FullTemplateItem) => {
    setEditingIsNew(true);
    setDraftId(`${tpl.id}_copy_${Date.now().toString().slice(-4)}`);
    setDraftName(`${tpl.name}（自定义版）`);
    setDraftDesc(tpl.description);
    setDraftSections(
      tpl.sections.map((s) => ({
        title: s.title,
        instruction: s.instruction,
        format: (s.format === 'paragraph' || s.format === 'string' ? s.format : 'list'),
        item_format: s.item_format ?? '',
      }))
    );
    setEditorOpen(true);
  };

  const handleSaveTemplate = async () => {
    if (!draftId.trim() || !draftName.trim() || !draftDesc.trim()) {
      toast.error('请填写模板 ID、名称与简介');
      return;
    }
    const cleanedSections = draftSections
      .map((s) => ({
        title: s.title.trim(),
        instruction: s.instruction.trim(),
        format: s.format,
        item_format: s.item_format?.trim() ? s.item_format.trim() : undefined,
      }))
      .filter((s) => s.title || s.instruction);

    if (cleanedSections.length === 0) {
      toast.error('请至少添加一个完整栏目');
      return;
    }

    setSaving(true);
    try {
      await invoke('api_save_custom_template', {
        id: draftId.trim(),
        template: {
          name: draftName.trim(),
          description: draftDesc.trim(),
          sections: cleanedSections,
        },
      });
      toast.success('纪要模板已保存', {
        description: `模板「${draftName.trim()}」已生效，可在会议详情页直接使用。`,
      });
      setEditorOpen(false);
      window.dispatchEvent(new Event('templates-updated'));
      await fetchTemplates();
    } catch (error) {
      toast.error('保存模板失败', { description: String(error) });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrReset = async (tpl: FullTemplateItem) => {
    try {
      await invoke('api_delete_custom_template', { id: tpl.id });
      toast.success(tpl.isBuiltin ? `已恢复「${tpl.name}」为系统默认` : `已删除自定义模板「${tpl.name}」`);
      window.dispatchEvent(new Event('templates-updated'));
      await fetchTemplates();
    } catch (error) {
      toast.error('操作失败', { description: String(error) });
    }
  };

  const handleExportDownload = async (tpl: FullTemplateItem) => {
    try {
      const json = await invoke<string>('api_export_template', { id: tpl.id });
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${tpl.id}.shengjian-template.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`已导出模板「${tpl.name}」`, {
        description: '可直接将此 JSON 文件发给同事导入使用。',
      });
    } catch (error) {
      toast.error('导出模板失败', { description: String(error) });
    }
  };

  const handleCopyJson = async (tpl: FullTemplateItem) => {
    try {
      const json = await invoke<string>('api_export_template', { id: tpl.id });
      await navigator.clipboard.writeText(json);
      toast.success(`已复制「${tpl.name}」模板 JSON`, {
        description: '同事粘贴到「导入模板」即可一键复用。',
      });
    } catch (error) {
      toast.error('复制失败', { description: String(error) });
    }
  };

  const handleImportSubmit = async () => {
    if (!importText.trim()) {
      toast.error('请先选择文件或粘贴 JSON / Markdown 模板内容');
      return;
    }
    setImporting(true);
    try {
      const created = await invoke<FullTemplateItem>('api_import_template', {
        id: importId.trim() || null,
        content: importText,
      });
      toast.success(`已导入模板「${created.name}」`);
      setImportOpen(false);
      setImportId('');
      setImportText('');
      window.dispatchEvent(new Event('templates-updated'));
      await fetchTemplates();
    } catch (error) {
      toast.error('导入模板失败', { description: String(error) });
    } finally {
      setImporting(false);
    }
  };

  const handleFileChosen = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result ?? ''));
      if (!importId.trim()) {
        const stem = file.name
          .replace(/\.shengjian-template\.json$/i, '')
          .replace(/\.(json|md|txt)$/i, '')
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        if (stem) setImportId(stem);
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= draftSections.length) return;
    setDraftSections((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  return (
    <BentoCard className="p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <LayoutTemplate className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-semibold text-foreground">纪要模板管理（自定义 / 导入导出）</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              可自由新建、改写内置模板，或导出 JSON 分享给同事；导入支持标准 JSON 与 Markdown 提纲（# 模板名 + ## 栏目）。
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setImportOpen(true)}>
            <FolderInput className="mr-1.5 h-3.5 w-3.5" />
            导入模板
          </Button>
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            新建模板
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="py-4 text-center text-xs text-muted-foreground">正在加载模板库…</p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="flex flex-col justify-between rounded-xl border border-border/65 bg-secondary/30 p-3.5 transition-colors hover:border-primary/35"
            >
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-semibold text-foreground">{tpl.name}</span>
                  {tpl.isCustom && (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
                      自定义
                    </span>
                  )}
                  {tpl.isOverridden && (
                    <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[10px] font-medium text-warning">
                      已改写内置
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  {tpl.description}
                </p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {tpl.sections.map((sec, idx) => (
                    <span
                      key={`${tpl.id}-${idx}`}
                      className="rounded-md bg-card/85 px-1.5 py-0.5 text-[10px] text-muted-foreground border border-border/50"
                    >
                      {sec.title}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-1 border-t border-border/45 pt-2.5">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => openEdit(tpl)}
                >
                  <Pencil className="mr-1 h-3 w-3" />
                  编辑
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => openClone(tpl)}
                >
                  <Copy className="mr-1 h-3 w-3" />
                  复制新建
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => void handleExportDownload(tpl)}
                  title="导出为 .json 文件发给同事"
                >
                  <Download className="mr-1 h-3 w-3" />
                  导出
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => void handleCopyJson(tpl)}
                  title="复制模板 JSON"
                >
                  <FileJson className="mr-1 h-3 w-3" />
                  复制JSON
                </Button>
                {(tpl.isCustom || tpl.isOverridden) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                    onClick={() => void handleDeleteOrReset(tpl)}
                    title={tpl.isOverridden ? '恢复为系统默认模板' : '删除此自定义模板'}
                  >
                    {tpl.isOverridden ? (
                      <>
                        <RotateCcw className="mr-1 h-3 w-3" />
                        恢复默认
                      </>
                    ) : (
                      <>
                        <Trash2 className="mr-1 h-3 w-3" />
                        删除
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Template Editor Dialog */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-[660px]">
          <DialogHeader>
            <DialogTitle>{editingIsNew ? '新建自定义纪要模板' : `编辑模板：${draftName}`}</DialogTitle>
            <DialogDescription>
              按你或团队的汇报习惯定义章节栏目与 AI 提炼要求，保存后立即生效。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="tpl-name" className="text-xs">模板名称</Label>
                <Input
                  id="tpl-name"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="例如：周例会汇报模板"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="tpl-id" className="text-xs">模板标识 ID（英文/数字/下划线）</Label>
                <Input
                  id="tpl-id"
                  value={draftId}
                  disabled={!editingIsNew}
                  onChange={(e) => setDraftId(e.target.value)}
                  placeholder="weekly_boss_report"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="tpl-desc" className="text-xs">模板简介</Label>
              <Input
                id="tpl-desc"
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="例如：面向管理层的精炼周会纪要，突出风险、决议与负责人"
              />
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs font-semibold">纪要栏目列表（{draftSections.length}）</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDraftSections((prev) => [...prev, EMPTY_SECTION()])}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  添加栏目
                </Button>
              </div>

              {draftSections.map((section, idx) => (
                <div
                  key={idx}
                  className="space-y-2.5 rounded-xl border border-border/70 bg-secondary/25 p-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-bold text-primary">
                      {idx + 1}
                    </span>
                    <Input
                      value={section.title}
                      onChange={(e) =>
                        setDraftSections((prev) =>
                          prev.map((s, i) => (i === idx ? { ...s, title: e.target.value } : s))
                        )
                      }
                      placeholder="栏目名称（如：关键决议 / 风险与阻塞）"
                      className="h-8 flex-1 text-xs"
                    />
                    <select
                      aria-label="输出格式"
                      value={section.format}
                      onChange={(e) =>
                        setDraftSections((prev) =>
                          prev.map((s, i) =>
                            i === idx
                              ? { ...s, format: e.target.value as TemplateSection['format'] }
                              : s
                          )
                        )
                      }
                      className="focus-ring h-8 rounded-lg border border-input bg-card px-2 text-xs text-foreground"
                    >
                      <option value="list">要点列表</option>
                      <option value="paragraph">连贯段落</option>
                      <option value="string">一句话概括</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => moveSection(idx, -1)}
                      disabled={idx === 0}
                      className="rounded p-1 text-muted-foreground hover:bg-secondary disabled:opacity-30"
                      aria-label="上移"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveSection(idx, 1)}
                      disabled={idx === draftSections.length - 1}
                      className="rounded p-1 text-muted-foreground hover:bg-secondary disabled:opacity-30"
                      aria-label="下移"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftSections((prev) =>
                          prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev
                        )
                      }
                      disabled={draftSections.length <= 1}
                      className="rounded p-1 text-muted-foreground hover:text-destructive disabled:opacity-30"
                      aria-label="删除栏目"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <textarea
                    rows={2}
                    value={section.instruction}
                    onChange={(e) =>
                      setDraftSections((prev) =>
                        prev.map((s, i) =>
                          i === idx ? { ...s, instruction: e.target.value } : s
                        )
                      )
                    }
                    placeholder="告诉 AI 这个栏目要重点提炼什么（例如：列出所有明确敲定的方案、负责部门和排期）"
                    className="focus-ring w-full rounded-lg border border-input bg-card/85 px-2.5 py-1.5 text-xs text-foreground"
                  />

                  {section.format === 'list' && (
                    <Input
                      value={section.item_format ?? ''}
                      onChange={(e) =>
                        setDraftSections((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, item_format: e.target.value } : s
                          )
                        )
                      }
                      placeholder="可选：固定条目格式，例如 [负责人] 事项描述（截止日期）"
                      className="h-7 text-[11px]"
                    />
                  )}
                </div>
              ))}
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setEditorOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={saving} onClick={() => void handleSaveTemplate()}>
              {saving ? '保存中…' : '保存模板'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Import Template Dialog */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>导入纪要模板（JSON / Markdown）</DialogTitle>
            <DialogDescription>
              支持导入同事导出的 .json 模板文件，或直接粘贴 Markdown 提纲（以 # 模板名 和 ## 栏目名 组织）。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.md,.txt"
                onChange={handleFileChosen}
                className="hidden"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                <FolderInput className="mr-1.5 h-3.5 w-3.5" />
                从本地文件读取 (.json / .md)
              </Button>
            </div>

            <div className="space-y-1">
              <Label htmlFor="import-tpl-id" className="text-xs">
                模板 ID（可选，留空自动生成）
              </Label>
              <Input
                id="import-tpl-id"
                value={importId}
                onChange={(e) => setImportId(e.target.value)}
                placeholder="例如：team_review"
                className="h-8 font-mono text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="import-tpl-content" className="text-xs">
                模板内容（JSON 或 Markdown 提纲）
              </Label>
              <textarea
                id="import-tpl-content"
                rows={8}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder={'# 老板周会模板\n简洁汇报核心结论与风险\n\n## 核心结论\n提炼本周最关键的 3 个决定\n\n## 行动项\n按「负责人 + 事项 + 截止日」列出'}
                className="focus-ring w-full rounded-xl border border-input bg-card/85 p-3 font-mono text-xs text-foreground"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setImportOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={importing} onClick={() => void handleImportSubmit()}>
              {importing ? '导入中…' : '确认导入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </BentoCard>
  );
}
