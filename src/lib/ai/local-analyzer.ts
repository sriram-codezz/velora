import { parseCompilerDiagnostics } from "@/lib/execution/error-parser";
import type {
  AiExplainResponse,
  AiIssue,
  AiLineByLineResponse,
  FlowchartEdge,
  FlowchartGraph,
  FlowchartNode,
} from "./schemas";

function checkUnbalancedDelimiters(code: string): AiIssue | null {
  const stack: Array<{ ch: string; line: number }> = [];
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const closing: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i];
    let inSingle = false;
    let inDouble = false;
    for (let j = 0; j < row.length; j++) {
      const c = row[j];
      const prev = j > 0 ? row[j - 1] : "";
      if (c === "'" && !inDouble && prev !== "\\") inSingle = !inSingle;
      else if (c === '"' && !inSingle && prev !== "\\") inDouble = !inDouble;
      if (inSingle || inDouble) continue;

      if (pairs[c]) {
        stack.push({ ch: c, line: i + 1 });
      } else if (closing[c]) {
        const top = stack[stack.length - 1];
        if (!top || top.ch !== closing[c]) {
          return {
            line: i + 1,
            severity: "error",
            type: "compile",
            title: `Unmatched '${c}'`,
            explanation: `Found closing '${c}' on line ${i + 1} without a matching '${closing[c]}'.`,
          };
        }
        stack.pop();
      }
    }
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return {
      line: unclosed.line,
      severity: "error",
      type: "compile",
      title: `Unclosed '${unclosed.ch}'`,
      explanation: `Opening '${unclosed.ch}' on line ${unclosed.line} is missing a closing '${pairs[unclosed.ch]}'.`,
    };
  }
  return null;
}

export function analyzeCodeLocally(params: {
  language: string;
  code: string;
  stderr?: string;
  compileOutput?: string;
  mode: "explain" | "find-bugs";
}): AiExplainResponse {
  const issues: AiIssue[] = [];
  const combinedOutput = [params.compileOutput, params.stderr]
    .filter(Boolean)
    .join("\n");

  if (combinedOutput.trim()) {
    const parsed = parseCompilerDiagnostics(
      params.language,
      combinedOutput,
      params.code,
    );
    for (const diag of parsed) {
      issues.push({
        line: diag.line,
        severity: diag.severity,
        type: params.compileOutput ? "compile" : "runtime",
        title:
          diag.message.length > 72
            ? `${diag.message.slice(0, 69)}...`
            : diag.message,
        explanation: diag.message,
      });
    }
  }

  const delimiterIssue = checkUnbalancedDelimiters(params.code);
  if (
    delimiterIssue &&
    !issues.some((i) => i.line === delimiterIssue.line)
  ) {
    issues.push(delimiterIssue);
  }

  const lines = params.code.split("\n");
  const lang = params.language.toLowerCase();

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("#")) {
      continue;
    }

    // Assignment inside if condition in C-like languages
    if (
      ["c", "cpp", "java", "javascript", "typescript", "php"].includes(lang) &&
      /^if\s*\(\s*[A-Za-z_]\w*\s*=\s*[^=]/.test(trimmed)
    ) {
      issues.push({
        line: lineNum,
        severity: "warning",
        type: "logic",
        title: "Assignment inside if() condition",
        explanation:
          "Single '=' assigns a value instead of comparing. Did you mean '==' (or '===')?",
        fix: {
          startLine: lineNum,
          endLine: lineNum,
          replacement: raw.replace(/(\bif\s*\([^=]*?)=([^=])/, "$1==$2"),
        },
      });
    }

    // Division by literal 0
    if (/\/\s*0(?:\b|\s*;|\s*\))/.test(trimmed) && !/\/\//.test(trimmed)) {
      issues.push({
        line: lineNum,
        severity: "error",
        type: "runtime",
        title: "Potential division by zero",
        explanation: `Line ${lineNum} divides by literal 0, which causes a runtime crash or Infinity.`,
      });
    }

    // Python missing colon on def/if/for/while/class
    if (
      lang === "python" &&
      /^(def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(
        trimmed,
      ) &&
      !trimmed.endsWith(":") &&
      !trimmed.endsWith("\\") &&
      !trimmed.includes("#")
    ) {
      issues.push({
        line: lineNum,
        severity: "error",
        type: "compile",
        title: "Missing ':' at end of Python block header",
        explanation: `Compound statement on line ${lineNum} must end with ':'.`,
        fix: {
          startLine: lineNum,
          endLine: lineNum,
          replacement: `${raw.replace(/\s+$/, "")}:`,
        },
      });
    }
  }

  const summary =
    issues.length > 0
      ? `Found ${issues.length} ${issues.length === 1 ? "issue" : "issues"} in your ${params.language} snippet.`
      : params.mode === "explain" && combinedOutput.trim()
        ? `Execution reported an issue: ${combinedOutput.split("\n")[0]?.slice(0, 180) ?? "check stderr output"}`
        : `No obvious syntax or static issues detected across ${lines.length} lines of ${params.language} code.`;

  return { summary, issues: issues.slice(0, 20) };
}

export function explainLinesLocally(
  language: string,
  code: string,
): AiLineByLineResponse {
  const lines = code.split("\n");
  const steps: AiLineByLineResponse["steps"] = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    const lineNum = i + 1;
    let explanation = `Executes statement: \`${trimmed.slice(0, 72)}\``;

    if (/^(import|from|#include|using|package)\b/.test(trimmed)) {
      explanation = `Imports or includes module/header dependencies (${trimmed.slice(0, 60)}).`;
    } else if (/^(def|function|fn|func|public\s+static|int\s+main|void\s+main)\b/.test(trimmed)) {
      explanation = `Declares function or program entry point (${trimmed.slice(0, 60)}).`;
    } else if (/^(class|struct|interface|enum|type)\b/.test(trimmed)) {
      explanation = `Defines data structure or type (${trimmed.slice(0, 60)}).`;
    } else if (/^(for|while|loop|foreach)\b/.test(trimmed)) {
      explanation = `Starts a loop iteration (${trimmed.slice(0, 60)}).`;
    } else if (/^(if|elif|else|switch|match|when)\b/.test(trimmed)) {
      explanation = `Evaluates conditional branch (${trimmed.slice(0, 60)}).`;
    } else if (/(print|println|printf|console\.log|cout|echo|puts|cat)\b/.test(trimmed)) {
      explanation = `Writes formatted output to stdout.`;
    } else if (/(input|scanf|cin|readline|Scanner|fgets)\b/.test(trimmed)) {
      explanation = `Reads input from standard input (stdin).`;
    } else if (/^return\b/.test(trimmed)) {
      explanation = `Returns result or exit status from the current function.`;
    }

    steps.push({ startLine: lineNum, endLine: lineNum, explanation });
    if (steps.length >= 30) break;
  }

  return {
    summary: `Step-by-step breakdown of ${steps.length} active lines of ${language} code.`,
    steps,
  };
}

export function buildFlowchartLocally(
  language: string,
  code: string,
): FlowchartGraph {
  const lines = code.split("\n");
  const nodes: FlowchartNode[] = [
    {
      id: "start",
      kind: "start",
      label: `Start (${language})`,
      startLine: 1,
      endLine: 1,
    },
  ];
  const edges: FlowchartEdge[] = [];
  const concepts = new Set<string>();
  let loopDepth = 0;
  let maxLoopDepth = 0;
  const functionNames = new Set<string>();

  let prevId = "start";
  let stepCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (
      !trimmed ||
      trimmed === "{" ||
      trimmed === "}" ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("#") ||
      trimmed.startsWith("/*")
    ) {
      if (trimmed === "}" && loopDepth > 0) loopDepth--;
      continue;
    }

    const lineNum = i + 1;

    if (/^(import|from|#include|using|package)\b/.test(trimmed)) {
      concepts.add("modules");
      continue;
    }

    const fnMatch = trimmed.match(
      /^(?:def|function|fn|func)\s+([A-Za-z_]\w*)/,
    );
    if (fnMatch) {
      functionNames.add(fnMatch[1]);
      concepts.add("functions");
    }

    let kind: FlowchartNode["kind"] = "process";
    let label = trimmed.slice(0, 52);

    if (/^(for|while|loop|foreach)\b/.test(trimmed)) {
      kind = "loop";
      concepts.add("loops");
      loopDepth++;
      maxLoopDepth = Math.max(maxLoopDepth, loopDepth);
      label = `Loop: ${trimmed.replace(/[{:]\s*$/, "").slice(0, 44)}`;
    } else if (/^(if|elif|else if|switch|match|when)\b/.test(trimmed)) {
      kind = "decision";
      concepts.add("conditionals");
      label = `Check: ${trimmed.replace(/[{:]\s*$/, "").slice(0, 44)}`;
    } else if (
      /(print|println|printf|console\.log|cout|echo|puts|input|scanf|cin|readline)\b/.test(
        trimmed,
      )
    ) {
      kind = "io";
      concepts.add("I/O");
      label = `I/O: ${trimmed.slice(0, 46)}`;
    } else if (fnMatch) {
      kind = "call";
      label = `Define ${fnMatch[1]}()`;
    } else if (/^return\b/.test(trimmed)) {
      kind = "process";
      label = trimmed.slice(0, 50);
    } else {
      for (const fnName of functionNames) {
        if (new RegExp(`\\b${fnName}\\s*\\(`).test(trimmed)) {
          kind = "call";
          concepts.add("recursion / calls");
          break;
        }
      }
    }

    stepCount++;
    const nodeId = `n${stepCount}`;
    nodes.push({
      id: nodeId,
      kind,
      label,
      startLine: lineNum,
      endLine: lineNum,
    });

    edges.push({
      id: `e${edges.length + 1}`,
      source: prevId,
      target: nodeId,
      label:
        nodes[nodes.length - 2]?.kind === "decision"
          ? "true"
          : nodes[nodes.length - 2]?.kind === "loop"
            ? "iterate"
            : undefined,
    });
    prevId = nodeId;

    if (nodes.length >= 18) break;
  }

  const endLine = Math.max(1, lines.length);
  nodes.push({
    id: "end",
    kind: "end",
    label: "End",
    startLine: endLine,
    endLine,
  });
  edges.push({
    id: `e${edges.length + 1}`,
    source: prevId,
    target: "end",
  });

  if (concepts.size === 0) concepts.add("sequential execution");

  const timeComplexity =
    maxLoopDepth >= 2
      ? `O(n^${maxLoopDepth})`
      : maxLoopDepth === 1
        ? "O(n)"
        : "O(1)";

  return {
    title: `${language.toUpperCase()} Control Flow`,
    summary: `Control-flow graph with ${nodes.length} steps extracted from ${lines.length} lines.`,
    detectedConcepts: Array.from(concepts).slice(0, 6),
    complexity: {
      time: timeComplexity,
      space: "O(1) – O(n)",
    },
    nodes,
    edges,
  };
}
