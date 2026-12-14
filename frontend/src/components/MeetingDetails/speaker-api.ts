import { invoke } from '@tauri-apps/api/core';
export const invokeSpeakerCommand = <T,>(command: string, args: Record<string, unknown>) => invoke<T>(command, args);
