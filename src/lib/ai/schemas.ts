import { z } from "zod";

export const MAX_AI_CODE_CHARS = 20_000;

export const AiExplainRequestSchema = z.object({
  language: z.string().trim().min(1).max(32),
  code: z
    .string()
    .min(1, "Please enter some code to analyze.")
    .max(MAX_AI_CODE_CHARS, `Code exceeds ${MAX_AI_CODE_CHARS} character AI limit.`),
  stdin: z.string().max(4_000).optional().default(""),
  stderr: z.string().max(8_000).optional().default(""),
  compileOutput: z.string().max(8_000).optional().default(""),
  mode: z.enum(["explain", "find-bugs", "line-by-line"]).optional().default("explain"),
});

export const AiIssueFixSchema = z.object({
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  replacement: z.string(),
});

export const AiIssueSchema = z.object({
  line: z.number().int().min(1),
  severity: z.enum(["error", "warning", "info"]),
  type: z.enum(["compile", "runtime", "logic", "style"]),
  title: z.string().min(1).max(160),
  explanation: z.string().min(1).max(1200),
  fix: AiIssueFixSchema.optional(),
});

export const AiExplainResponseSchema = z.object({
  summary: z.string().min(1).max(1200),
  issues: z.array(AiIssueSchema).max(20),
});

export const AiLineAnnotationSchema = z.object({
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  explanation: z.string().min(1).max(600),
});

export const AiLineByLineResponseSchema = z.object({
  summary: z.string().min(1).max(1000),
  steps: z.array(AiLineAnnotationSchema).max(40),
});

export const AiVisualizeRequestSchema = z.object({
  language: z.string().trim().min(1).max(32),
  code: z
    .string()
    .min(1, "Please enter some code to visualize.")
    .max(MAX_AI_CODE_CHARS, `Code exceeds ${MAX_AI_CODE_CHARS} character AI limit.`),
});

export const FlowchartNodeKindSchema = z.enum([
  "start",
  "process",
  "decision",
  "loop",
  "io",
  "call",
  "end",
]);

export const FlowchartNodeSchema = z.object({
  id: z.string().min(1).max(40),
  kind: FlowchartNodeKindSchema,
  label: z.string().min(1).max(160),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
});

export const FlowchartEdgeSchema = z.object({
  id: z.string().min(1).max(40),
  source: z.string().min(1).max(40),
  target: z.string().min(1).max(40),
  label: z.string().max(60).optional(),
});

export const FlowchartGraphSchema = z.object({
  title: z.string().min(1).max(140),
  summary: z.string().min(1).max(800),
  detectedConcepts: z.array(z.string().min(1).max(60)).max(12),
  complexity: z.object({
    time: z.string().min(1).max(80),
    space: z.string().min(1).max(80),
  }),
  nodes: z.array(FlowchartNodeSchema).min(1).max(30),
  edges: z.array(FlowchartEdgeSchema).max(60),
});

export type AiExplainRequest = z.infer<typeof AiExplainRequestSchema>;
export type AiExplainResponse = z.infer<typeof AiExplainResponseSchema>;
export type AiIssue = z.infer<typeof AiIssueSchema>;
export type AiLineByLineResponse = z.infer<typeof AiLineByLineResponseSchema>;
export type AiVisualizeRequest = z.infer<typeof AiVisualizeRequestSchema>;
export type FlowchartGraph = z.infer<typeof FlowchartGraphSchema>;
export type FlowchartNode = z.infer<typeof FlowchartNodeSchema>;
export type FlowchartNodeKind = z.infer<typeof FlowchartNodeKindSchema>;
export type FlowchartEdge = z.infer<typeof FlowchartEdgeSchema>;
