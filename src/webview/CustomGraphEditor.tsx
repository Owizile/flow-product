import React, { useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import {
  validateWorkflowGraph,
  type GraphNode,
  type WorkflowGraph,
} from "../shared/workflow-graph";
import "./custom-graph.css";

type EditorNode = Node<{ item: GraphNode }>;

function GraphNodeCard({ data: { item } }: NodeProps<EditorNode>) {
  return (
    <article className="graph-node">
      {item.type === "agent" && (
        <Handle type="target" position={Position.Left} />
      )}
      <strong>{item.label}</strong>
      <span>{item.type === "agent" ? item.role : "Навык"}</span>
      <Handle type="source" position={Position.Right} />
    </article>
  );
}

const nodeTypes = { graphEditor: GraphNodeCard };
const gridPosition = (index: number) => ({
  x: (index % 3) * 260,
  y: Math.floor(index / 3) * 125,
});

export function CustomGraphEditor({
  graph,
  onChange,
}: {
  graph: WorkflowGraph;
  onChange: (next: WorkflowGraph) => void;
}) {
  const [selectedId, setSelectedId] = useState(graph.nodes[0]?.id ?? "");
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [edgeId, setEdgeId] = useState("");
  const [error, setError] = useState("");
  const selected = graph.nodes.find(({ id }) => id === selectedId);
  const validSource = graph.nodes.some(({ id }) => id === sourceId);
  const validTarget = graph.nodes.some(({ id }) => id === targetId);
  const validEdge = graph.edges.some(({ id }) => id === edgeId);
  const nodes = useMemo<EditorNode[]>(
    () =>
      graph.nodes.map((item, index) => ({
        id: item.id,
        type: "graphEditor",
        position: item.position ?? gridPosition(index),
        data: { item },
        selected: item.id === selectedId,
        ariaLabel: item.label,
      })),
    [graph.nodes, selectedId],
  );
  const names = useMemo(
    () => new Map(graph.nodes.map(({ id, label }) => [id, label])),
    [graph.nodes],
  );
  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map(({ id, source, target, type }) => {
        const color = type === "depends-on" ? "#89dfc6" : "#b9a9dc";
        return {
          id,
          source,
          target,
          selected: id === edgeId,
          markerEnd: { type: MarkerType.ArrowClosed, color },
          style: {
            stroke: color,
            strokeWidth: id === edgeId ? 3 : 2,
            strokeDasharray: type === "uses-skill" ? "5 4" : undefined,
          },
          ariaLabel: `${names.get(source)} → ${names.get(target)}`,
        };
      }),
    [graph.edges, names, edgeId],
  );

  function addNode(type: GraphNode["type"]) {
    const index = graph.nodes.length;
    if (index >= 200) return;
    const id = crypto.randomUUID();
    const position = gridPosition(index);
    const node: GraphNode =
      type === "agent"
        ? {
            id,
            type,
            label: `Агент ${index + 1}`,
            role: "Пользовательская роль",
            task: "",
            sprite: "bot",
            position,
          }
        : {
            id,
            type,
            label: `Навык ${index + 1}`,
            skillPath: "SKILL.md",
            position,
          };
    onChange({ ...graph, nodes: [...graph.nodes, node] });
    setSelectedId(id);
    setError("");
  }

  function changeNode(node: GraphNode) {
    onChange({
      ...graph,
      nodes: graph.nodes.map((item) => (item.id === node.id ? node : item)),
    });
  }

  function removeNode(id: string) {
    const remaining = graph.nodes.filter((item) => item.id !== id);
    onChange({
      ...graph,
      nodes: remaining,
      edges: graph.edges.filter(
        ({ source, target }) => source !== id && target !== id,
      ),
    });
    setSelectedId(remaining[0]?.id ?? "");
    setError("");
  }

  function connect(source: string, target: string) {
    const sourceNode = graph.nodes.find(({ id }) => id === source);
    if (!sourceNode) return;
    const id = crypto.randomUUID();
    const candidate: WorkflowGraph = {
      ...graph,
      edges: [
        ...graph.edges,
        {
          id,
          source,
          target,
          type: sourceNode.type === "skill" ? "uses-skill" : "depends-on",
        },
      ],
    };
    const result = validateWorkflowGraph(candidate);
    if (!result.valid) {
      setError(result.diagnostics.map(({ message }) => message).join(" "));
      return;
    }
    onChange(result.graph);
    setEdgeId(id);
    setError("");
  }

  return (
    <>
      <div
        className="canvas-shell custom-canvas"
        aria-label="Холст пользовательского графа"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodeClick={(_, node) => setSelectedId(node.id)}
          onEdgeClick={(_, edge) => setEdgeId(edge.id)}
          onConnect={({ source, target }: Connection) =>
            connect(source, target)
          }
          onNodesChange={(changes) => {
            const positions = new Map(
              changes.flatMap((change) =>
                change.type === "position" && change.position
                  ? [[change.id, change.position] as const]
                  : [],
              ),
            );
            if (positions.size)
              onChange({
                ...graph,
                nodes: graph.nodes.map((node) => {
                  const position = positions.get(node.id);
                  return position ? { ...node, position } : node;
                }),
              });
          }}
          deleteKeyCode={null}
          fitView
          fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
          minZoom={0.12}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#33413e" gap={24} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
        {!nodes.length && (
          <p className="graph-editor-hint">
            Добавьте агента, чтобы начать схему.
          </p>
        )}
      </div>
      <aside
        className="inspector graph-editor-panel"
        aria-label="Редактирование графа"
      >
        <div className="graph-editor-buttons">
          <button
            onClick={() => addNode("agent")}
            disabled={graph.nodes.length >= 200}
          >
            Добавить агента
          </button>
          <button
            onClick={() => addNode("skill")}
            disabled={graph.nodes.length >= 200}
          >
            Добавить навык
          </button>
        </div>
        {selected && (
          <>
            <label>
              Узел
              <select
                value={selected.id}
                onChange={(event) => setSelectedId(event.target.value)}
              >
                {graph.nodes.map(({ id, label }) => (
                  <option value={id} key={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Название узла
              <input
                value={selected.label}
                maxLength={200}
                onChange={(event) =>
                  changeNode({ ...selected, label: event.target.value })
                }
              />
            </label>
            {selected.type === "agent" ? (
              <>
                <label>
                  Роль
                  <input
                    value={selected.role}
                    maxLength={200}
                    onChange={(event) =>
                      changeNode({ ...selected, role: event.target.value })
                    }
                  />
                </label>
                <label>
                  Задача агента
                  <textarea
                    value={selected.task}
                    maxLength={100000}
                    onChange={(event) =>
                      changeNode({ ...selected, task: event.target.value })
                    }
                  />
                </label>
              </>
            ) : (
              <label>
                Путь к навыку
                <input
                  value={selected.skillPath}
                  onChange={(event) =>
                    changeNode({ ...selected, skillPath: event.target.value })
                  }
                />
              </label>
            )}
            <button onClick={() => removeNode(selected.id)}>
              Удалить узел
            </button>
          </>
        )}
        {graph.nodes.length >= 2 && (
          <fieldset>
            <legend>Связи</legend>
            <label>
              От узла
              <select
                value={validSource ? sourceId : ""}
                onChange={(event) => setSourceId(event.target.value)}
              >
                <option value="">Выберите узел</option>
                {graph.nodes.map(({ id, label }) => (
                  <option value={id} key={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              К агенту
              <select
                value={validTarget ? targetId : ""}
                onChange={(event) => setTargetId(event.target.value)}
              >
                <option value="">Выберите агента</option>
                {graph.nodes
                  .filter(({ type }) => type === "agent")
                  .map(({ id, label }) => (
                    <option value={id} key={id}>
                      {label}
                    </option>
                  ))}
              </select>
            </label>
            <button
              disabled={!validSource || !validTarget}
              onClick={() => connect(sourceId, targetId)}
            >
              Добавить связь
            </button>
            {graph.edges.length > 0 && (
              <>
                <label>
                  Связь
                  <select
                    value={validEdge ? edgeId : ""}
                    onChange={(event) => setEdgeId(event.target.value)}
                  >
                    <option value="">Выберите связь</option>
                    {graph.edges.map(({ id, source, target }) => (
                      <option value={id} key={id}>
                        {names.get(source)} → {names.get(target)}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={!validEdge}
                  onClick={() => {
                    onChange({
                      ...graph,
                      edges: graph.edges.filter(({ id }) => id !== edgeId),
                    });
                    setEdgeId("");
                    setError("");
                  }}
                >
                  Удалить связь
                </button>
              </>
            )}
          </fieldset>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
      </aside>
    </>
  );
}
