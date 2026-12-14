"use client";
import { SUMMARY_DETAIL_LABELS, type SummaryDetailLevel } from '@/lib/summary-detail-preferences';

import { ModelConfig, ModelSettingsModal } from '@/components/ModelSettingsModal';
import { Dialog, DialogContent, DialogTrigger, DialogTitle } from "@/components/ui/dialog";
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useRouter } from 'next/navigation';
import { Sparkles, Settings, Loader2, FileText, Check, Square, SlidersHorizontal } from 'lucide-react';
import { useState, useEffect, ReactNode } from 'react';

interface SummaryGeneratorButtonGroupProps {
  detailLevel?: SummaryDetailLevel;
  onDetailLevelChange?: (detail: SummaryDetailLevel) => void;
  languageSlot?: ReactNode;
  modelConfig: ModelConfig;
  setModelConfig: (config: ModelConfig | ((prev: ModelConfig) => ModelConfig)) => void;
  onSaveModelConfig: (config?: ModelConfig) => Promise<void>;
  onGenerateSummary: (customPrompt: string) => Promise<void>;
  onStopGeneration: () => void;
  customPrompt: string;
  summaryStatus: 'idle' | 'processing' | 'summarizing' | 'regenerating' | 'completed' | 'error';
  availableTemplates: Array<{ id: string, name: string, description: string }>;
  selectedTemplate: string;
  onTemplateSelect: (templateId: string, templateName: string) => void;
  hasTranscripts?: boolean;
  hasSummary?: boolean;
  isModelConfigLoading?: boolean;
  onOpenModelSettings?: (openFn: () => void) => void;
}

export function SummaryGeneratorButtonGroup({
  detailLevel = 'normal',
  onDetailLevelChange,
  modelConfig,
  setModelConfig,
  onSaveModelConfig,
  onGenerateSummary,
  onStopGeneration,
  customPrompt,
  summaryStatus,
  availableTemplates,
  selectedTemplate,
  onTemplateSelect,
  hasTranscripts = true,
  hasSummary = false,
  isModelConfigLoading = false,
  onOpenModelSettings,
  languageSlot
}: SummaryGeneratorButtonGroupProps) {
  const router = useRouter();
  const [settingsDialogOpen, setSettingsDialogOpen] = useState(false);

  // Expose the function to open the modal via callback registration
  useEffect(() => {
    if (onOpenModelSettings) {
      // Register our open dialog function with the parent by calling the callback
      // This allows the parent to store a reference to this function
      const openDialog = () => {
        console.log('📱 Opening model settings dialog via callback');
        setSettingsDialogOpen(true);
      };

      // Call the parent's callback with our open function
      // Note: This assumes onOpenModelSettings accepts a function parameter
      // We'll need to adjust the signature
      onOpenModelSettings(openDialog);
    }
  }, [onOpenModelSettings]);

  if (!hasTranscripts) {
    return null;
  }

  const isGenerating = summaryStatus === 'processing' || summaryStatus === 'summarizing' || summaryStatus === 'regenerating';

  return (
    <ButtonGroup className="max-w-full flex-wrap gap-y-2">
      {/* Generate Summary or Stop button */}
      {isGenerating ? (
        <Button
          variant="destructive"
          size="sm"
          className="gap-2 px-3"
          onClick={() => {
            onStopGeneration();
          }}
          title="停止生成纪要"
        >
          <Square size={15} fill="currentColor" />
          <span className="hidden @[24rem]:inline">停止</span>
        </Button>
      ) : (
        <Button
          variant="default"
          size="sm"
          className="gap-2 px-3 shadow-sm"
          onClick={() => {
            void onGenerateSummary(customPrompt);
          }}
          disabled={isModelConfigLoading}
          title={
            isModelConfigLoading
              ? "正在加载模型配置…"
              : hasSummary ? "重新生成 AI 纪要" : "生成 AI 纪要"
          }
        >
          {isModelConfigLoading ? (
            <>
              <Loader2 className="animate-spin" size={16} />
              <span className="hidden @[24rem]:inline">正在处理…</span>
            </>
          ) : (
            <>
              <Sparkles size={16} />
              <span className="hidden @[24rem]:inline">{hasSummary ? "重新生成纪要" : "生成纪要"}</span>
            </>
          )}
        </Button>
      )}

      <label className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground" title="控制纪要篇幅；不改变模型思考强度">
        <span>篇幅</span>
        <select aria-label="纪要篇幅" className="focus-ring h-8 rounded-lg border border-border/80 bg-card/80 px-2 text-xs font-medium text-foreground" value={detailLevel}
          disabled={isGenerating} onChange={(event) => onDetailLevelChange?.(event.target.value as SummaryDetailLevel)}>
          {(Object.keys(SUMMARY_DETAIL_LABELS) as SummaryDetailLevel[]).map((level) => <option key={level} value={level}>{SUMMARY_DETAIL_LABELS[level]}</option>)}
        </select>
      </label>
      {languageSlot}

      {/* Settings button */}
      <Dialog open={settingsDialogOpen} onOpenChange={setSettingsDialogOpen}>
        <DialogTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            title="纪要设置"
          >
            <Settings />
            <span className="hidden @[40rem]:inline">AI 模型</span>
          </Button>
        </DialogTrigger>
        <DialogContent
          aria-describedby={undefined}
          className="flex max-h-[86vh] w-[min(92vw,760px)] max-w-3xl flex-col gap-0 overflow-hidden p-0"
        >
          <div className="shrink-0 border-b border-border/60 bg-card/70 px-5 py-3.5 pr-12">
            <DialogTitle className="text-base font-semibold text-foreground">
              AI 纪要模型设置
            </DialogTitle>
          </div>
          <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <ModelSettingsModal
              onSave={async (config) => {
                await onSaveModelConfig(config);
                setSettingsDialogOpen(false);
              }}
              modelConfig={modelConfig}
              setModelConfig={setModelConfig}
              skipInitialFetch={true}
              layout="dialog"
            />
          </div>
        </DialogContent>
      </Dialog>

      {/* Template selector dropdown */}
      {availableTemplates.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              title="选择纪要模板"
            >
              <FileText />
              <span className="hidden @[40rem]:inline">模板</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {availableTemplates.map((template) => (
              <DropdownMenuItem
                key={template.id}
                onClick={() => onTemplateSelect(template.id, template.name)}
                title={template.description}
                className="flex items-center justify-between gap-2"
              >
                <span>{template.name}</span>
                {selectedTemplate === template.id && (
                  <Check className="h-4 w-4 text-green-600" />
                )}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => router.push('/settings?tab=summary')}
              className="flex items-center gap-2 text-primary"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>管理 / 自定义模板…</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </ButtonGroup>
  );
}
