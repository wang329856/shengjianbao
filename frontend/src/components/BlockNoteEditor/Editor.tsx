"use client";
import { zh } from '@blocknote/core/locales';

import { useEffect } from "react";
import {invoke} from '@tauri-apps/api/core';
import type {NoteImage} from '@/lib/word-note';
import type { PartialBlock, Block } from "@blocknote/core";
import { useCreateBlockNote } from "@blocknote/react";
import { BlockNoteView } from "@blocknote/shadcn";
import "@blocknote/shadcn/style.css";
import "@blocknote/core/fonts/inter.css";
import { useTheme } from "@/contexts/ThemeContext";

interface EditorProps {
  initialContent?: PartialBlock[];
  meetingId?: string;
  images?: NoteImage[];
  onChange?: (blocks: Block[]) => void;
  editable?: boolean;
}

export default function Editor({ initialContent, onChange, editable = true, meetingId, images }: EditorProps) {
  const { isDark } = useTheme();
  console.log('📝 EDITOR: Initializing BlockNote editor with blocks:', {
    hasContent: !!initialContent,
    blocksCount: initialContent?.length || 0,
    editable
  });

  const editor = useCreateBlockNote({
    dictionary: zh,
    initialContent,
    resolveFileUrl:async url=>{
      const name=url.match(/^attachments\/(image-\d+\.(?:png|jpeg|gif|webp))$/)?.[1];
      if(!name)return url;
      const preview=images?.find(image=>image.name===name);
      if(preview)return 'data:image/'+name.split('.').pop()+';base64,'+preview.data;
      if(!meetingId)throw Error('缺少图片来源');
      return invoke<string>('read_note_image',{meetingId,name});
    },
  });

  console.log('📝 EDITOR: BlockNote editor created successfully');

  // Handle content changes
  useEffect(() => {
    if (!onChange) return;

    const handleChange = () => {
      console.log('📝 EDITOR: Content changed, notifying parent...', {
        blocksCount: editor.document.length
      });
      onChange(editor.document);
    };

    const unsubscribe = editor.onChange(handleChange);

    return () => {
      if (typeof unsubscribe === 'function') {
        console.log('📝 EDITOR: Cleaning up onChange listener');
        unsubscribe();
      }
    };
  }, [editor, onChange]);

  return <BlockNoteView editor={editor} editable={editable} theme={isDark ? "dark" : "light"} />;
}
