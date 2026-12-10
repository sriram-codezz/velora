"use client";

import "@xyflow/react/dist/style.css";

import { useCallback, useEffect, useMemo, useState } from "react";
import dagre from "@dagrejs/dagre";
import {
  Background,
  Controls,
  type Edge,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { Check, Copy, Download, Pause, Play } from "lucide-react";
import { flowchartToMermaid } from "@/lib/ai/mermaid";
import type { FlowchartGraph, FlowchartNodeKind } from "@/lib/ai/schemas";

interface FlowchartNodeData extends Record<string, unknown> {
  label: string;
  kind: FlowchartNodeKind;
  startLine: number;
  endLine: number;
  active: boolean;
}

const NODE_WIDTH = 210;
const NODE_HEIGHT = 64;

const KIND_BADGE: Record<FlowchartNodeKind, string> = {
  start: "START",
  end: "END",
  process: "STEP",
  decision: "IF",
  loop: "LOOP",
  io: "I/O",
  call: "CALL",
};

function VeloraFlowNode({ data }: NodeProps<Node<FlowchartNodeData>>) {
  const isTerminal = data.kind === "start" || data.kind === "end";
  const isDecision = data.kind === "decision" || data.kind === "loop";

  return (
    <div
      className={`group relative flex h-full w-full flex-col justify-center px-3 py-2 text-left transition ${
        isTerminal ? "rounded-full" : isDecision ? "rounded-2xl" : "rounded-lg"
      } ${
        data.active
          ? "border-2 border-accent bg-accent/20 shadow-lg"
          : "border border-border bg-surface-elevated hover:border-accent/70"
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!h-2 !w-2 !border-0 !bg-accent"
      />
      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
        <span className="text-accent">{KIND_BADGE[data.kind]}</span>
        <span>
          L{data.startLine}
          {data.endLine !== data.startLine ? `–${data.endLine}` : ""}
        </span>
      </div>
      <div className="mt-0.5 line-clamp-2 text-xs font-medium leading-snug text-text">
        {data.label}
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2 !w-2 !border-0 !bg-accent"
      />
    </div>
  );
}

const nodeTypes = {
  veloraNode: VeloraFlowNode,
};

function layoutFlowchart(
  graph: FlowchartGraph,
  activeNodeId: string | null,
): { nodes: Node<FlowchartNodeData>[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: "TB", nodesep: 38, ranksep: 54, marginx: 20, marginy: 20 });

  for (const node of graph.nodes) {
    g.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const edge of graph.edges) {
    if (g.hasNode(edge.source) && g.hasNode(edge.target)) {
      g.setEdge(edge.source, edge.target);
    }
  }

  dagre.layout(g);

  const nodes: Node<FlowchartNodeData>[] = graph.nodes.map((node) => {
    const pos = g.node(node.id);
    return {
      id: node.id,
      type: "veloraNode",
      position: {
        x: (pos?.x ?? 0) - NODE_WIDTH / 2,
        y: (pos?.y ?? 0) - NODE_HEIGHT / 2,
      },
      style: { width: NODE_WIDTH, height: NODE_HEIGHT },
      data: {
        label: node.label,
        kind: node.kind,
        startLine: node.startLine,
        endLine: node.endLine,
        active: node.id === activeNodeId,
      },
    };
  });

  const edges: Edge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label,
    animated: edge.source === activeNodeId,
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    style: { stroke: "var(--color-accent)", strokeWidth: 1.75 },
    labelStyle: { fill: "var(--color-text)", fontSize: 11, fontWeight: 600 },
    labelBgStyle: { fill: "var(--color-surface)", fillOpacity: 0.9 },
  }));

  return { nodes, edges };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildStandaloneSvg(
  nodes: Node<FlowchartNodeData>[],
  edges: Edge[],
): string {
  const styles = getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue("--color-bg").trim() || "#090d16";
  const surface =
    styles.getPropertyValue("--color-surface-elevated").trim() || "#162033";
  const border = styles.getPropertyValue("--color-border").trim() || "#22304a";
  const text = styles.getPropertyValue("--color-text").trim() || "#e6edf7";
  const accent = styles.getPropertyValue("--color-accent").trim() || "#38bdf8";

  const minX = Math.min(...nodes.map((n) => n.position.x)) - 30;
  const minY = Math.min(...nodes.map((n) => n.position.y)) - 30;
  const maxX = Math.max(...nodes.map((n) => n.position.x + NODE_WIDTH)) + 30;
  const maxY = Math.max(...nodes.map((n) => n.position.y + NODE_HEIGHT)) + 30;
  const width = Math.max(320, maxX - minX);
  const height = Math.max(240, maxY - minY);

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  const edgeSvg = edges
    .map((e) => {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (!s || !t) return "";
      const x1 = s.position.x + NODE_WIDTH / 2 - minX;
      const y1 = s.position.y + NODE_HEIGHT - minY;
      const x2 = t.position.x + NODE_WIDTH / 2 - minX;
      const y2 = t.position.y - minY;
      const midY = (y1 + y2) / 2;
      const labelEl = e.label
        ? `<text x="${(x1 + x2) / 2}" y="${midY - 4}" fill="${text}" font-size="11" font-family="sans-serif" text-anchor="middle">${escapeXml(String(e.label))}</text>`
        : "";
      return `<path d="M${x1},${y1} C${x1},${midY} ${x2},${midY} ${x2},${y2}" fill="none" stroke="${accent}" stroke-width="2" marker-end="url(#arrow)"/>${labelEl}`;
    })
    .join("");

  const nodeSvg = nodes
    .map((n) => {
      const x = n.position.x - minX;
      const y = n.position.y - minY;
      const rx = n.data.kind === "start" || n.data.kind === "end" ? 28 : 10;
      return `
        <g>
          <rect x="${x}" y="${y}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="${rx}" fill="${surface}" stroke="${border}" stroke-width="1.5"/>
          <text x="${x + 12}" y="${y + 20}" fill="${accent}" font-size="10" font-weight="700" font-family="sans-serif">${KIND_BADGE[n.data.kind]} · L${n.data.startLine}</text>
          <text x="${x + 12}" y="${y + 42}" fill="${text}" font-size="12" font-family="sans-serif">${escapeXml(n.data.label.slice(0, 28))}</text>
        </g>
      `;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="${accent}"/>
      </marker>
    </defs>
    <rect width="100%" height="100%" fill="${bg}"/>
    ${edgeSvg}
    ${nodeSvg}
  </svg>`;
}

interface FlowchartViewerProps {
  graph: FlowchartGraph;
  mermaid?: string;
  onSelectLines: (startLine: number, endLine: number) => void;
}

export function FlowchartViewer({
  graph,
  mermaid,
  onSelectLines,
}: FlowchartViewerProps) {
  const [playing, setPlaying] = useState(false);
  const [playIndex, setPlayIndex] = useState<number>(-1);
  const [copied, setCopied] = useState(false);

  const activeNodeId =
    playIndex >= 0 && playIndex < graph.nodes.length
      ? graph.nodes[playIndex].id
      : null;

  const { nodes, edges } = useMemo(
    () => layoutFlowchart(graph, activeNodeId),
    [graph, activeNodeId],
  );

  const mermaidCode = useMemo(
    () => mermaid || flowchartToMermaid(graph),
    [graph, mermaid],
  );

  useEffect(() => {
    setPlaying(false);
    setPlayIndex(-1);
  }, [graph]);

  useEffect(() => {
    if (!playing || graph.nodes.length === 0) return;

    const timer = window.setInterval(() => {
      setPlayIndex((prev) => {
        const next = prev + 1;
        if (next >= graph.nodes.length) {
          setPlaying(false);
          return -1;
        }
        const target = graph.nodes[next];
        onSelectLines(target.startLine, target.endLine);
        return next;
      });
    }, 950);

    return () => window.clearInterval(timer);
  }, [playing, graph.nodes, onSelectLines]);

  const handleTogglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (graph.nodes.length > 0) {
      setPlayIndex(0);
      onSelectLines(graph.nodes[0].startLine, graph.nodes[0].endLine);
      setPlaying(true);
    }
  };

  const handleCopyMermaid = async () => {
    try {
      await navigator.clipboard.writeText(mermaidCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDownloadSvg = useCallback(() => {
    const svg = buildStandaloneSvg(nodes, edges);
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "velora-flowchart.svg";
    a.click();
    URL.revokeObjectURL(url);
  }, [nodes, edges]);

  const handleDownloadPng = useCallback(() => {
    const svg = buildStandaloneSvg(nodes, edges);
    const img = new Image();
    const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.width * 2;
      canvas.height = img.height * 2;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(2, 2);
        ctx.drawImage(img, 0, 0);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = "velora-flowchart.png";
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }, [nodes, edges]);

  return (
    <div className="flex h-full flex-col gap-2">
      {/* Header metadata + actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-elevated/60 px-2.5 py-2">
        <div className="min-w-0">
          <div className="truncate text-xs font-semibold text-text">
            {graph.title}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
            <span className="rounded bg-accent/15 px-1.5 py-0.5 font-mono text-accent">
              Time: {graph.complexity.time}
            </span>
            <span className="rounded bg-accent/15 px-1.5 py-0.5 font-mono text-accent">
              Space: {graph.complexity.space}
            </span>
            {graph.detectedConcepts.slice(0, 3).map((concept) => (
              <span
                key={concept}
                className="rounded border border-border px-1.5 py-0.5 text-[10px]"
              >
                {concept}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleTogglePlay}
            className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-text transition hover:border-accent"
          >
            {playing ? (
              <Pause className="h-3 w-3 text-accent" aria-hidden="true" />
            ) : (
              <Play className="h-3 w-3 text-accent" aria-hidden="true" />
            )}
            {playing ? "Pause" : "Play"}
          </button>

          <button
            type="button"
            onClick={handleCopyMermaid}
            title="Copy Mermaid flowchart syntax"
            className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-text transition hover:border-accent"
          >
            {copied ? (
              <Check className="h-3 w-3 text-success" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3 text-text-muted" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Mermaid"}
          </button>

          <button
            type="button"
            onClick={handleDownloadSvg}
            title="Export SVG"
            className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-text transition hover:border-accent"
          >
            <Download className="h-3 w-3 text-text-muted" aria-hidden="true" />
            SVG
          </button>

          <button
            type="button"
            onClick={handleDownloadPng}
            title="Export PNG"
            className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-[11px] font-medium text-text transition hover:border-accent"
          >
            <Download className="h-3 w-3 text-text-muted" aria-hidden="true" />
            PNG
          </button>
        </div>
      </div>

      {/* React Flow Canvas */}
      <div className="min-h-[260px] flex-1 overflow-hidden rounded-lg border border-border bg-bg/70">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, node) => {
            onSelectLines(node.data.startLine, node.data.endLine);
          }}
        >
          <Background gap={18} size={1} color="var(--color-border)" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      <p className="text-[11px] text-text-muted">{graph.summary}</p>
    </div>
  );
}
