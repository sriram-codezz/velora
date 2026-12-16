import type { ExecutionResult } from '../../types';
import type { ReplayCheckpoint, SabBuffers } from '../stdinBridge';

export type WorkerStdinMode = 'sab' | 'replay' | 'batch';

export interface WorkerRunRequest {
  type: 'run';
  runId: string;
  languageId: string;
  filename: string;
  code: string;
  interactive: boolean;
  stdinMode: WorkerStdinMode;
  sabBuffers?: SabBuffers;
  replayCheckpoint?: ReplayCheckpoint;
  batchStdin?: string;
}

export type WorkerResponseMessage =
  | { type: 'status'; runId: string; text: string }
  | { type: 'stdout'; runId: string; text: string }
  | { type: 'stderr'; runId: string; text: string }
  | {
      type: 'waiting-stdin';
      runId: string;
      promptIndex: number;
      emittedLineCount: number;
      emittedBytes: number;
      promptHint?: string;
    }
  | { type: 'exit'; runId: string; result: ExecutionResult };
