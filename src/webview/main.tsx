import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  type Connection,
  type NodeProps,
  type Node,
  type NodeChange,
  type EdgeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "./style.css";
import {
  createWorkflow,
  methodologies,
  labels,
  validateWorkflow,
  WorkflowSchema,
  type Workflow,
  type Run,
  type FlowEvent,
  type AgentNode,
  type FlowNode,
} from "../shared/model";
import {
  DEFAULT_PANEL_VISIBILITY,
  normalizePanelPreferences,
  HostMessageSchema,
  UiPreferencesSchema,
  type RuntimeTool,
} from "../shared/messages";
import { SettingsDialog } from "./SettingsDialog";
import { UI_FONT_FAMILIES } from "./font-families";
import { INTERFACE_FONT_SIZES } from "../shared/typography";
import { CustomGraphEditor, gridPosition } from "./CustomGraphEditor";
import {
  validateWorkflowGraph,
  WorkflowGraphSchema,
} from "../shared/workflow-graph";
import { BmadPreviewDialog } from "./BmadPreviewDialog";
import type { BmadPreviewResult } from "../shared/bmad-preview";
import { FLOW_VERSION } from "../shared/version";

declare const __FLOW_BUILD_CHANNEL__: "develop" | "release";
declare function acquireVsCodeApi(): {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
};
const vscode = acquireVsCodeApi();
const cachedEditor = vscode.getState() as
  | {
      workflow?: unknown;
      preferences?: unknown;
      customGraph?: unknown;
      editorMode?: string;
    }
  | undefined;
const send = (type: string, data: Record<string, unknown> = {}) =>
  vscode.postMessage({ type, ...data });
type State = {
  workflow: Workflow;
  run?: Run;
  events: FlowEvent[];
  active: boolean;
  history: Run[];
  icons: Record<string, string>;
  characters: Array<{ path: string; name: string; url: string }>;
  reduceMotion: boolean;
  tool?: RuntimeTool;
};
type CardData = {
  node: FlowNode;
  status: string;
  icon?: string;
  duration: string;
  locked: boolean;
  update: (id: string, patch: Partial<AgentNode>) => void;
  select: (id: string) => void;
  selected: boolean;
  number: number;
  stageLabel: string;
};
type CardNode = Node<CardData>;
const symbols = { bot: "◈", fox: "🦊", owl: "🦉" };
function SpriteGlyph({ sprite }: { sprite: keyof typeof symbols }) {
  return (
    <span className="sprite-glyph" aria-hidden="true">
      {sprite === "bot" ? (
        <svg viewBox="0 0 32 32" focusable="false">
          <path
            d="M16 3 29 16 16 29 3 16Z M16 8 24 16 16 24 8 16Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle cx="13" cy="16" r="1.5" fill="#172a1b" />
          <circle cx="19" cy="16" r="1.5" fill="#172a1b" />
        </svg>
      ) : (
        <span className="sprite-emoji">{symbols[sprite]}</span>
      )}
    </span>
  );
}
const statusSymbol = (s: string) =>
  s === "completed"
    ? "✓"
    : s === "running"
      ? "●"
      : ["failed", "blocked", "interrupted"].includes(s)
        ? "!"
        : "○";
function Card({ data: d }: NodeProps<CardNode>) {
  const n = d.node;
  if (n.type === "skill")
    return (
      <div
        className={`skill-card ${d.selected ? "selected" : ""}`}
        onClick={() => d.select(n.id)}
      >
        <Handle type="source" position={Position.Top} />
        <div>
          <small>Навык</small>
          <strong>{n.label}</strong>
          <p>{n.skillPath}</p>
        </div>
      </div>
    );
  return (
    <article
      className={`agent-card status-${d.status} ${d.selected ? "selected" : ""}`}
      onClick={() => d.select(n.id)}
    >
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="target" position={Position.Top} id="skill" />
      <Handle type="source" position={Position.Right} id="out" />
      <div className="card-head">
        <span className="stage-number">
          {String(d.number).padStart(2, "0")}
        </span>
        <span className={`status-tag ${d.status}`}>
          {statusSymbol(d.status)} {labels[d.status] || d.status}
        </span>
      </div>
      <div className="agent-identity">
        <div
          className={`sprite ${n.sprite} ${d.status === "running" ? "working" : ""}`}
          aria-label={labels[d.status]}
        >
          {d.icon ? (
            <img src={d.icon} alt="Иконка агента" />
          ) : (
            <SpriteGlyph sprite={n.sprite} />
          )}
        </div>
        <div>
          <small>{n.role}</small>
          <input
            className="nodrag agent-name"
            aria-label="Имя агента"
            value={n.label}
            disabled={d.locked}
            onChange={(e) => d.update(n.id, { label: e.target.value })}
          />
        </div>
      </div>
      <label className="task-label" htmlFor={`task-${n.id}`}>
        Задача агенту
      </label>
      <textarea
        id={`task-${n.id}`}
        className="nodrag nowheel node-task"
        value={n.task}
        disabled={d.locked}
        onInput={(e) => d.update(n.id, { task: e.currentTarget.value })}
        placeholder="Что должен сделать агент?"
      />
      <footer>
        <span>↳ {d.stageLabel}</span>
        <span title="Длительность по наблюдаемым событиям, точное активное время не подтверждено">
          ◷ {d.duration}
        </span>
      </footer>
    </article>
  );
}
const nodeTypes = { agent: Card, skill: Card };
const fitViewOptions = {
  padding: { top: "45px", left: "45px", right: "190px", bottom: "45px" },
} as const;
function elapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)
    .toString()
    .padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;
}
function App() {
  const [preferences, setPreferences] = useState(() => {
    const cached = UiPreferencesSchema.safeParse(cachedEditor?.preferences);
    return normalizePanelPreferences(
      cached.success ? cached.data : UiPreferencesSchema.parse({}),
    );
  });
  const preferencesLoaded = useRef(false);
  const visiblePanels = preferences.panels ?? DEFAULT_PANEL_VISIBILITY;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customGraph, setCustomGraph] = useState(() => {
    const cached = WorkflowGraphSchema.safeParse(cachedEditor?.customGraph);
    return cached.success ? cached.data : undefined;
  });
  const [editorMode, setEditorMode] = useState<"waterfall" | "custom">(
    cachedEditor?.editorMode === "custom" ? "custom" : "waterfall",
  );
  const [customGraphRevision, setCustomGraphRevision] = useState(0);
  const skillRequest = useRef<{ id: string; nodeId?: string }>();
  const lastValidCustomGraph = useRef(customGraph);
  const custom = editorMode === "custom" ? customGraph : undefined;
  const [bmadPreview, setBmadPreview] = useState<BmadPreviewResult>();
  const flow = useRef<Pick<ReactFlowInstance<CardNode>, "fitView">>();
  const [state, setState] = useState<State>();
  const [workflow, setWorkflow] = useState<Workflow>(() => {
    const cached = WorkflowSchema.safeParse(cachedEditor?.workflow);
    return cached.success
      ? cached.data
      : createWorkflow(() => crypto.randomUUID());
  });
  const [selected, setSelected] = useState("requirements");
  const [startStage, setStartStage] = useState("requirements");
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"activity" | "results" | "history">(
    "activity",
  );
  const [expanded, setExpanded] = useState(false);
  const draftTimer = useRef<number>();
  const measured = useRef<Record<string, { width: number; height: number }>>(
    {},
  );
  useEffect(() => {
    const receive = (e: MessageEvent) => {
      const parsed = HostMessageSchema.safeParse(e.data);
      if (!parsed.success) {
        setError("Получено некорректное сообщение расширения.");
        return;
      }
      const message = parsed.data;
      if (message.type === "state") {
        if (!preferencesLoaded.current) {
          if (message.preferences)
            setPreferences(normalizePanelPreferences(message.preferences));
          preferencesLoaded.current = true;
        }
        setState(message);
        setWorkflow(message.workflow);
        if (message.waterfallOpened || message.active)
          setEditorMode("waterfall");
        setError("");
      } else if (message.type === "history") {
        setState((current) =>
          current ? { ...current, history: message.history } : current,
        );
      } else if (message.type === "graphPreview") {
        skillRequest.current = undefined;
        setCustomGraph(message.graph);
        setCustomGraphRevision((revision) => revision + 1);
        setEditorMode("custom");
        setError("");
      } else if (message.type === "graphSkill") {
        const request = skillRequest.current;
        if (request?.id !== message.requestId) return;
        skillRequest.current = undefined;
        setCustomGraph((graph) => {
          if (!graph) return graph;
          if (request.nodeId)
            return {
              ...graph,
              nodes: graph.nodes.map((node) =>
                node.type === "skill" && node.id === request.nodeId
                  ? {
                      ...node,
                      label: message.node.label,
                      skillPath: message.node.skillPath,
                    }
                  : node,
              ),
            };
          return graph.nodes.length < 200
            ? {
                ...graph,
                nodes: [
                  ...graph.nodes,
                  {
                    ...message.node,
                    position: gridPosition(graph.nodes.length),
                  },
                ],
              }
            : graph;
        });
        setError("");
      } else if (message.type === "graphPreviewError") {
        setError(message.diagnostics.join(" "));
      } else if (message.type === "bmadPreview") {
        setBmadPreview(message.preview);
      } else setError(message.message);
    };
    window.addEventListener("message", receive);
    send("ready");
    return () => window.removeEventListener("message", receive);
  }, []);
  const active = !!state?.active;
  const locked = active || !!state?.run;
  const run = state?.run;
  useEffect(() => {
    const siteStyle = document.documentElement.style;
    const presetSize = INTERFACE_FONT_SIZES[preferences.size];
    siteStyle.fontSize = `${preferences.fontSize ?? presetSize}px`;
    siteStyle.fontFamily = preferences.fontFamily
      ? UI_FONT_FAMILIES[preferences.fontFamily].css
      : "";
    siteStyle.setProperty("--flow-interface-unit", `${presetSize}px`);
  }, [preferences.size, preferences.fontSize, preferences.fontFamily]);
  useEffect(() => {
    if (!state) return;
    const parsed = WorkflowGraphSchema.safeParse(customGraph);
    if (parsed.success) lastValidCustomGraph.current = parsed.data;
    vscode.setState({
      workflow,
      preferences,
      customGraph: lastValidCustomGraph.current,
      editorMode,
    });
  }, [workflow, preferences, customGraph, editorMode, !!state]);
  const changePreferences = (patch: Partial<typeof preferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    send("preferences", { preferences: next });
  };
  useEffect(() => {
    if (!state || locked) return;
    const timer = window.setTimeout(() => send("draft", { workflow }), 200);
    draftTimer.current = timer;
    return () => window.clearTimeout(timer);
  }, [workflow, locked, !!state]);
  const method = methodologies[workflow.methodologyId];
  useEffect(() => {
    const next = method?.stages.find(
      (s) =>
        !run?.attempts.some(
          (a) => a.stageId === s.id && a.status === "completed",
        ),
    );
    setStartStage(next?.id || method?.stages[0]?.id || "requirements");
  }, [run?.id, workflow.methodologyId]);
  const errors = useMemo(() => validateWorkflow(workflow), [workflow]);
  const update = useCallback(
    (id: string, patch: Partial<AgentNode>) => {
      if (locked) return;
      setWorkflow((w) => ({
        ...w,
        nodes: w.nodes.map((n) =>
          n.id === id ? ({ ...n, ...patch } as FlowNode) : n,
        ),
      }));
    },
    [locked],
  );
  const nodes = useMemo<CardNode[]>(
    () =>
      workflow.nodes.map((n) => {
        const a = run?.attempts.find((a) => a.nodeId === n.id);
        const number =
          method?.stages.findIndex(
            (s) => s.id === (n.type === "agent" ? n.stageId : ""),
          ) ?? 0;
        return {
          id: n.id,
          type: n.type,
          position: n.position,
          measured: measured.current[n.id],
          selected: selected === n.id,
          draggable: !locked,
          data: {
            node: n,
            status: a?.status || "idle",
            icon:
              n.type === "agent" && n.iconPath
                ? state?.characters.find((c) => c.path === n.iconPath)?.url ||
                  (state?.workflow.nodes.find(
                    (saved) =>
                      saved.id === n.id &&
                      saved.type === "agent" &&
                      saved.iconPath === n.iconPath,
                  )
                    ? state.icons[n.id]
                    : undefined)
                : undefined,
            duration: a ? `${elapsed(a.observedMs)} ≈` : "—",
            locked,
            update,
            select: setSelected,
            selected: selected === n.id,
            number: number + 1,
            stageLabel: method?.stages[number]?.label || "",
          },
        };
      }),
    [
      workflow,
      run,
      method,
      selected,
      locked,
      update,
      state?.icons,
      state?.characters,
    ],
  );
  const edges = useMemo(
    () =>
      workflow.edges.map((e) => {
        const source = run?.attempts.find((a) => a.nodeId === e.source),
          target = run?.attempts.find((a) => a.nodeId === e.target);
        const transferring =
          source?.status === "completed" && target?.status === "queued";
        const complete = source?.status === "completed" && !!target;
        const color =
          e.type === "uses-skill"
            ? "#8e7eb8"
            : target?.failurePhase === "preparation"
              ? "#e09d88"
              : transferring
                ? "#6bafff"
                : complete
                  ? "#6edcc4"
                  : "#435451";
        return {
          ...e,
          type: "smoothstep",
          sourceHandle: e.type === "next" ? "out" : undefined,
          targetHandle: e.type === "next" ? "in" : "skill",
          animated: transferring && !state?.reduceMotion,
          style: {
            stroke: color,
            strokeWidth: 2,
            strokeDasharray: e.type === "uses-skill" ? "5 5" : undefined,
          },
          markerEnd: { type: MarkerType.ArrowClosed, color },
          label:
            e.type === "uses-skill"
              ? "навык"
              : target?.failurePhase === "preparation"
                ? "!"
                : complete
                  ? "✓"
                  : undefined,
          labelStyle: { fill: color },
          labelBgStyle: { fill: "#172321" },
        };
      }),
    [workflow.edges, run, state?.reduceMotion],
  );
  const node = workflow.nodes.find((n) => n.id === selected);
  const attempt = run?.attempts.find((a) => a.nodeId === selected);
  const completed =
    run?.attempts.filter((a) => a.status === "completed").length || 0;
  const act = (type: string, extra: Record<string, unknown> = {}) => {
    window.clearTimeout(draftTimer.current);
    send(type, { workflow, ...extra });
  };
  const addAgent = (stageId: string, pos?: { x: number; y: number }) => {
    if (
      locked ||
      workflow.nodes.some((n) => n.type === "agent" && n.stageId === stageId)
    )
      return;
    const stage = method.stages.find((s) => s.id === stageId)!;
    setWorkflow((w) => ({
      ...w,
      nodes: [
        ...w.nodes,
        {
          id: stage.id,
          type: "agent",
          stageId: stage.id,
          role: stage.role,
          label: stage.label,
          task: stage.task,
          sprite: "bot",
          position: pos || { x: 100, y: 100 },
        },
      ],
    }));
  };
  const onConnect = (c: Connection) => {
    if (locked || !c.source || !c.target) return;
    const source = workflow.nodes.find((n) => n.id === c.source);
    const target = workflow.nodes.find((n) => n.id === c.target);
    if (target?.type !== "agent" || c.source === c.target) return;
    const type = source?.type === "skill" ? "uses-skill" : "next";
    if (
      workflow.edges.some(
        (e) =>
          e.source === c.source && e.target === c.target && e.type === type,
      )
    )
      return;
    setWorkflow((w) => ({
      ...w,
      edges: [
        ...w.edges,
        { id: crypto.randomUUID(), source: c.source!, target: c.target!, type },
      ],
    }));
  };
  const onNodesChange = (changes: NodeChange[]) => {
    for (const c of changes)
      if (c.type === "dimensions" && c.dimensions)
        measured.current[c.id] = c.dimensions;
    if (
      locked ||
      !changes.some((c) => c.type === "position" || c.type === "remove")
    )
      return;
    setWorkflow((w) => {
      let next = { ...w, nodes: [...w.nodes], edges: [...w.edges] };
      for (const change of changes) {
        if (change.type === "position" && change.position)
          next.nodes = next.nodes.map((n) =>
            n.id === change.id ? { ...n, position: change.position! } : n,
          );
        if (change.type === "remove") {
          next.nodes = next.nodes.filter((n) => n.id !== change.id);
          next.edges = next.edges.filter(
            (e) => e.source !== change.id && e.target !== change.id,
          );
        }
      }
      return next;
    });
  };
  const onEdgesChange = (changes: EdgeChange[]) => {
    if (locked) return;
    const removed = new Set(
      changes.filter((c) => c.type === "remove").map((c) => c.id),
    );
    if (removed.size)
      setWorkflow((w) => ({
        ...w,
        edges: w.edges.filter((e) => !removed.has(e.id)),
      }));
  };
  if (!state)
    return (
      <main className="loading">
        <span className="brand-mark">f</span>
        <p>Открываем Flow…</p>
      </main>
    );
  return (
    <main className={state.reduceMotion ? "reduce-motion" : ""}>
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            f
          </span>
          <strong>flow</strong>
          <div className="method-control">
            <select
              aria-label="Режим схемы"
              value={custom ? "custom" : "waterfall"}
              disabled={active}
              onChange={(event) => {
                const mode =
                  event.currentTarget.value === "custom"
                    ? "custom"
                    : "waterfall";
                setError("");
                if (mode === "custom" && !customGraph)
                  send("new", { template: "Custom" });
                else setEditorMode(mode);
              }}
            >
              <option value="waterfall">Waterfall</option>
              <option value="custom">Custom</option>
            </select>
          </div>
        </div>
        <div className="header-actions">
          <button aria-haspopup="dialog" onClick={() => setSettingsOpen(true)}>
            Настройки
          </button>
        </div>
      </header>
      <div className="toolbar">
        <div className="workflow-title">
          <label htmlFor="workflow-name">Процесс</label>
          <textarea
            id="workflow-name"
            aria-label="Название процесса"
            value={(custom ?? workflow).name}
            title={(custom ?? workflow).name}
            rows={1}
            maxLength={200}
            disabled={!custom && locked}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing)
                event.preventDefault();
            }}
            onChange={(e) => {
              const name = e.currentTarget.value.replace(/[\r\n]+/g, " ");
              if (custom) setCustomGraph({ ...custom, name });
              else setWorkflow({ ...workflow, name });
            }}
          />
        </div>
        <div
          className="file-actions"
          role="group"
          aria-label="Команды процесса"
        >
          <button onClick={() => send("new")} disabled={active}>
            Новый
          </button>
          <button onClick={() => send("open")} disabled={active}>
            Открыть
          </button>
          {!custom && (
            <button onClick={() => act("save")} disabled={locked}>
              Сохранить
            </button>
          )}
          {!custom && <button onClick={() => act("duplicate")}>Копия</button>}
          <button
            onClick={() => send("import")}
            disabled={active}
            title="Открыть схему Flow или SKILL.md агента BMAD"
          >
            Импорт
          </button>
          <button
            onClick={() => {
              if (!custom) return act("export");
              const result = validateWorkflowGraph(custom);
              if (result.valid) send("exportGraph", { graph: result.graph });
              setError(
                result.diagnostics.map(({ message }) => message).join(" "),
              );
            }}
          >
            Экспорт
          </button>
        </div>
        <div
          className="run-actions"
          hidden={!!custom}
          role="group"
          aria-label="Управление запуском"
        >
          <select
            aria-label="Начать с этапа"
            value={startStage}
            disabled={active}
            onChange={(e) => setStartStage(e.currentTarget.value)}
          >
            {method?.stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                С этапа: {stage.label}
              </option>
            ))}
          </select>
          {active ? (
            <button className="stop" onClick={() => send("stop")}>
              ■ Остановить
            </button>
          ) : (
            <button
              className="play"
              onClick={() => {
                setError("");
                if (run || startStage !== method?.stages[0].id)
                  send("startFrom", {
                    workflow,
                    stageId: startStage,
                    ...(run ? { runId: run.id } : {}),
                  });
                else act("play");
              }}
              disabled={errors.length > 0}
              title={errors[0] || "Запустить настоящих субагентов Codex"}
            >
              ▶ Запустить
            </button>
          )}
        </div>
      </div>
      <div className="brief" hidden={!visiblePanels.brief}>
        <label htmlFor="project-task">Общая задача</label>
        <textarea
          id="project-task"
          rows={2}
          maxLength={100000}
          disabled={!custom && locked}
          value={(custom ?? workflow).task}
          placeholder="Например: создать локальный CLI для списка задач с сохранением в JSON…"
          onInput={(e) => {
            const task = e.currentTarget.value;
            if (custom) setCustomGraph({ ...custom, task });
            else setWorkflow((w) => ({ ...w, task }));
          }}
        />
        {!custom && (
          <label className="approval-toggle">
            <input
              type="checkbox"
              checked={workflow.manualApproval}
              disabled={locked}
              onChange={(e) =>
                setWorkflow({ ...workflow, manualApproval: e.target.checked })
              }
            />{" "}
            Принимать этапы вручную
          </label>
        )}
      </div>
      {(error || (!custom && errors.length > 0)) && (
        <div className="issues" role="alert">
          <span>{error || errors[0]}</span>
          {!custom && errors.length > 1 && (
            <details>
              <summary>Ещё {errors.length - 1}</summary>
              {errors.slice(1).map((e, i) => (
                <button
                  key={i}
                  onClick={() => {
                    const match = workflow.nodes.find((n) =>
                      e.includes(n.label),
                    );
                    if (match) setSelected(match.id);
                  }}
                >
                  {e}
                </button>
              ))}
            </details>
          )}
          {error && (
            <button className="quiet" onClick={() => setError("")}>
              Закрыть сообщение
            </button>
          )}
        </div>
      )}
      <section className="workspace">
        {custom ? (
          <CustomGraphEditor
            key={`${custom.id}:${customGraphRevision}`}
            graph={custom}
            onChange={setCustomGraph}
            onPickSkill={(nodeId) => {
              const id = crypto.randomUUID();
              skillRequest.current = { id, nodeId };
              setError("");
              send("pickGraphSkill", { requestId: id });
            }}
          />
        ) : (
          <>
            <aside
              className="library"
              aria-label="Библиотека"
              hidden={!visiblePanels.library}
            >
              <h2 className="panel-title">Команда проекта</h2>
              <div className="catalog">
                {method?.stages.map((s, i) => (
                  <button
                    key={s.id}
                    className="catalog-item"
                    disabled={locked}
                    draggable={!locked}
                    onDragStart={(e) =>
                      e.dataTransfer.setData("application/flow-stage", s.id)
                    }
                    onClick={() => {
                      const exists = workflow.nodes.find(
                        (n) => n.type === "agent" && n.stageId === s.id,
                      );
                      if (exists) setSelected(exists.id);
                      else addAgent(s.id);
                    }}
                  >
                    <span className="catalog-number">
                      {String(i + 1).padStart(2, "0")}
                    </span>
                    <span>
                      {s.label}
                      <small>{s.role}</small>
                    </span>
                  </button>
                ))}
              </div>
              <div className="library-skills">
                <h3 className="panel-title">Навыки</h3>
                <button
                  className="sample-skill"
                  disabled={locked}
                  onClick={() => act("sampleSkill")}
                  title="Добавить тестовый навык на холст"
                >
                  Тестирование калькулятора
                </button>
                <button
                  className="add-skill"
                  disabled={locked}
                  onClick={() => act("skill")}
                >
                  Добавить навык
                </button>
                <small className="hint">
                  Соедините навык с верхней точкой карточки агента.
                </small>
              </div>
              <div className="library-bottom">
                <span>Локальная рабочая область</span>
                <small>Codex App Server</small>
              </div>
            </aside>
            <div className="canvas-shell">
              <div className="canvas-caption">
                <span>Схема выполнения</span>
                <span>Последовательно · {method?.stages.length} этапов</span>
              </div>
              <ReactFlow
                onInit={(instance) => {
                  flow.current = instance;
                }}
                autoPanOnNodeFocus={false}
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onNodeClick={(_, n) => setSelected(n.id)}
                nodesConnectable={!locked}
                nodesDraggable={!locked}
                elementsSelectable
                deleteKeyCode={locked ? null : ["Backspace", "Delete"]}
                fitView
                minZoom={0.18}
                maxZoom={1.4}
                fitViewOptions={fitViewOptions}
                proOptions={{ hideAttribution: true }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  addAgent(e.dataTransfer.getData("application/flow-stage"));
                }}
              >
                <Background color="#33413e" gap={24} size={1} />
                <Controls
                  showInteractive={false}
                  fitViewOptions={fitViewOptions}
                >
                  <button
                    className="react-flow__controls-button"
                    title="Читать выбранную карточку"
                    aria-label="Читать выбранную карточку"
                    onClick={() =>
                      void flow.current?.fitView({
                        nodes: [{ id: selected }],
                        minZoom: 1,
                        maxZoom: 1,
                        duration: state.reduceMotion ? 0 : 200,
                      })
                    }
                  >
                    Аа
                  </button>
                </Controls>
                <MiniMap
                  style={{ width: 160, height: 100, overflow: "hidden" }}
                  ariaLabel="Мини-карта проекта"
                  pannable
                  zoomable
                  nodeColor={(n) =>
                    n.type === "skill" ? "#9b8abd" : "#69cdb8"
                  }
                  maskColor="#0e1718bd"
                />
              </ReactFlow>
              <div className="canvas-note">
                Вход слева · выход справа · навык сверху
              </div>
            </div>
            <aside
              className="inspector"
              aria-label="Свойства агента"
              hidden={!visiblePanels.inspector}
            >
              <div className="section-label">Выбранный узел</div>
              {node ? (
                <>
                  <h2>{node.label}</h2>
                  <span className="mono dim">
                    {node.type === "agent" ? node.role : "SKILL.md"}
                  </span>
                  {node.type === "agent" ? (
                    <>
                      <div className="inspector-group">
                        <h3 className="panel-title">Персонаж</h3>
                        <div className="sprite-options">
                          {(["bot", "fox", "owl"] as const).map((s) => (
                            <button
                              key={s}
                              aria-label={`Персонаж ${s}`}
                              className={
                                node.sprite === s && !node.iconPath
                                  ? "chosen"
                                  : ""
                              }
                              disabled={locked}
                              onClick={() =>
                                update(node.id, {
                                  sprite: s,
                                  iconPath: undefined,
                                })
                              }
                            >
                              <SpriteGlyph sprite={s} />
                            </button>
                          ))}
                          <button
                            disabled={locked}
                            onClick={() => act("icon", { nodeId: node.id })}
                            title="Выбрать PNG или WebP"
                            aria-label="Добавить персонажа"
                          >
                            ＋
                          </button>
                        </div>
                        {!!state.characters.length && (
                          <div
                            className="character-gallery"
                            aria-label="Загруженные персонажи"
                          >
                            {state.characters.map((character) => (
                              <button
                                key={character.path}
                                title={character.name}
                                aria-label={`Персонаж ${character.name}`}
                                className={
                                  node.iconPath === character.path
                                    ? "chosen"
                                    : ""
                                }
                                disabled={locked}
                                onClick={() =>
                                  update(node.id, { iconPath: character.path })
                                }
                              >
                                <img src={character.url} alt={character.name} />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="inspector-group">
                        <h3 className="panel-title">Задача</h3>
                        <p className="task-preview">{node.task}</p>
                        <button
                          className="text-button"
                          onClick={() => setExpanded(true)}
                        >
                          Открыть редактор
                        </button>
                      </div>
                      <button
                        className="wide"
                        onClick={() => act("preview", { nodeId: node.id })}
                      >
                        Посмотреть промпт
                      </button>
                      <div className="inspector-group">
                        <label>
                          <input
                            type="checkbox"
                            checked={node.allowDelegation === true}
                            disabled={locked}
                            onChange={(e) =>
                              update(node.id, {
                                allowDelegation: e.currentTarget.checked,
                              })
                            }
                          />{" "}
                          Разрешить агенту создавать субагентов
                        </label>
                        <p className="muted">
                          Если выключено, приложение добавляет в промпт агента
                          запрет на дальнейшее делегирование. Харнес может
                          запускать несколько агентов текущего этапа.
                        </p>
                      </div>
                      <div className="inspector-group">
                        <h3 className="panel-title">Навыки</h3>
                        {workflow.edges
                          .filter(
                            (e) =>
                              e.type === "uses-skill" && e.target === node.id,
                          )
                          .map((e) => (
                            <div key={e.id} className="attached-skill">
                              {
                                workflow.nodes.find((n) => n.id === e.source)
                                  ?.label
                              }
                            </div>
                          ))}
                        {!workflow.edges.some(
                          (e) =>
                            e.type === "uses-skill" && e.target === node.id,
                        ) && <p className="muted">Пока не подключены</p>}
                      </div>
                      {attempt && (
                        <div className="attempt-summary">
                          <span className={`status-tag ${attempt.status}`}>
                            {labels[attempt.status]}
                          </span>
                          <p>
                            Наблюдаемая длительность:{" "}
                            {elapsed(attempt.observedMs)} ≈
                          </p>
                          <small>
                            Точное активное время не подтверждено.
                            {attempt.inheritedFrom
                              ? " Вход из предыдущей ревизии."
                              : ""}
                          </small>
                          {attempt.error && (
                            <p className="error-text">{attempt.error}</p>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="inspector-group">
                      <p className="mono path">{node.skillPath}</p>
                      <p className="muted">
                        Навык предоставляет инструкции и не запускается как
                        отдельный процесс.
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <p className="muted">Выберите карточку на холсте.</p>
              )}
              <div className="method-rule">
                <small>Правило {method?.label}</small>
                <p>{method?.transitionHint}</p>
              </div>
            </aside>
          </>
        )}
      </section>
      <section
        className="execution"
        aria-label="Панель выполнения"
        hidden={!!custom || !visiblePanels.execution}
      >
        <div className="execution-heading">
          <div className="tabs" role="group" aria-label="Разделы выполнения">
            {(["activity", "results", "history"] as const).map((t) => (
              <button
                key={t}
                className={tab === t ? "active" : ""}
                aria-pressed={tab === t}
                onClick={() => {
                  setTab(t);
                  if (t === "history") send("history");
                }}
              >
                {t === "activity"
                  ? "Активность"
                  : t === "results"
                    ? "Результаты"
                    : "История"}
              </button>
            ))}
          </div>
          <div className="run-summary">
            <span className={active ? "live-dot" : "rest-dot"} />
            {run ? labels[run.status] : "Готов к запуску"}
            <span className="mono">
              {completed} / {method?.stages.length || 6}
            </span>
            <div className="progress-track">
              <i
                style={{
                  width: `${(completed / (method?.stages.length || 6)) * 100}%`,
                }}
              />
            </div>
          </div>
        </div>
        <div id="execution-content" className="execution-content">
          {tab === "activity" ? (
            state.events.length ? (
              <div className="event-list">
                {state.events.slice(-80).map((e) => (
                  <div className="event" key={e.eventId}>
                    <time>{new Date(e.at).toLocaleTimeString("ru-RU")}</time>
                    <span className="event-stage">
                      {method?.stages.find((s) => s.id === e.nodeId)?.label ||
                        e.nodeId}
                    </span>
                    <span>{e.message}</span>
                  </div>
                ))}
                {run?.error && <p className="error-text">{run.error}</p>}
              </div>
            ) : (
              <div className="empty-state">
                <div>
                  <strong>
                    {run?.error || "Здесь появится ход выполнения"}
                  </strong>
                  <p>Запустите процесс, чтобы увидеть события по этапам.</p>
                </div>
              </div>
            )
          ) : tab === "results" ? (
            <div className="results-list">
              {run?.attempts.map((a) => (
                <div className="result-row" key={a.id}>
                  <div>
                    <strong>
                      {method?.stages.find((s) => s.id === a.stageId)?.label}
                    </strong>
                    <small>
                      {labels[a.status]} ·{" "}
                      {a.result?.summary || a.error || "Результат ожидается"}
                    </small>
                  </div>
                  <div className="artifact-links">
                    {a.result?.artifacts.map((f) => (
                      <button
                        key={f.path}
                        onClick={() => send("artifact", { path: f.path })}
                      >
                        {f.path.split(/[\\/]/).at(-1)}
                      </button>
                    ))}
                  </div>
                  {!active && (
                    <button
                      onClick={() =>
                        send("retry", { runId: run!.id, stageId: a.stageId })
                      }
                    >
                      Повторить отсюда
                    </button>
                  )}
                </div>
              ))}
              {!run && (
                <p className="muted">Результаты появятся после запуска.</p>
              )}
            </div>
          ) : (
            <div className="history-list">
              {state.history.map((r) => (
                <button
                  key={r.id}
                  disabled={active}
                  onClick={() => send("selectRun", { runId: r.id })}
                >
                  <span>{r.snapshot.name}</span>
                  <small>
                    {new Date(r.createdAt).toLocaleString("ru-RU")} ·{" "}
                    {labels[r.status]}
                    {r.revisionOf ? " · ревизия" : ""}
                  </small>
                </button>
              ))}
              {!state.history.length && (
                <p className="muted">Сохранённых запусков пока нет.</p>
              )}
            </div>
          )}
        </div>
      </section>
      <footer className="statusbar">
        <span>
          <span className="live-dot" /> FLOW{" "}
          <span className="dim"> / {custom ? "Custom" : "Waterfall"}</span>
        </span>
        <span>
          {custom
            ? "Редактор Custom"
            : locked
              ? "Снимок запуска · для изменений создайте копию"
              : "Редактор"}{" "}
          · {(custom ?? workflow).nodes.length} узлов ·{" "}
          {(custom ?? workflow).edges.length} связей
        </span>
        <span>
          v{FLOW_VERSION}
          {__FLOW_BUILD_CHANNEL__ === "develop" && " (Develop)"}
        </span>
      </footer>
      {bmadPreview && (
        <BmadPreviewDialog
          preview={bmadPreview}
          onClose={() => setBmadPreview(undefined)}
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          preferences={preferences}
          tool={state?.tool}
          onChange={changePreferences}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {expanded && node?.type === "agent" && (
        <AgentTaskDialog
          node={node}
          locked={locked}
          onChange={(task) => update(node.id, { task })}
          onClose={() => setExpanded(false)}
        />
      )}
    </main>
  );
}

function AgentTaskDialog({
  node,
  locked,
  onChange,
  onClose,
}: {
  node: AgentNode;
  locked: boolean;
  onChange: (task: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="task-modal"
      aria-labelledby="task-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="task-modal-content">
        <header className="settings-heading">
          <h2 id="task-modal-title">{node.label}</h2>
          <button onClick={onClose}>Закрыть</button>
        </header>
        <textarea
          aria-label="Задача агенту"
          autoFocus={!locked}
          value={node.task}
          readOnly={locked}
          onInput={(event) => onChange(event.currentTarget.value)}
        />
      </div>
    </dialog>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
