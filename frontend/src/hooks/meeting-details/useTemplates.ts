import { useState, useEffect, useCallback } from 'react';
import { invoke as invokeTauri } from '@tauri-apps/api/core';
import { toast } from 'sonner';

export function useTemplates() {
  const [availableTemplates, setAvailableTemplates] = useState<Array<{
    id: string;
    name: string;
    description: string;
  }>>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('auto');

  // Fetch available templates on mount and whenever user edits/imports templates
  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        const templates = await invokeTauri('api_list_templates') as Array<{
          id: string;
          name: string;
          description: string;
        }>;
        console.log('Available templates:', templates);
        setAvailableTemplates(templates);
      } catch (error) {
        console.error('Failed to fetch templates:', error);
      }
    };
    void fetchTemplates();
    const handleUpdated = () => void fetchTemplates();
    window.addEventListener('templates-updated', handleUpdated);
    return () => window.removeEventListener('templates-updated', handleUpdated);
  }, []);

  // Handle template selection
  const handleTemplateSelection = useCallback((templateId: string, templateName: string) => {
    setSelectedTemplate(templateId);
    toast.success(templateId === 'auto' ? '已切换为自动摘要' : '已选择模板', {
      description: templateId === 'auto' ? '模型将根据原文内容自行组织摘要。' : `使用“${templateName}”模板生成纪要`,
    });
    
  }, []);

  return {
    availableTemplates,
    selectedTemplate,
    handleTemplateSelection,
  };
}
