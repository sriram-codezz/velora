declare module '@live-codes/clang-wasm/toolchain' {
  export const CLANG_DRIVER_DEFAULT_ARGS: readonly string[];

  export function compilerDiagnostics(raw: string): string[];

  export interface ClangArtifact {
    bytes: Uint8Array;
    target: string;
    format: string;
    fileName: string;
  }

  export interface ClangToolchain {
    runtime: {
      compileArtifact: (
        code: string,
        options: {
          language: string;
          fileName: string;
          compileArgs?: string[];
        }
      ) => Promise<ClangArtifact>;
    };
    assetSource: string;
    addFile: (path: string, contents: string | Uint8Array) => void;
    lock: <T>(work: () => Promise<T>) => Promise<T>;
    captureCompilerOutput: <T>(
      work: () => Promise<T>
    ) => Promise<{ result: T; raw: string; error: unknown }>;
    execute: (
      artifact: ClangArtifact,
      options?: Record<string, unknown>
    ) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
    dispose: () => void;
  }

  export function createToolchain(options?: {
    baseUrl?: string;
    maxAssetBytes?: number;
    onProgress?: (value: number) => void;
  }): Promise<ClangToolchain>;
}
