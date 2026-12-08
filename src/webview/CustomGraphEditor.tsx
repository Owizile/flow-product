import React, { useMemo, useState } from "react";
import { Background, ReactFlow, type Edge } from "@xyflow/react";
import {
  validateWorkflowGraph,
  type GraphDiagnostic,
  type GraphNode,
  type WorkflowGraph,
} from "../shared/workflow-graph";
import "./custom-graph.css";
import { canvasEdge, nodeTypes, type CardNode } from "./CanvasCards";
import { CanvasControls, canvasFitViewOptions } from "./CanvasControls";
import type { Attempt } from "../shared/model";
import type { CodexModelCatalog } from "./CodexModelSettings";
import type {
  BmadLibraryAgent,
  BmadLibrarySkill,
} from "../shared/bmad-preview";
import { BmadSkillAssignment } from "./BmadSkillAssignment";
import type { EditorCharacter } from "../shared/messages";
import {
  AgentCharacterPicker,
  AgentTaskDialog,
  AgentTaskPanel,
} from "./AgentInspector";

export const gridPosition = (index: number) => ({
  x: (index % 3) * 350,
  y: Math.floor(index / 3) * 340,
});

export function upgradeGridPositions(graph: WorkflowGraph): WorkflowGraph {
  const onOldGrid = graph.nodes.map(
    ({ position }, index) =>
      position?.x === (index % 3) * 260 &&
      position.y === Math.floor(index / 3) * 125,
  );
  const occupied = graph.nodes.flatMap(({ position }, index) =>
    onOldGrid[index] ? [] : [position ?? gridPosition(index)],
  );
  return {
    ...graph,
    nodes: graph.nodes.map((node, index) => {
      if (!onOldGrid[index]) return node;
      let slot = index;
      let position = gridPosition(slot);
      while (
        occupied.some(
          ({ x, y }) =>
            Math.abs(x - position.x) < 290 && Math.abs(y - position.y) < 320,
        )
      )
        position = gridPosition(++slot);
      occupied.push(position);
      return { ...node, position };
    }),
  };
}

export function CustomGraphEditor({
  graph,
  characters,
  reduceMotion,
  bmadAgents,
  inspectorHidden,
  bmadSkills,
  bmadSkillLibraryIssue,
  attempts,
  locked,
  onChange,
  onPickSkill,
  codexModels,
  onImportBmadSkill,
  onImportCharacter,
}: {
  graph: WorkflowGraph;
  characters: readonly EditorCharacter[];
  reduceMotion: boolean;
  bmadAgents: BmadLibraryAgent[];
  inspectorHidden: boolean;
  bmadSkills: BmadLibrarySkill[];
  bmadSkillLibraryIssue?: string;
  attempts?: Attempt[];
  locked: boolean;
  onChange: (next: WorkflowGraph) => void;
  onPickSkill: (nodeId?: string) => void;
  codexModels?: CodexModelCatalog;
  onImportBmadSkill: () => void;
  onImportCharacter: (nodeId: string) => void;
}) {
  const [selectedId, setSelectedId] = useState(graph.nodes[0]?.id ?? "");
  const [sourceId, setSourceId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [edgeId, setEdgeId] = useState("");
  const [expandedAgentId, setExpandedAgentId] = useState<string>();
  const [rejectedConnection, setRejectedConnection] = useState<{
    graph: WorkflowGraph;
    diagnostics: GraphDiagnostic[];
  }>();
  const { diagnostics } = useMemo(() => validateWorkflowGraph(graph), [graph]);
  const visibleDiagnostics =
    rejectedConnection?.graph === graph
      ? rejectedConnection.diagnostics
      : diagnostics;
  const selected = graph.nodes.find(({ id }) => id === selectedId);
  const expandedAgent = graph.nodes.find(
    (node) => node.id === expandedAgentId && node.type === "agent",
  );
  const bmadAgentId =
    selected?.type === "agent" ? selected.bmadAgentId : undefined;
  const missingBmadAgent =
    bmadAgentId && !bmadAgents.some(({ id }) => id === bmadAgentId);
  const validSource = graph.nodes.some(({ id }) => id === sourceId);
  const validTarget = graph.nodes.some(({ id }) => id === targetId);
  const validEdge = graph.edges.some(({ id }) => id === edgeId);
  const nodes = useMemo<CardNode[]>(() => {
    let number = 0;
    const statuses = new Map(
      attempts?.map(({ nodeId, status }) => [nodeId, status]),
    );
    return graph.nodes.map((item, index) => ({
      id: item.id,
      type: item.type,
      position: item.position ?? gridPosition(index),
      data: {
        node: item,
        number: item.type === "agent" ? ++number : 0,
        selected: item.id === selectedId,
        locked,
        codexModels,
        icon:
          item.type === "agent"
            ? characters.find(({ path }) => path === item.iconPath)?.url
            : undefined,
        status: statuses.get(item.id),
        limits: { label: 200, task: 100000 },
        select: selectNode,
        update: (_, patch) => {
          if (!locked && item.type === "agent")
            changeNode({ ...item, ...patch });
        },
      },
      selected: !validEdge && item.id === selectedId,
      ariaLabel: item.label,
    }));
  }, [
    graph,
    onChange,
    selectedId,
    validEdge,
    attempts,
    locked,
    codexModels,
    characters,
  ]);
  const names = useMemo(
    () => new Map(graph.nodes.map(({ id, label }) => [id, label])),
    [graph.nodes],
  );
  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((item) => {
        const { id, source, target, type } = item;
        const edge = canvasEdge(item, type === "uses-skill");
        return {
          ...edge,
          selected: id === edgeId,
          style: {
            ...edge.style,
            strokeWidth: id === edgeId ? 3 : 2,
          },
          ariaLabel: `${names.get(source) ?? source} → ${names.get(target) ?? target}`,
        };
      }),
    [graph.edges, names, edgeId],
  );

  function addAgent() {
    const index = graph.nodes.length;
    if (index >= 200) return;
    const id = crypto.randomUUID();
    const position = gridPosition(index);
    const node: GraphNode = {
      id,
      type: "agent",
      label: `Агент ${index + 1}`,
      role: "Пользовательская роль",
      task: "",
      sprite: "bot",
      position,
    };
    onChange({ ...graph, nodes: [...graph.nodes, node] });
    selectNode(id);
  }

  function changeNode(node: GraphNode) {
    onChange({
      ...graph,
      nodes: graph.nodes.map((item) => (item.id === node.id ? node : item)),
    });
  }

  function selectNode(id: string) {
    setSelectedId(id);
    setEdgeId("");
  }

  function removeElements(nodeIds: string[], edgeIds: string[] = []) {
    if (locked || (!nodeIds.length && !edgeIds.length)) return;
    const removedNodes = new Set(nodeIds);
    const removedEdges = new Set(edgeIds);
    const remaining = graph.nodes.filter(({ id }) => !removedNodes.has(id));
    onChange({
      ...graph,
      nodes: remaining,
      edges: graph.edges.filter(
        ({ id, source, target }) =>
          !removedEdges.has(id) &&
          !removedNodes.has(source) &&
          !removedNodes.has(target),
      ),
    });
    if (removedNodes.has(selectedId)) selectNode(remaining[0]?.id ?? "");
    else if (removedEdges.has(edgeId)) setEdgeId("");
  }

  function connect(source: string, target: string) {
    if (locked) return;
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
      setRejectedConnection({ graph, diagnostics: result.diagnostics });
      return;
    }
    onChange(result.graph);
    setEdgeId(id);
  }

  function getDiagnosticAction(diagnostic: GraphDiagnostic) {
    const edge = diagnostic.edgeIds.find((id) =>
      graph.edges.some((item) => item.id === id),
    );
    if (edge) return () => setEdgeId(edge);
    const node = diagnostic.nodeIds.find((id) => names.has(id));
    if (node) return () => setSelectedId(node);
  }

  return (
    <>
      <div
        className="canvas-shell custom-canvas"
        aria-label="Холст пользовательского графа"
      >
        <ReactFlow
          autoPanOnNodeFocus={false}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          onNodeClick={(_, node) => selectNode(node.id)}
          onEdgeClick={(_, edge) => setEdgeId(edge.id)}
          isValidConnection={({ source, target, sourceHandle, targetHandle }) =>
            source !== target &&
            ((sourceHandle === "out" && targetHandle === "in") ||
              (sourceHandle === "skill-out" && targetHandle === "skill"))
          }
          onConnect={({ source, target }) => connect(source, target)}
          onNodesChange={(changes) => {
            if (locked) return;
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
          deleteKeyCode={locked ? null : ["Backspace", "Delete"]}
          onDelete={({ nodes: removedNodes, edges: removedEdges }) =>
            removeElements(
              removedNodes.map(({ id }) => id),
              removedEdges.map(({ id }) => id),
            )
          }
          fitView
          fitViewOptions={canvasFitViewOptions}
          minZoom={0.18}
          maxZoom={1.4}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="#33413e" gap={24} size={1} />
          <CanvasControls
            selectedId={selected?.id}
            reduceMotion={reduceMotion}
          />
        </ReactFlow>
        {!nodes.length && (
          <p className="graph-editor-hint">
            Добавьте агента, чтобы начать схему.
          </p>
        )}
      </div>
      <aside
        className="inspector graph-editor-panel"
        id="workspace-inspector"
        aria-label="Редактирование графа"
        hidden={inspectorHidden}
      >
        <div className="graph-editor-buttons">
          <button
            onClick={addAgent}
            disabled={locked || graph.nodes.length >= 200}
          >
            Добавить агента
          </button>
          <button
            onClick={() => onPickSkill()}
            disabled={locked || graph.nodes.length >= 200}
          >
            Добавить навык
          </button>
        </div>
        {visibleDiagnostics.length > 0 && (
          <div className="graph-diagnostics" role="alert">
            <p className="error-text">
              {rejectedConnection?.graph === graph
                ? "Связь не добавлена"
                : "Схема содержит ошибки"}
            </p>
            <ul>
              {visibleDiagnostics.map((diagnostic, index) => {
                const select = getDiagnosticAction(diagnostic);
                return (
                  <li key={index}>
                    <span>{diagnostic.message}</span>
                    {select && (
                      <button
                        type="button"
                        onClick={select}
                        aria-label={`Выбрать элемент — ${diagnostic.message}`}
                      >
                        Выбрать
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {selected && (
          <>
            <label>
              Узел
              <select
                value={selected.id}
                onChange={(event) => selectNode(event.target.value)}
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
                disabled={locked}
                onChange={(event) =>
                  changeNode({ ...selected, label: event.target.value })
                }
              />
            </label>
            {selected.type === "agent" ? (
              <>
                <AgentCharacterPicker
                  node={selected}
                  characters={characters}
                  locked={locked}
                  onChange={(appearance) =>
                    changeNode({ ...selected, ...appearance })
                  }
                  onImport={() => onImportCharacter(selected.id)}
                />
                <AgentTaskPanel
                  task={selected.task}
                  onOpen={() => setExpandedAgentId(selected.id)}
                />
                <label>
                  Роль
                  <input
                    value={selected.role}
                    maxLength={200}
                    disabled={locked}
                    onChange={(event) =>
                      changeNode({ ...selected, role: event.target.value })
                    }
                  />
                </label>
                {(bmadAgents.length > 0 || bmadAgentId) && (
                  <label>
                    Агент BMAD
                    <select
                      value={bmadAgentId ?? ""}
                      disabled={locked}
                      onChange={(event) => {
                        const agent = bmadAgents.find(
                          ({ id }) => id === event.target.value,
                        );
                        const task =
                          agent &&
                          (selected.task === agent.instructions ||
                            selected.task.startsWith(
                              agent.instructions + "\n",
                            ) ||
                            selected.task.startsWith(
                              agent.instructions + "\r\n",
                            ))
                            ? selected.task
                                .slice(agent.instructions.length)
                                .trimStart()
                            : selected.task;
                        changeNode({
                          ...selected,
                          bmadAgentId: agent?.id,
                          role: agent?.role ?? selected.role,
                          task,
                        });
                      }}
                    >
                      <option value="">Не выбран</option>
                      {missingBmadAgent && (
                        <option value={bmadAgentId}>
                          Агент отсутствует в библиотеке
                        </option>
                      )}
                      {bmadAgents.map((agent) => (
                        <option
                          key={agent.id}
                          value={agent.id}
                          disabled={agent.role.length > 200}
                        >
                          @{agent.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <BmadSkillAssignment
                  assigned={selected.bmadSkillIds ?? []}
                  skills={bmadSkills}
                  issue={bmadSkillLibraryIssue}
                  locked={locked}
                  onChange={(ids) =>
                    changeNode({
                      ...selected,
                      bmadSkillIds: ids.length ? ids : undefined,
                    })
                  }
                  onImport={onImportBmadSkill}
                />
              </>
            ) : (
              <>
                <label>
                  Путь к навыку
                  <input value={selected.skillPath} readOnly />
                </label>
                <button
                  onClick={() => onPickSkill(selected.id)}
                  disabled={locked}
                >
                  Выбрать другой SKILL.md
                </button>
              </>
            )}
            <button
              onClick={() => removeElements([selected.id])}
              disabled={locked}
            >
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
              disabled={locked || !validSource || !validTarget}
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
                        {names.get(source) ?? source} →{" "}
                        {names.get(target) ?? target}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={locked || !validEdge}
                  onClick={() => removeElements([], [edgeId])}
                >
                  Удалить связь
                </button>
              </>
            )}
          </fieldset>
        )}
      </aside>
      {expandedAgent?.type === "agent" && (
        <AgentTaskDialog
          node={expandedAgent}
          locked={locked}
          onChange={(task) => changeNode({ ...expandedAgent, task })}
          onClose={() => setExpandedAgentId(undefined)}
        />
      )}
    </>
  );
}
