import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import type { WorkflowGraph } from "../shared/workflow-graph";
import "./graph-preview.css";

export type GraphPreviewContent =
  | { graph: WorkflowGraph }
  | { diagnostics: string[] };

type PreviewNode = Node<{ item: WorkflowGraph["nodes"][number] }>;

function GraphNodeCard({ data: { item } }: NodeProps<PreviewNode>) {
  return (
    <article className="graph-node">
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <strong>{item.label}</strong>
      <span>{item.type === "agent" ? item.role : "Навык"}</span>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </article>
  );
}

const nodeTypes = { graphPreview: GraphNodeCard };

function getCanvasNodes(graph: WorkflowGraph): PreviewNode[] {
  const useStoredPositions = graph.nodes.every((node) => node.position);
  return graph.nodes.map((node, index) => ({
    id: node.id,
    type: "graphPreview",
    position: useStoredPositions
      ? node.position!
      : { x: (index % 3) * 260, y: Math.floor(index / 3) * 125 },
    data: { item: node },
    ariaLabel: `${node.label}, ${node.type === "agent" ? node.role : "навык"}`,
  }));
}

function GraphCanvas({ graph }: { graph: WorkflowGraph }) {
  const nodes = useMemo(() => getCanvasNodes(graph), [graph]);
  const edges = useMemo<Edge[]>(() => {
    const names = new Map(graph.nodes.map((node) => [node.id, node.label]));
    return graph.edges.map(({ id, source, target, type }) => {
      const dependency = type === "depends-on";
      const color = dependency ? "#89dfc6" : "#b9a9dc";
      return {
        id,
        source,
        target,
        markerEnd: { type: MarkerType.ArrowClosed, color },
        style: {
          stroke: color,
          strokeWidth: 2,
          strokeDasharray: dependency ? undefined : "5 4",
        },
        ariaLabel: `${names.get(source)} → ${names.get(target)}${dependency ? "" : " (навык)"}`,
      };
    });
  }, [graph]);

  if (!nodes.length)
    return <p className="graph-preview-empty">В схеме нет узлов.</p>;

  return (
    <div
      className="graph-preview-canvas"
      aria-label="Холст пользовательского графа"
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        deleteKeyCode={null}
        fitView
        fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
        minZoom={0.12}
        proOptions={{ hideAttribution: true }}
      >
        <Background color="#33413e" gap={24} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

export function GraphPreview({
  content,
  onClose,
}: {
  content: GraphPreviewContent;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [shown, setShown] = useState(false);
  const graph = "graph" in content ? content.graph : undefined;
  useEffect(() => {
    const previousFocus = document.activeElement;
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    // The canvas must measure its viewport after the dialog becomes visible.
    setShown(true);
    return () => {
      element.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
    };
  }, []);

  return (
    <dialog
      className={`graph-preview${graph ? " graph-preview-open" : ""}`}
      aria-labelledby="graph-preview-title"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="graph-preview-content">
        <header className="graph-preview-heading">
          <div>
            <h2 id="graph-preview-title">{graph?.name ?? "Ошибка схемы v2"}</h2>
            {graph && <p>Граф v2 · Только просмотр</p>}
          </div>
          <button aria-label="Закрыть просмотр графа" onClick={onClose}>
            Закрыть
          </button>
        </header>
        {"diagnostics" in content ? (
          <ul className="graph-preview-diagnostics">
            {content.diagnostics.map((diagnostic, index) => (
              <li key={index}>{diagnostic}</li>
            ))}
          </ul>
        ) : shown ? (
          <GraphCanvas key={content.graph.id} graph={content.graph} />
        ) : null}
      </div>
    </dialog>
  );
}
