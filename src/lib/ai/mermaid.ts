import type { FlowchartGraph, FlowchartNodeKind } from "./schemas";

function sanitizeMermaidId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_]/g, "_");
  return /^[a-zA-Z]/.test(cleaned) ? cleaned : `n_${cleaned}`;
}

function escapeMermaidLabel(label: string): string {
  return label
    .replace(/"/g, "'")
    .replace(/\r?\n/g, " ")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

function formatNodeShape(id: string, kind: FlowchartNodeKind, label: string): string {
  const text = `"${escapeMermaidLabel(label)}"`;
  switch (kind) {
    case "start":
    case "end":
      return `  ${id}([${text}])`;
    case "decision":
      return `  ${id}{${text}}`;
    case "loop":
      return `  ${id}{{${text}}}`;
    case "io":
      return `  ${id}[/${text}/]`;
    case "call":
      return `  ${id}[[${text}]]`;
    case "process":
    default:
      return `  ${id}[${text}]`;
  }
}

/**
 * Deterministically converts a Zod-validated FlowchartGraph JSON object into
 * valid Mermaid flowchart syntax for copying/exporting.
 */
export function flowchartToMermaid(graph: FlowchartGraph): string {
  const lines: string[] = ["flowchart TD"];
  const idMap = new Map<string, string>();

  for (const node of graph.nodes) {
    const safeId = sanitizeMermaidId(node.id);
    idMap.set(node.id, safeId);
    lines.push(formatNodeShape(safeId, node.kind, node.label));
  }

  for (const edge of graph.edges) {
    const src = idMap.get(edge.source) ?? sanitizeMermaidId(edge.source);
    const dst = idMap.get(edge.target) ?? sanitizeMermaidId(edge.target);
    if (edge.label && edge.label.trim()) {
      const safeEdgeLabel = escapeMermaidLabel(edge.label);
      lines.push(`  ${src} -->|${safeEdgeLabel}| ${dst}`);
    } else {
      lines.push(`  ${src} --> ${dst}`);
    }
  }

  return lines.join("\n");
}
