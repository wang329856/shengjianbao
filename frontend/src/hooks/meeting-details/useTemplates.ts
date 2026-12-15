import { useState, useEffect, useCallback } from 'react';
import { invoke as invokeTauri } from '@tauri-apps/api/core';
import { toast } from 'sonner';

import { useLibrary } from '@/components/Notebooks';
import {selectTemplate,templatePreferences,type TemplateChoice} from '@/lib/template-preferences';
export function useTemplates(meeting?:string) {
  const library = useLibrary();
  const [loaded,finish] = useState(false);
  const preferred = library.topics.find(topic=>topic.id===library.links[meeting??''])?.template;
  const [availableTemplates, setAvailableTemplates] = useState<TemplateChoice[]>([]);
  const [manual, setManual] = useState<{meeting?:string;id:string}>();
  const selectedTemplate=selectTemplate(availableTemplates,manual?.meeting===meeting?manual?.id:undefined,preferred,templatePreferences().preferred);
  const chosen=availableTemplates.find(item=>item.id===selectedTemplate);

  // Fetch available templates on mount and whenever user edits/imports templates
  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        const templates = await invokeTauri('api_list_templates') as Array<{
          id: string;
          name: string;
          description: string;
        }>;
        setAvailableTemplates(templates);
      } catch (error) {
        console.error('Failed to fetch templates:', error);
      } finally {
        finish(true);
      }
    };
    void fetchTemplates();
    const handleUpdated = () => void fetchTemplates();
    window.addEventListener('templates-updated', handleUpdated);
    return () => window.removeEventListener('templates-updated', handleUpdated);
  }, []);

  // Handle template selection
  const handleTemplateSelection = useCallback((templateId: string, templateName: string) => {
    setManual({meeting,id:templateId});
    toast.success(templateId === 'auto' ? '已切换为自动摘要' : '已选择模板', {
      description: templateId === 'auto' ? '模型将根据原文内容自行组织摘要。' : `使用“${templateName}”模板生成纪要`,
    });
    
  }, [meeting]);

  return {
    reference:chosen?.reference?chosen:undefined,
    ready: library.ready && loaded,
    availableTemplates,
    selectedTemplate,
    handleTemplateSelection,
  };
}
