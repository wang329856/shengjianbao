"use client";
import { saveSummarySettings } from '@/lib/summary-settings-api';
import { useSummaryDetail } from '@/hooks/meeting-details/useSummaryDetail';
import { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import {ArrowLeft} from 'lucide-react';
import {useRouter} from 'next/navigation';
import { MeetingSummary, SummaryProcessResponse } from '@/types';
import { useSidebar } from '@/components/Sidebar/SidebarProvider';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { TranscriptPanel } from '@/components/MeetingDetails/TranscriptPanel';
import { SummaryPanel } from '@/components/MeetingDetails/SummaryPanel';
import { MeetingDetailsSplitView, type MeetingDetailsTab } from '@/components/MeetingDetails/MeetingDetailsSplitView';
import { ModelConfig } from '@/components/ModelSettingsModal';

// Custom hooks
import { useMeetingData } from '@/hooks/meeting-details/useMeetingData';
import { defaultExtraction,useSummaryGeneration } from '@/hooks/meeting-details/useSummaryGeneration';
import { useTemplates } from '@/hooks/meeting-details/useTemplates';
import { useCopyOperations } from '@/hooks/meeting-details/useCopyOperations';
import { useMeetingOperations } from '@/hooks/meeting-details/useMeetingOperations';
import { useConfig } from '@/contexts/ConfigContext';

export default function PageContent({
  meeting,
  summaryData,
  initialSummary,
  shouldAutoGenerate = false,
  onAutoGenerateComplete,
  onMeetingUpdated,
  onRefetchTranscripts,
  // Pagination props for efficient transcript loading
  segments,
  hasMore,
  isLoadingMore,
  totalCount,
  loadedCount,
  onLoadMore,
}: {
  meeting: any;
  summaryData: MeetingSummary | null;
  initialSummary: SummaryProcessResponse | null;
  shouldAutoGenerate?: boolean;
  onAutoGenerateComplete?: () => void;
  onMeetingUpdated?: () => Promise<void>;
  onRefetchTranscripts?: () => Promise<void>;
  // Pagination props
  segments?: any[];
  hasMore?: boolean;
  isLoadingMore?: boolean;
  totalCount?: number;
  loadedCount?: number;
  onLoadMore?: () => void;
}) {
  console.log('📄 PAGE CONTENT: Initializing with data:', {
    meetingId: meeting.id,
    summaryDataKeys: summaryData ? Object.keys(summaryData) : null,
    transcriptsCount: meeting.transcripts?.length
  });

  // State
  const [background, setBackground] = useState({id:meeting.id,text:''});
  const customPrompt=background.id===meeting.id?background.text:'';
  const setCustomPrompt=(text:string)=>setBackground({id:meeting.id,text});
  const isRecording = false;
  const [activeTab, setActiveTab] = useState<MeetingDetailsTab>('transcript');

  // Ref to store the modal open function from SummaryGeneratorButtonGroup
  const openModelSettingsRef = useRef<(() => void) | null>(null);
  const autoSwitchedSummaryMeetingIdsRef = useRef(new Set<string>());
  const manuallySelectedTabMeetingIdsRef = useRef(new Set<string>());
  const autoGenerationStartedMeetingIdRef = useRef<string | null>(null);

  // Sidebar context
  const { serverAddress,setCurrentMeeting } = useSidebar();
  const router=useRouter();
  const [leaving,setLeaving]=useState(false);

  // Get model config from ConfigContext
  const { modelConfig, setModelConfig, isModelConfigLoading } = useConfig();

  // Custom hooks
  const meetingData = useMeetingData({ meeting, summaryData, onMeetingUpdated });
  const templates = useTemplates(meeting.id);
  async function backToLibrary(){
    if(leaving||meetingData.isSaving)return;
    setLeaving(true);
    try {
      const editor=meetingData.blockNoteSummaryRef.current;
      if(editor?.isDirty)await editor.saveSummary();
      const inProgress='textarea[data-transcript-editing="true"]';
      for(let attempt=0;attempt<60&&document.querySelector(inProgress+'[aria-busy="true"]');attempt++){
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      if(document.querySelector(inProgress))throw Error('请先保存转写修改或按 Esc 取消。');
      setCurrentMeeting(null);
      router.push('/library?return=1',{scroll:false});
    }catch(reason){
      toast.error('未能保存，已留在当前笔记',{description:String(reason)});
      setLeaving(false);
    }
  }

  // Callback to register the modal open function
  const handleRegisterModalOpen = (openFn: () => void) => {
    console.log('📝 Registering modal open function in PageContent');
    openModelSettingsRef.current = openFn;
  };

  // Callback to trigger modal open (called from error handler)
  const handleOpenModelSettings = () => {
    console.log('🔔 Opening model settings from PageContent');
    if (openModelSettingsRef.current) {
      openModelSettingsRef.current();
    } else {
      console.warn('⚠️ Modal open function not yet registered');
    }
  };

  // Save model config to backend database and sync via event
  const handleSaveModelConfig = async (config?: ModelConfig) => {
    if (!config) return;
    try {
      await saveSummarySettings(config);

      // Emit event so ConfigContext and other listeners stay in sync
      const { emit } = await import('@tauri-apps/api/event');
      await emit('model-config-updated', config);


    } catch (error) {
      console.error('Failed to save model config:', error);
      throw error;
    }
  };

  const { detailLevel, setDetailLevel, detailReady } = useSummaryDetail(meeting.id);
  const [extraction,setExtraction]=useState(defaultExtraction);
  const summaryGeneration = useSummaryGeneration({
    extraction,
    detailLevel,
    initialSummary,
    meeting,
    transcripts: meetingData.transcripts,
    modelConfig: modelConfig,
    isModelConfigLoading: isModelConfigLoading || !detailReady,
    selectedTemplate: templates.selectedTemplate,
    reference: templates.reference,
    onMeetingUpdated,
    updateMeetingTitle: meetingData.updateMeetingTitle,
    setAiSummary: meetingData.setAiSummary,
    onOpenModelSettings: handleOpenModelSettings,
  });

  const copyOperations = useCopyOperations({
    meeting,
    transcripts: meetingData.transcripts,
    meetingTitle: meetingData.meetingTitle,
    aiSummary: meetingData.aiSummary,
    blockNoteSummaryRef: meetingData.blockNoteSummaryRef,
  });

  const meetingOperations = useMeetingOperations({
    meeting,
  });

  // Track page view
  

  useEffect(() => {
    if (
      (meetingData.aiSummary || summaryGeneration.summaryStatus === 'completed')
      && !autoSwitchedSummaryMeetingIdsRef.current.has(meeting.id)
      && !manuallySelectedTabMeetingIdsRef.current.has(meeting.id)
    ) {
      autoSwitchedSummaryMeetingIdsRef.current.add(meeting.id);
      setActiveTab('summary');
    }
  }, [meeting.id, meetingData.aiSummary, summaryGeneration.summaryStatus]);

  // Auto-generate only after the model configuration has settled.
  useEffect(() => {
    if (
      !shouldAutoGenerate || !templates.ready
      || summaryGeneration.summaryStatus !== 'idle'
      || isModelConfigLoading || !detailReady
      || meetingData.transcripts.length === 0
      || autoGenerationStartedMeetingIdRef.current === meeting.id
    ) {
      return;
    }

    autoGenerationStartedMeetingIdRef.current = meeting.id;
    if (templates.reference) {
      onAutoGenerateComplete?.();
      toast.info('当前模板含历史样例，已暂停自动生成，请在纪要面板手动确认。');
      return;
    }
    console.log(`🤖 Auto-generating summary with ${modelConfig.provider}/${modelConfig.model}...`);
    onAutoGenerateComplete?.();
    void summaryGeneration.handleGenerateSummary('');
  }, [
    shouldAutoGenerate,
    templates.ready,
    detailReady,
    meeting.id,
    meetingData.transcripts.length,
    isModelConfigLoading,
    modelConfig.provider,
    modelConfig.model,
    summaryGeneration.handleGenerateSummary,
    summaryGeneration.summaryStatus,
    onAutoGenerateComplete,
  ]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
      className="flex h-full min-w-0 flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-center gap-2 border-b bg-background/70 px-3 py-1.5 text-xs">
        <button aria-label="返回笔记库" className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-secondary" disabled={leaving||meetingData.isSaving} onClick={()=>void backToLibrary()}><ArrowLeft size={16}/>笔记库</button>
        <span aria-hidden className="text-muted-foreground">/</span><span className="truncate text-muted-foreground">{meetingData.meetingTitle}</span>
        {meetingData.isSummaryDirty && <span className="ml-auto shrink-0 text-muted-foreground">{leaving?'正在保存…':'返回时自动保存'}</span>}
      </div>
      <div className="flex flex-1 min-w-0 overflow-hidden">
        <MeetingDetailsSplitView
          minutesOnly={meeting.id.startsWith('minutes-')}
          activeTab={activeTab}
          isSummaryLoading={
            summaryGeneration.summaryStatus === 'processing' ||
            summaryGeneration.summaryStatus === 'summarizing' ||
            summaryGeneration.summaryStatus === 'regenerating'
          }
          hasSummary={!!meetingData.aiSummary}
          onTabChange={(tab) => {
            manuallySelectedTabMeetingIdsRef.current.add(meeting.id);
            setActiveTab(tab);
          }}
          transcript={
            <TranscriptPanel
              transcripts={meetingData.transcripts}
              customPrompt={customPrompt}
              onPromptChange={setCustomPrompt}
              onCopyTranscript={copyOperations.handleCopyTranscript}
              onOpenMeetingFolder={meetingOperations.handleOpenMeetingFolder}
              isRecording={isRecording}
              disableAutoScroll={true}
              usePagination={true}
              segments={segments}
              hasMore={hasMore}
              isLoadingMore={isLoadingMore}
              totalCount={totalCount}
              loadedCount={loadedCount}
              onLoadMore={onLoadMore}
              meetingId={meeting.id}
              meetingFolderPath={meeting.folder_path}
              onRefetchTranscripts={onRefetchTranscripts}
            />
          }
          summary={({ toggleCollapse }) => (
            <SummaryPanel
              extraction={extraction}
              onExtractionChange={setExtraction}
              detailLevel={detailLevel}
              onDetailLevelChange={setDetailLevel}
              meeting={meeting}
              meetingTitle={meetingData.meetingTitle}
              summaryRef={meetingData.blockNoteSummaryRef}
              isSaving={meetingData.isSaving}
              isSummaryDirty={meetingData.isSummaryDirty}
              onSaveAll={meetingData.saveAllChanges}
              onRestore={summaryGeneration.restoreSavedSummary}
              onCopySummary={copyOperations.handleCopySummary}
              aiSummary={meetingData.aiSummary}
              summaryStatus={summaryGeneration.summaryStatus}
              transcripts={meetingData.transcripts}
              modelConfig={modelConfig}
              setModelConfig={setModelConfig}
              onSaveModelConfig={handleSaveModelConfig}
              onGenerateSummary={summaryGeneration.handleGenerateSummary}
              onStopGeneration={summaryGeneration.handleStopGeneration}
              customPrompt={customPrompt}
              onSaveSummary={meetingData.handleSaveSummary}
              onSummaryChange={meetingData.handleSummaryChange}
              onDirtyChange={meetingData.setIsSummaryDirty}
              summaryError={summaryGeneration.summaryError}
              onRegenerateSummary={summaryGeneration.handleRegenerateSummary}
              getSummaryStatusMessage={summaryGeneration.getSummaryStatusMessage}
              availableTemplates={templates.availableTemplates}
              selectedTemplate={templates.selectedTemplate}
              onTemplateSelect={templates.handleTemplateSelection}
              isModelConfigLoading={isModelConfigLoading || !detailReady}
              onOpenModelSettings={handleRegisterModalOpen}
              onCollapseSummary={meeting.id.startsWith('minutes-')?undefined:toggleCollapse}
            />
          )}
        />
      </div>
    </motion.div>
  );
}
