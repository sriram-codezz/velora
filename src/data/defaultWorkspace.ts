import type { WorkspaceFile } from '../types';
import { getLanguageById } from './languages';

export const DEFAULT_FILES: WorkspaceFile[] = [
  {
    id: 'file-c',
    name: 'main.c',
    languageId: 'c',
    content: getLanguageById('c').starterCode,
    updatedAt: Date.now(),
  },
];
