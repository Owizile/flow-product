import { localization, localize } from "./localization";
import type { LanguagePreference } from "../shared/localization";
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
  type Connection,
  type NodeChange,
  type EdgeChange,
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
  type EditorCharacter,
  type EditorSession,
  type RuntimeTool,
  type WorkflowPreset,
} from "../shared/messages";
import { canvasEdge, nodeTypes, type CardNode } from "./CanvasCards";
import { CanvasControls, canvasFitViewOptions } from "./CanvasControls";
import { SettingsDialog } from "./SettingsDialog";
import { WorkflowPresetDialog } from "./WorkflowPresetDialog";
import { RunExecutionDetails } from "./RunExecutionDetails";
import {
  AgentCharacterPicker,
  AgentTaskDialog,
  AgentTaskPanel,
} from "./AgentInspector";
import {
  HeaderDivider,
  WorkspaceDivider,
  workspaceLayoutStyle,
} from "./WorkspaceDivider";
import { UI_FONT_FAMILIES } from "./font-families";
import { INTERFACE_FONT_SIZES } from "../shared/typography";
import {
  CustomGraphEditor,
  gridPosition,
  upgradeGridPositions,
} from "./CustomGraphEditor";
import {
  createCustomWorkflow,
  validateWorkflowGraph,
  validateWorkflowGraphForRun,
  WorkflowGraphSchema,
} from "../shared/workflow-graph";
import { BmadPreviewDialog } from "./BmadPreviewDialog";
import { BmadLibrary } from "./BmadLibrary";
import type {
  BmadLibraryAgent,
  BmadLibrarySkill,
  BmadPreviewResult,
  BmadSkillPreviewResult,
} from "../shared/bmad-preview";
import { FLOW_VERSION } from "../shared/version";
import type { CodexModelOverride } from "../shared/codex-models";
import type { CodexModelCatalog } from "./CodexModelSettings";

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
      customGraphDirty?: boolean;
      customCardLayout?: true;
      editorMode?: string;
    }
  | undefined;
const cachedMode =
  cachedEditor?.editorMode === "custom" ||
  cachedEditor?.editorMode === "waterfall"
    ? cachedEditor.editorMode
    : undefined;
const cachedCustomGraph = WorkflowGraphSchema.safeParse(
  cachedEditor?.customGraph,
);
const send = (type: string, data: Record<string, unknown> = {}) =>
  vscode.postMessage({ type, ...data });
type State = {
  workflow: Workflow;
  run?: Run;
  events: FlowEvent[];
  active: boolean;
  history: Run[];
  icons: Record<string, string>;
  characters: EditorCharacter[];
  bmadAgents: BmadLibraryAgent[];
  bmadLibraryIssue?: string;
  bmadSkills: BmadLibrarySkill[];
  bmadSkillLibraryIssue?: string;
  reduceMotion: boolean;
  tool?: RuntimeTool;
  executionProfile?: CodexModelOverride;
};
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
  const stateLoaded = useRef(false);
  const visiblePanels = preferences.panels ?? DEFAULT_PANEL_VISIBILITY;
  const [headerPreview, setHeaderPreview] = useState<boolean>();
  const compactHeader = headerPreview ?? preferences.compactHeader === true;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [language, setLanguage] = useState(localization.preference);
  const [languageSaving, setLanguageSaving] = useState(false);
  const [languageError, setLanguageError] = useState<string>();
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState<string>();
  const profileSaveRequest = useRef<string>();
  const [customGraph, setCustomGraph] = useState(() => {
    if (!cachedCustomGraph.success)
      return createCustomWorkflow(() => crypto.randomUUID());
    return cachedEditor?.customCardLayout
      ? cachedCustomGraph.data
      : upgradeGridPositions(cachedCustomGraph.data);
  });
  const [cleanCustomGraph, setCleanCustomGraph] = useState(() =>
    !cachedCustomGraph.success || cachedEditor?.customGraphDirty === false
      ? JSON.stringify(customGraph)
      : undefined,
  );
  const parsedCustomGraph = useMemo(
    () => WorkflowGraphSchema.safeParse(customGraph),
    [customGraph],
  );
  const customGraphDirty =
    !!customGraph &&
    (!parsedCustomGraph.success ||
      JSON.stringify(parsedCustomGraph.data) !== cleanCustomGraph);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const [presetCatalog, setPresetCatalog] = useState<{
    presets: WorkflowPreset[];
    error?: string;
  }>();
  const [creatingPreset, setCreatingPreset] = useState(false);
  const presetCreationPending = useRef(false);
  const [editorMode, setEditorMode] = useState<EditorSession["mode"]>(
    cachedMode ?? "custom",
  );
  const [customGraphRevision, setCustomGraphRevision] = useState(0);
  const skillRequest = useRef<{ id: string; nodeId?: string }>();
  const characterRequest = useRef<{
    id: string;
    graphId: string;
    nodeId: string;
  }>();
  const lastValidCustomGraph = useRef(customGraph);
  const custom = editorMode === "custom" ? customGraph : undefined;
  const [bmadPreview, setBmadPreview] = useState<
    | { type: "bmadPreview"; preview: BmadPreviewResult; requestId?: string }
    | {
        type: "bmadSkillPreview";
        preview: BmadSkillPreviewResult;
        requestId?: string;
      }
  >();
  const [state, setState] = useState<State>();
  const [codexModels, setCodexModels] = useState<CodexModelCatalog>("loading");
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
  const displayedRun = useRef<string>();
  const measured = useRef<Record<string, { width: number; height: number }>>(
    {},
  );
  useEffect(() => {
    const finishPresetCreation = () => {
      if (!presetCreationPending.current) return;
      presetCreationPending.current = false;
      setCreatingPreset(false);
      setPresetsOpen(false);
    };
    const receive = (e: MessageEvent) => {
      const parsed = HostMessageSchema.safeParse(e.data);
      if (!parsed.success) {
        setError(localize("The extension sent an invalid message."));
        return;
      }
      const message = parsed.data;
      if (message.type === "state") {
        if (!stateLoaded.current) {
          if (message.preferences)
            setPreferences(normalizePanelPreferences(message.preferences));
          const session = message.editorSession;
          if (!cachedMode && session) setEditorMode(session.mode);
          if (!cachedCustomGraph.success && session?.custom) {
            setCustomGraph(session.custom.graph);
            setCleanCustomGraph(
              session.custom.dirty
                ? undefined
                : JSON.stringify(session.custom.graph),
            );
          }
          stateLoaded.current = true;
        }
        setState(message);
        setWorkflow(message.workflow);
        const incomingRun = message.run;
        if (incomingRun?.snapshot.schemaVersion === 2) {
          if (displayedRun.current !== incomingRun.id) {
            skillRequest.current = undefined;
            characterRequest.current = undefined;
            setCustomGraph(incomingRun.snapshot);
            setCustomGraphRevision((revision) => revision + 1);
            setEditorMode("custom");
          }
        } else if (message.waterfallOpened || message.active) {
          setEditorMode("waterfall");
        }
        displayedRun.current = incomingRun?.id;
        setError("");
      } else if (message.type === "languagePreference") {
        setLanguage(message.language);
        setLanguageError(message.error);
        setLanguageSaving(false);
      } else if (message.type === "history") {
        setState((current) =>
          current ? { ...current, history: message.history } : current,
        );
      } else if (message.type === "graphPreview") {
        skillRequest.current = undefined;
        characterRequest.current = undefined;
        setCustomGraph(message.graph);
        setCleanCustomGraph(
          message.saved ? JSON.stringify(message.graph) : undefined,
        );
        setCustomGraphRevision((revision) => revision + 1);
        setEditorMode("custom");
        setError("");
        finishPresetCreation();
      } else if (message.type === "graphSaved") {
        setCleanCustomGraph(JSON.stringify(message.graph));
      } else if (message.type === "workflowPresets") {
        setPresetCatalog({ presets: message.presets, error: message.error });
        if (message.open) setPresetsOpen(true);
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
        finishPresetCreation();
        setError(message.diagnostics.join(" "));
      } else if (message.type === "graphCharacter") {
        const request = characterRequest.current;
        if (request?.id !== message.requestId) return;
        characterRequest.current = undefined;
        const character = message.character;
        setState((current) =>
          current &&
          !current.characters.some(({ path }) => path === character.path)
            ? { ...current, characters: [...current.characters, character] }
            : current,
        );
        setCustomGraph((graph) =>
          graph?.id === request.graphId
            ? {
                ...graph,
                nodes: graph.nodes.map((node) =>
                  node.type === "agent" && node.id === request.nodeId
                    ? { ...node, iconPath: character.path }
                    : node,
                ),
              }
            : graph,
        );
      } else if (
        message.type === "bmadPreview" ||
        message.type === "bmadSkillPreview"
      ) {
        setBmadPreview(message);
      } else if (message.type === "codexModels") {
        setCodexModels(message);
      } else if (
        message.type === "executionProfileSaved" ||
        message.type === "executionProfileSaveError"
      ) {
        if (profileSaveRequest.current !== message.requestId) return;
        profileSaveRequest.current = undefined;
        setProfileSaving(false);
        if (message.type === "executionProfileSaved") {
          setState((current) =>
            current
              ? { ...current, executionProfile: message.profile ?? undefined }
              : current,
          );
          setSettingsOpen(false);
        } else {
          setProfileSaveError(message.message);
        }
      } else {
        finishPresetCreation();
        setError(message.message);
      }
    };
    window.addEventListener("message", receive);
    send("ready");
    send("listCodexModels");
    return () => window.removeEventListener("message", receive);
  }, []);
  function saveExecutionProfile(profile?: CodexModelOverride) {
    if (profileSaveRequest.current) return;
    const requestId = crypto.randomUUID();
    profileSaveRequest.current = requestId;
    setProfileSaving(true);
    setProfileSaveError(undefined);
    send("saveExecutionProfile", { requestId, profile: profile ?? null });
  }

  function closeSettings() {
    if (profileSaveRequest.current) return;
    setProfileSaveError(undefined);
    setSettingsOpen(false);
  }

  function changeLanguage(preference: LanguagePreference) {
    setLanguageError(undefined);
    setLanguageSaving(true);
    send("setLanguage", { language: preference });
  }

  const active = !!state?.active;
  const currentRun = state?.run;
  const run = custom
    ? currentRun?.snapshot.schemaVersion === 2 &&
      currentRun.workflowId === custom.id
      ? currentRun
      : undefined
    : currentRun?.snapshot.schemaVersion === 1
      ? currentRun
      : undefined;
  const locked = active || (!custom && !!run);
  const loadPresets = () => {
    setPresetCatalog(undefined);
    send("listWorkflowPresets");
  };
  const createFromPreset = (presetId: string) => {
    if (active || presetCreationPending.current) return;
    presetCreationPending.current = true;
    setCreatingPreset(true);
    send("createFromWorkflowPreset", { presetId });
  };
  useEffect(() => {
    const siteStyle = document.documentElement.style;
    const presetSize = INTERFACE_FONT_SIZES[preferences.size];
    siteStyle.fontSize = `${preferences.fontSize ?? presetSize}px`;
    if (preferences.fontFamily)
      siteStyle.setProperty(
        "--flow-ui-font-family",
        UI_FONT_FAMILIES[preferences.fontFamily].css,
      );
    else siteStyle.removeProperty("--flow-ui-font-family");
    siteStyle.setProperty("--flow-interface-unit", `${presetSize}px`);
  }, [preferences.size, preferences.fontSize, preferences.fontFamily]);
  useEffect(() => {
    if (!state) return;
    if (parsedCustomGraph.success)
      lastValidCustomGraph.current = parsedCustomGraph.data;
    vscode.setState({
      workflow,
      preferences,
      customGraph: lastValidCustomGraph.current,
      customGraphDirty,
      customCardLayout: true,
      editorMode,
    });
  }, [
    workflow,
    preferences,
    parsedCustomGraph,
    customGraphDirty,
    editorMode,
    !!state,
  ]);
  useEffect(() => {
    if (!state) return;
    const session: EditorSession = {
      mode: editorMode,
      custom: { graph: lastValidCustomGraph.current, dirty: customGraphDirty },
    };
    send("editorSession", { session });
  }, [editorMode, parsedCustomGraph, customGraphDirty, !!state]);
  const changePreferences = (patch: Partial<typeof preferences>) => {
    const next = { ...preferences, ...patch };
    setPreferences(next);
    send("preferences", { preferences: next });
  };
  const resizeWorkspace = (
    panel: "libraryWidth" | "inspectorWidth" | "executionHeight",
    size?: number,
  ) => {
    const layout = { ...preferences.layout };
    if (size === undefined) delete layout[panel];
    else layout[panel] = size;
    changePreferences({
      layout: Object.keys(layout).length ? layout : undefined,
    });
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
  const customReadiness = useMemo(
    () => (custom ? validateWorkflowGraphForRun(custom) : undefined),
    [custom],
  );
  const runError = customReadiness
    ? customReadiness.diagnostics[0]?.message
    : errors[0];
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
            codexModels,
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
      codexModels,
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
        const skill = e.type === "uses-skill";
        const color =
          target?.failurePhase === "preparation"
            ? "#e09d88"
            : transferring
              ? "#6bafff"
              : complete
                ? "#6edcc4"
                : undefined;
        const edge = canvasEdge(e, skill, skill ? undefined : color);
        return {
          ...edge,
          animated: transferring && !state?.reduceMotion,
          label: skill
            ? edge.label
            : target?.failurePhase === "preparation"
              ? "!"
              : complete
                ? "✓"
                : undefined,
        };
      }),
    [workflow.edges, run, state?.reduceMotion],
  );
  const node = workflow.nodes.find((n) => n.id === selected);
  const attempt = run?.attempts.find((a) => a.nodeId === selected);
  const completed =
    run?.attempts.filter((a) => a.status === "completed").length || 0;
  const runSize = custom
    ? custom.nodes.filter(({ type }) => type === "agent").length
    : (method?.stages.length ?? 6);
  const executionEvents = run ? (state?.events ?? []) : [];
  const attemptName = (nodeId: string, stageId = nodeId) =>
    custom
      ? (custom.nodes.find(({ id }) => id === nodeId)?.label ?? nodeId)
      : (method?.stages.find(({ id }) => id === stageId)?.label ?? nodeId);
  const act = (type: string, extra: Record<string, unknown> = {}) => {
    window.clearTimeout(draftTimer.current);
    send(type, { workflow, ...extra });
  };
  const saveGraph = (type: "saveGraph" | "exportGraph") => {
    const result = validateWorkflowGraph(custom);
    if (result.valid) send(type, { graph: result.graph });
    setError(result.diagnostics.map(({ message }) => message).join(" "));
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
        <p>{localize("Opening Flow…")}</p>
      </main>
    );
  return (
    <main
      className={state.reduceMotion ? "reduce-motion" : ""}
      data-compact-header={compactHeader || undefined}
      style={workspaceLayoutStyle(preferences.layout)}
    >
      <div id="editor-header">
        <header className="app-header">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              f
            </span>
            <strong>flow</strong>
            <div className="method-control">
              <select
                className="toolbar-select"
                aria-label={localize("Workflow mode")}
                value={custom ? "custom" : "waterfall"}
                disabled={active}
                onChange={(event) => {
                  setError("");
                  setEditorMode(
                    event.currentTarget.value === "waterfall"
                      ? "waterfall"
                      : "custom",
                  );
                }}
              >
                <option value="custom">Custom</option>
                <option value="waterfall">Waterfall</option>
              </select>
            </div>
          </div>
          <div className="header-actions">
            <button
              aria-haspopup="dialog"
              onClick={() => setSettingsOpen(true)}
            >{localize("Settings")}</button>
          </div>
        </header>
        <div className="toolbar">
          <div className="workflow-title">
            <label htmlFor="workflow-name">{localize("Process")}</label>
            <textarea
              id="workflow-name"
              aria-label={localize("Process name")}
              value={(custom ?? workflow).name}
              title={(custom ?? workflow).name}
              rows={1}
              maxLength={200}
              disabled={locked}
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
            aria-label={localize("Process commands")}
          >
            <button onClick={() => send("new")} disabled={active}>{localize("New")}</button>
            <button onClick={() => send("open")} disabled={active}>{localize("Open")}</button>
            <button
              onClick={() => (custom ? saveGraph("saveGraph") : act("save"))}
              disabled={custom ? active : locked}
            >{localize("Save")}</button>
            {!custom && <button onClick={() => act("duplicate")}>{localize("Duplicate")}</button>}
            <button
              onClick={() => send("import")}
              disabled={active}
              title={localize("Open a Flow graph")}
            >{localize("Import")}</button>
            <button
              onClick={() =>
                custom ? saveGraph("exportGraph") : act("export")
              }
            >{localize("Export")}</button>
          </div>
          <div
            className="run-actions"
            role="group"
            aria-label={localize("Run controls")}
          >
            {!custom && (
              <select
                className="toolbar-select"
                aria-label={localize("Start from stage")}
                value={startStage}
                disabled={active}
                onChange={(e) => setStartStage(e.currentTarget.value)}
              >
                {method?.stages.map((stage) => (
                  <option key={stage.id} value={stage.id}>{localize("From stage:") + " "}{stage.label}
                  </option>
                ))}
              </select>
            )}
            {active ? (
              <button className="stop" onClick={() => send("stop")}>{localize("■ Stop")}</button>
            ) : (
              <button
                className="play"
                onClick={() => {
                  setError("");
                  if (customReadiness) {
                    if (customReadiness.valid)
                      send("playGraph", { graph: customReadiness.graph });
                    return;
                  }
                  if (run || startStage !== method?.stages[0].id)
                    send("startFrom", {
                      workflow,
                      stageId: startStage,
                      ...(run ? { runId: run.id } : {}),
                    });
                  else act("play");
                }}
                disabled={Boolean(runError)}
                title={runError || localize("Start Codex subagents")}
              >{localize("▶ Run")}</button>
            )}
          </div>
        </div>
        <div className="brief" hidden={!visiblePanels.brief || compactHeader}>
          <label htmlFor="project-task">{localize("Overall task")}</label>
          <textarea
            id="project-task"
            rows={2}
            maxLength={100000}
            disabled={locked}
            value={(custom ?? workflow).task}
            placeholder={localize("For example, build a local task-list CLI with JSON storage…")}
            onInput={(e) => {
              const task = e.currentTarget.value;
              if (custom) setCustomGraph({ ...custom, task });
              else setWorkflow((w) => ({ ...w, task }));
            }}
          />
          <label className="approval-toggle">
            <input
              type="checkbox"
              checked={(custom ?? workflow).manualApproval}
              disabled={locked}
              onChange={(e) => {
                const manualApproval = e.target.checked;
                if (custom) setCustomGraph({ ...custom, manualApproval });
                else setWorkflow({ ...workflow, manualApproval });
              }}
            />{" "}{localize("Review agent results manually")}</label>
        </div>
      </div>
      <HeaderDivider
        compact={compactHeader}
        onPreview={setHeaderPreview}
        onResize={(compact) =>
          changePreferences({ compactHeader: compact || undefined })
        }
      />
      {(error || (!custom && errors.length > 0)) && (
        <div className="issues" role="alert">
          <span>{error || errors[0]}</span>
          {!custom && errors.length > 1 && (
            <details>
              <summary>{localize("More") + " "}{errors.length - 1}</summary>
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
            <button className="quiet" onClick={() => setError("")}>{localize("Dismiss message")}</button>
          )}
        </div>
      )}
      <section
        className="workspace"
        data-library={visiblePanels.library || undefined}
        data-inspector={visiblePanels.inspector || undefined}
        data-execution={visiblePanels.execution || undefined}
      >
        {custom ? (
          <>
            <aside
              className="library"
              id="workspace-library"
              aria-label={localize("Library")}
              hidden={!visiblePanels.library}
            >
              <BmadLibrary
                agents={state.bmadAgents}
                issue={state.bmadLibraryIssue}
                disabled={active || custom.nodes.length >= 200}
                onImport={() => send("importBmadAgent")}
                importDisabled={active}
                onAdd={(agent) =>
                  setCustomGraph((graph) =>
                    graph && graph.nodes.length < 200
                      ? {
                          ...graph,
                          nodes: [
                            ...graph.nodes,
                            {
                              id: crypto.randomUUID(),
                              type: "agent",
                              label: agent.name,
                              role: agent.role,
                              task: "",
                              bmadAgentId: agent.id,
                              sprite: "bot",
                              position: gridPosition(graph.nodes.length),
                            },
                          ],
                        }
                      : graph,
                  )
                }
              />
              <section className="library-skills" aria-label={localize("BMAD skills")}>
                <h3 className="panel-title">{localize("BMAD skills")}</h3>
                <button
                  type="button"
                  disabled={active}
                  onClick={() => send("importBmadSkill")}
                >{localize("Import to library")}</button>
                {state.bmadSkills.length > 0 && (
                  <ul className="bmad-library-skills">
                    {state.bmadSkills.map(({ id, name }) => (
                      <li key={id}>{name}</li>
                    ))}
                  </ul>
                )}
              </section>
            </aside>
            <CustomGraphEditor
              key={`${custom.id}:${customGraphRevision}`}
              graph={custom}
              characters={state.characters}
              reduceMotion={state.reduceMotion}
              bmadAgents={state.bmadAgents}
              inspectorHidden={!visiblePanels.inspector}
              bmadSkills={state.bmadSkills}
              bmadSkillLibraryIssue={state.bmadSkillLibraryIssue}
              attempts={run?.attempts}
              locked={active}
              codexModels={codexModels}
              onChange={setCustomGraph}
              onImportBmadSkill={() => send("importBmadSkill")}
              onImportCharacter={(nodeId) => {
                const id = crypto.randomUUID();
                characterRequest.current = { id, graphId: custom.id, nodeId };
                send("pickGraphCharacter", { requestId: id });
              }}
              onPickSkill={(nodeId) => {
                const id = crypto.randomUUID();
                skillRequest.current = { id, nodeId };
                setError("");
                send("pickGraphSkill", { requestId: id });
              }}
            />
          </>
        ) : (
          <>
            <aside
              className="library"
              id="workspace-library"
              aria-label={localize("Library")}
              hidden={!visiblePanels.library}
            >
              <h2 className="panel-title">{localize("Project team")}</h2>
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
                <h3 className="panel-title">{localize("Skills")}</h3>
                <button
                  className="sample-skill"
                  disabled={locked}
                  onClick={() => act("sampleSkill")}
                  title={localize("Add the sample skill to the canvas")}
                >{localize("Calculator testing")}</button>
                <button
                  className="add-skill"
                  disabled={locked}
                  onClick={() => act("skill")}
                >{localize("Add skill")}</button>
              </div>
              <BmadLibrary
                agents={state.bmadAgents}
                issue={state.bmadLibraryIssue}
                disabled
                onImport={() => send("importBmadAgent")}
                importDisabled={active}
              />
              <div className="library-bottom">
                <span>{localize("Local workspace")}</span>
                <small>Codex App Server</small>
              </div>
            </aside>
            <div className="canvas-shell">
              <ReactFlow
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
                fitViewOptions={canvasFitViewOptions}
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
                <CanvasControls
                  selectedId={node?.id}
                  reduceMotion={state.reduceMotion}
                />
              </ReactFlow>
            </div>
            <aside
              className="inspector"
              id="workspace-inspector"
              aria-label={localize("Agent properties")}
              hidden={!visiblePanels.inspector}
            >
              <div className="section-label">{localize("Selected node")}</div>
              {node ? (
                <>
                  <h2>{node.label}</h2>
                  <span className="mono dim">
                    {node.type === "agent" ? node.role : "SKILL.md"}
                  </span>
                  {node.type === "agent" ? (
                    <>
                      <AgentCharacterPicker
                        node={node}
                        characters={state.characters}
                        locked={locked}
                        onChange={(appearance) => update(node.id, appearance)}
                        onImport={() => act("icon", { nodeId: node.id })}
                      />
                      <AgentTaskPanel
                        task={node.task}
                        onOpen={() => setExpanded(true)}
                      />
                      <button
                        className="wide"
                        onClick={() => act("preview", { nodeId: node.id })}
                      >{localize("Preview prompt")}</button>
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
                          />{" "}{localize("Allow the agent to create subagents")}</label>
                        <p className="muted">{localize("When disabled, Flow tells the agent to avoid further delegation. The harness can still start multiple agents for the current stage.")}</p>
                      </div>
                      <div className="inspector-group">
                        <h3 className="panel-title">{localize("Skills")}</h3>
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
                        ) && <p className="muted">{localize("None attached yet")}</p>}
                      </div>
                      {attempt && (
                        <div className="attempt-summary">
                          <span className={`status-tag ${attempt.status}`}>
                            {labels[attempt.status]}
                          </span>
                          <p>{localize("Observed duration:")}{" "}
                            {elapsed(attempt.observedMs)} ≈
                          </p>
                          <small>{localize("Exact active time is unavailable.")}{attempt.inheritedFrom
                              ? localize(" Input from an earlier revision.")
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
                      <p className="muted">{localize("A skill provides instructions and cannot run as a separate process.")}</p>
                    </div>
                  )}
                </>
              ) : (
                <p className="muted">{localize("Select a card on the canvas.")}</p>
              )}
            </aside>
          </>
        )}
        {visiblePanels.library && (
          <WorkspaceDivider panel="libraryWidth" onResize={resizeWorkspace} />
        )}
        {visiblePanels.inspector && (
          <WorkspaceDivider panel="inspectorWidth" onResize={resizeWorkspace} />
        )}
        {visiblePanels.execution && (
          <WorkspaceDivider
            panel="executionHeight"
            onResize={resizeWorkspace}
          />
        )}
        <section
          className="execution"
          id="workspace-execution"
          aria-label={localize("Execution panel")}
          hidden={!visiblePanels.execution}
        >
          <div className="execution-heading">
            <div className="tabs" role="group" aria-label={localize("Execution sections")}>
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
                    ? localize("Activity")
                    : t === "results"
                      ? localize("Results")
                      : localize("History")}
                </button>
              ))}
            </div>
            <div className="run-summary">
              <span className={active ? "live-dot" : "rest-dot"} />
              {run ? labels[run.status] : localize("Ready to run")}
              <span className="mono">
                {completed} / {runSize}
              </span>
              <div className="progress-track">
                <i
                  style={{
                    width: `${runSize ? (completed / runSize) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
          </div>
          <div id="execution-content" className="execution-content">
            {tab === "activity" ? (
              executionEvents.length ? (
                <div className="event-list">
                  {executionEvents.slice(-80).map((e) => (
                    <div className="event" key={`${e.attemptId}:${e.eventId}`}>
                      <time>{new Date(e.at).toLocaleTimeString(localization.locale)}</time>
                      <span className="event-stage">
                        {attemptName(e.nodeId)}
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
                      {run?.error || localize("Run progress will appear here")}
                    </strong>
                    <p>{localize("Run the process to see stage events.")}</p>
                  </div>
                </div>
              )
            ) : tab === "results" ? (
              <div className="results-list">
                {run && <RunExecutionDetails run={run} />}
                {run?.attempts.map((a) => (
                  <div className="result-row" key={a.id}>
                    <div>
                      <strong>{attemptName(a.nodeId, a.stageId)}</strong>
                      <small>
                        {labels[a.status]} ·{" "}
                        {a.result?.summary || a.error || localize("Waiting for result")}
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
                    {!active && !custom && (
                      <button
                        onClick={() =>
                          send("retry", { runId: run!.id, stageId: a.stageId })
                        }
                      >{localize("Retry from here")}</button>
                    )}
                  </div>
                ))}
                {!run && (
                  <p className="muted">{localize("Results will appear after a run.")}</p>
                )}
              </div>
            ) : (
              <div className="history-list">
                {state.history.map((r) => (
                  <button
                    key={r.id}
                    disabled={active}
                    aria-current={currentRun?.id === r.id}
                    onClick={() => {
                      displayedRun.current = undefined;
                      send("selectRun", { runId: r.id });
                    }}
                  >
                    <span>{r.snapshot.name}</span>
                    <small>
                      {new Date(r.createdAt).toLocaleString(localization.locale)} ·{" "}
                      {labels[r.status]}
                      {r.revisionOf ? localize(" · revision") : ""}
                    </small>
                  </button>
                ))}
                {!state.history.length && (
                  <p className="muted">{localize("No saved runs yet.")}</p>
                )}
                {currentRun && <RunExecutionDetails run={currentRun} />}
              </div>
            )}
          </div>
        </section>
      </section>
      <footer className="statusbar">
        <span>
          <span className="live-dot" /> FLOW{" "}
          <span className="dim"> / {custom ? "Custom" : "Waterfall"}</span>
        </span>
        <span>
          {custom
            ? localize("Custom editor")
            : locked
              ? localize("Run snapshot · create a copy to edit")
              : localize("Editor")}{" "}
          · {(custom ?? workflow).nodes.length}{" " + localize("nodes ·")}{" "}
          {(custom ?? workflow).edges.length}{" " + localize("connections")}</span>
        <button
          type="button"
          className="workspace-reset"
          aria-pressed={visiblePanels.inspector}
          aria-controls="workspace-inspector"
          onClick={() =>
            changePreferences({
              panels: { ...visiblePanels, inspector: !visiblePanels.inspector },
            })
          }
        >{localize("Inspector")}</button>
        {(preferences.layout ||
          preferences.compactHeader ||
          Object.values(visiblePanels).some((visible) => !visible)) && (
          <button
            type="button"
            className="workspace-reset"
            onClick={() =>
              changePreferences({
                layout: undefined,
                compactHeader: undefined,
                panels: { ...DEFAULT_PANEL_VISIBILITY },
              })
            }
          >{localize("Reset layout")}</button>
        )}
        <span>
          v{FLOW_VERSION}
          {__FLOW_BUILD_CHANNEL__ === "develop" && " (Develop)"}
        </span>
      </footer>
      {bmadPreview && (
        <BmadPreviewDialog
          key={bmadPreview.requestId ?? "bmad-preview"}
          {...(bmadPreview.type === "bmadPreview"
            ? { kind: "agent", preview: bmadPreview.preview }
            : { kind: "skill", preview: bmadPreview.preview })}
          onClose={() => {
            if (bmadPreview.requestId)
              send(
                bmadPreview.type === "bmadPreview"
                  ? "cancelBmadImport"
                  : "cancelBmadSkillImport",
                { requestId: bmadPreview.requestId },
              );
            setBmadPreview(undefined);
          }}
          onImport={
            bmadPreview.requestId
              ? (replaceId) => {
                  send(
                    bmadPreview.type === "bmadPreview"
                      ? "confirmBmadImport"
                      : "confirmBmadSkillImport",
                    { requestId: bmadPreview.requestId, replaceId },
                  );
                  setBmadPreview(undefined);
                }
              : undefined
          }
        />
      )}
      {settingsOpen && (
        <SettingsDialog
          preferences={preferences}
          language={language}
          languageSaving={languageSaving}
          languageError={languageError}
          onLanguageChange={changeLanguage}
          tool={state?.tool}
          executionProfile={state?.executionProfile}
          profileReady={!!state}
          profileSaving={profileSaving}
          profileSaveError={profileSaveError}
          catalog={codexModels}
          onChange={changePreferences}
          onClose={closeSettings}
          onSaveProfile={saveExecutionProfile}
          onRetryCatalog={() => {
            setCodexModels("loading");
            send("listCodexModels");
          }}
        />
      )}
      {presetsOpen && (
        <WorkflowPresetDialog
          catalog={presetCatalog}
          replacesDraft={customGraphDirty}
          creating={creatingPreset}
          disabled={active}
          onCreate={createFromPreset}
          onRetry={loadPresets}
          onClose={() => setPresetsOpen(false)}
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

createRoot(document.getElementById("root")!).render(<App />);
