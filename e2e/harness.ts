import { runnerManager } from '../src/runners/RunnerManager';
import type { RunnerEvent, RunnerSession } from '../src/runners/RunnerInterface';
import type { ExecutionResult } from '../src/types';

export interface InteractiveOutcome {
  exit: ExecutionResult | null;
  /** Everything the user would see in the terminal, in order (stdout+stderr+status). */
  transcript: string;
  stdout: string;
  stderr: string;
  statuses: string[];
  waitingStdinEvents: number;
  timedOutHarness: boolean;
  wallMs: number;
}

let counter = 0;
const nextId = () => `e2e-${Date.now()}-${counter++}`;

async function runBatch(
  languageId: string,
  code: string,
  stdin: string,
  filename: string
): Promise<ExecutionResult & { wallMs: number }> {
  const t0 = performance.now();
  const res = await runnerManager.executeBatch({
    runId: nextId(),
    languageId,
    filename,
    code,
    stdin,
    interactive: false,
  });
  return { ...res, wallMs: Math.round(performance.now() - t0) };
}

async function runInteractive(
  languageId: string,
  code: string,
  filename: string,
  initialStdin: string,
  inputs: string[],
  harnessTimeoutMs: number
): Promise<InteractiveOutcome> {
  const t0 = performance.now();
  let transcript = '';
  let stdout = '';
  let stderr = '';
  const statuses: string[] = [];
  let waitingStdinEvents = 0;
  let exit: ExecutionResult | null = null;
  let lastActivity = performance.now();
  let session: RunnerSession | null = null;
  let inputIndex = 0;

  const onEvent = (ev: RunnerEvent) => {
    lastActivity = performance.now();
    if (ev.type === 'stdout') {
      stdout += ev.text;
      transcript += ev.text;
    } else if (ev.type === 'stderr') {
      stderr += ev.text;
      transcript += ev.text;
    } else if (ev.type === 'status') {
      statuses.push(ev.text);
    } else if (ev.type === 'waiting-stdin') {
      waitingStdinEvents++;
    } else if (ev.type === 'exit') {
      exit = ev.result;
    }
  };

  session = await runnerManager.startInteractive(
    {
      runId: nextId(),
      languageId,
      filename,
      code,
      stdin: initialStdin,
      interactive: true,
    },
    onEvent
  );

  let timedOutHarness = false;
  while (!exit) {
    await new Promise((r) => setTimeout(r, 60));
    const quietFor = performance.now() - lastActivity;
    // Only type once the program has printed something (or announced it waits for stdin),
    // exactly like a human would — never while the toolchain is still loading/compiling.
    const programStarted = transcript.length > 0 || waitingStdinEvents > 0;
    if (inputIndex < inputs.length && ((programStarted && quietFor > 500) || quietFor > 9000)) {
      const text = inputs[inputIndex++];
      lastActivity = performance.now();
      await session.writeStdin(text.endsWith('\n') ? text : `${text}\n`);
      transcript += `⟦in:${text}⟧`;
    }
    if (performance.now() - t0 > harnessTimeoutMs) {
      timedOutHarness = true;
      await session.stop().catch(() => {});
      await new Promise((r) => setTimeout(r, 300));
      break;
    }
  }

  return {
    exit,
    transcript,
    stdout,
    stderr,
    statuses,
    waitingStdinEvents,
    timedOutHarness,
    wallMs: Math.round(performance.now() - t0),
  };
}

const api = {
  crossOriginIsolated: (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true,
  sab: runnerManager.isSabSupported(),
  runBatch,
  runInteractive,
  async detect() {
    return runnerManager.detectAllRuntimes(true);
  },
};

(window as unknown as { __velora: typeof api }).__velora = api;
document.getElementById('status')!.textContent = `ready isolated=${api.crossOriginIsolated} sab=${api.sab}`;
document.title = 'ready';
