import { WorkspaceFile } from '../types';
import { getLanguageById } from './languages';

export const DEFAULT_FILES: WorkspaceFile[] = [
  {
    id: 'file-c',
    name: 'main.c',
    languageId: 'c',
    content: getLanguageById('c').starterCode,
    updatedAt: Date.now(),
  },
  {
    id: 'file-py',
    name: 'main.py',
    languageId: 'python',
    content: getLanguageById('python').starterCode,
    updatedAt: Date.now(),
  },
  {
    id: 'file-html',
    name: 'index.html',
    languageId: 'html',
    content: getLanguageById('html').starterCode,
    updatedAt: Date.now(),
  },
  {
    id: 'file-css',
    name: 'style.css',
    languageId: 'css',
    content: getLanguageById('css').starterCode,
    updatedAt: Date.now(),
  },
  {
    id: 'file-js',
    name: 'app.js',
    languageId: 'javascript',
    content: getLanguageById('javascript').starterCode,
    updatedAt: Date.now(),
  },
  {
    id: 'file-sql',
    name: 'query.sql',
    languageId: 'sql',
    content: getLanguageById('sql').starterCode,
    updatedAt: Date.now(),
  },
];
