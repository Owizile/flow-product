import { localize } from "./localization";
import { z } from "zod";
import { CodexModelOverrideSchema } from "./codex-models";
import { WorkflowGraphSchema, type WorkflowGraph } from "./workflow-graph";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const position = z.object({ x: z.number().finite(), y: z.number().finite() });
const common = { id, label: z.string().min(1).max(200), position };
export const AgentNodeSchema = z
  .object({
    ...common,
    type: z.literal("agent"),
    stageId: id,
    role: id,
    task: z.string().max(100000),
    codexModel: CodexModelOverrideSchema.optional(),
    allowDelegation: z.boolean().optional(),
    sprite: z.enum(["bot", "fox", "owl"]).default("bot"),
    iconPath: z.string().optional(),
  })
  .strict();
export const SkillNodeSchema = z
  .object({ ...common, type: z.literal("skill"), skillPath: z.string().min(1) })
  .strict();
export const WorkflowSchema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    name: z.string().min(1).max(200),
    methodologyId: z.string().min(1),
    task: z.string().max(100000),
    manualApproval: z.boolean(),
    nodes: z
      .array(z.discriminatedUnion("type", [AgentNodeSchema, SkillNodeSchema]))
      .max(200),
    edges: z
      .array(
        z
          .object({
            id,
            source: id,
            target: id,
            type: z.enum(["next", "uses-skill"]),
          })
          .strict(),
      )
      .max(400),
  })
  .strict();
export type Workflow = z.infer<typeof WorkflowSchema>;
export type AgentNode = z.infer<typeof AgentNodeSchema>;
export type FlowNode = Workflow["nodes"][number];
export const StageResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: id,
    nodeId: id,
    attemptId: id,
    stageId: id,
    outcome: z.enum(["completed", "blocked", "failed"]),
    summary: z.string().min(1),
    artifacts: z.array(
      z.object({ path: z.string().min(1), description: z.string() }).strict(),
    ),
    checks: z.array(
      z
        .object({
          requirementId: z.string().optional(),
          name: z.string().min(1),
          result: z.enum(["passed", "failed", "not_run"]),
          evidence: z.string().optional(),
        })
        .strict(),
    ),
    blockers: z.array(z.string()),
    handoff: z.string(),
  })
  .strict();
export type StageResult = z.infer<typeof StageResultSchema>;
export type NodeStatus =
  | "idle"
  | "queued"
  | "running"
  | "waiting_input"
  | "waiting_approval"
  | "validating"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled"
  | "interrupted";
export type RunStatus =
  | "created"
  | "running"
  | "waiting"
  | "completed"
  | "blocked"
  | "failed"
  | "cancelled"
  | "interrupted";
export interface Attempt {
  id: string;
  nodeId: string;
  stageId: string;
  status: NodeStatus;
  startedAt: number;
  endedAt?: number;
  observedMs: number;
  unknownTime: boolean;
  result?: StageResult;
  inheritedFrom?: string;
  error?: string;
  failurePhase?: "preparation" | "execution" | "validation" | "approval";
}
const RunExecutionSchema = z
  .object({
    tool: z.literal("codex"),
    requested: CodexModelOverrideSchema.nullable(),
  })
  .strict();
export type RunExecution = z.infer<typeof RunExecutionSchema>;

export interface Run {
  schemaVersion: 1;
  id: string;
  workflowId: string;
  snapshot: Workflow | WorkflowGraph;
  execution?: RunExecution;
  createdAt: number;
  status: RunStatus;
  attempts: Attempt[];
  revisionOf?: string;
  restartStage?: string;
  startStage?: string;
  staleStages?: string[];
  error?: string;
}
export interface FlowEvent {
  eventId: string;
  runId: string;
  nodeId: string;
  attemptId: string;
  at: number;
  kind:
    | "running"
    | "waiting_input"
    | "waiting_approval"
    | "message"
    | "tool"
    | "subagent"
    | "disconnected";
  message: string;
}
export const AttemptSchema: z.ZodType<Attempt> = z
  .object({
    id,
    nodeId: id,
    stageId: id,
    status: z.enum([
      "idle",
      "queued",
      "running",
      "waiting_input",
      "waiting_approval",
      "validating",
      "completed",
      "blocked",
      "failed",
      "cancelled",
      "interrupted",
    ]),
    startedAt: z.number(),
    endedAt: z.number().optional(),
    observedMs: z.number().nonnegative(),
    unknownTime: z.boolean(),
    result: StageResultSchema.optional(),
    inheritedFrom: id.optional(),
    error: z.string().optional(),
    failurePhase: z
      .enum(["preparation", "execution", "validation", "approval"])
      .optional(),
  })
  .strict();
export const RunSchema = z
  .object({
    schemaVersion: z.literal(1),
    id,
    workflowId: id,
    snapshot: z.lazy(() => z.union([WorkflowSchema, WorkflowGraphSchema])),
    execution: RunExecutionSchema.optional(),
    createdAt: z.number(),
    status: z.enum([
      "created",
      "running",
      "waiting",
      "completed",
      "blocked",
      "failed",
      "cancelled",
      "interrupted",
    ]),
    attempts: z.array(AttemptSchema),
    revisionOf: id.optional(),
    restartStage: id.optional(),
    startStage: id.optional(),
    staleStages: z.array(id).optional(),
    error: z.string().optional(),
  })
  .strict();
export const FlowEventSchema: z.ZodType<FlowEvent> = z
  .object({
    eventId: z.string().min(1),
    runId: id,
    nodeId: id,
    attemptId: id,
    at: z.number(),
    kind: z.enum([
      "running",
      "waiting_input",
      "waiting_approval",
      "message",
      "tool",
      "subagent",
      "disconnected",
    ]),
    message: z.string(),
  })
  .strict();
export interface StageDefinition {
  id: string;
  label: string;
  role: string;
  artifacts: string[];
  task: string;
}
export interface MethodologyDefinition {
  id: string;
  label: string;
  transitionHint: string;
  stages: readonly StageDefinition[];
  validate(workflow: Workflow): string[];
}

export const STAGES: readonly StageDefinition[] = [
  {
    id: "requirements",
    get label() { return localize("Requirements"); },
    role: "wf_requirements",
    artifacts: ["requirements.md", "acceptance-criteria.md", "assumptions.md"],
    get task() { return localize("Record the requirements, scope, assumptions and verifiable acceptance criteria."); },
  },
  {
    id: "architecture",
    get label() { return localize("Architecture"); },
    role: "wf_architecture",
    artifacts: [
      "architecture.md",
      "data-model.md",
      "implementation-plan.md",
      "test-plan.md",
    ],
    get task() { return localize("Design the components, data, contracts, implementation plan and verification plan."); },
  },
  {
    id: "implementation",
    get label() { return localize("Implementation"); },
    role: "wf_implementation",
    artifacts: ["implementation-report.md"],
    get task() { return localize("Implement the source code according to the accepted requirements and architecture. Build the project."); },
  },
  {
    id: "quality",
    get label() { return localize("Quality assurance"); },
    role: "wf_quality",
    artifacts: ["test-report.md", "defects.md", "traceability.md"],
    get task() { return localize("Verify the acceptance criteria, write and run meaningful tests, and prepare reports."); },
  },
  {
    id: "deployment",
    get label() { return localize("Deployment"); },
    role: "wf_deployment",
    artifacts: [
      "deployment-guide.md",
      "release-notes.md",
      "rollback-plan.md",
      "deployment-report.md",
    ],
    get task() { return localize("Prepare the deliverable, deploy it locally, run a smoke check, and record the actual results."); },
  },
  {
    id: "maintenance",
    get label() { return localize("Maintenance"); },
    role: "wf_maintenance",
    artifacts: [
      "maintenance-guide.md",
      "troubleshooting.md",
      "known-issues.md",
      "maintenance-report.md",
    ],
    get task() { return localize("Prepare the final maintenance package with diagnostics, updates, recovery steps and known issues."); },
  },
];

export const WaterfallMethodology: MethodologyDefinition = {
  id: "waterfall",
  label: "Waterfall",
  get transitionHint() { return localize("The next stage starts after the previous result has been verified."); },
  stages: STAGES,
  validate(w) {
    const errors: string[] = [];
    const agents = w.nodes.filter((n): n is AgentNode => n.type === "agent");
    if (agents.length !== STAGES.length)
      errors.push(localize("Waterfall requires exactly six agents."));
    for (const stage of STAGES) {
      const matching = agents.filter((n) => n.stageId === stage.id);
      if (matching.length !== 1 || matching[0]?.role !== stage.role)
        errors.push(
          localize("Stage “{0}”: exactly one {1} role is required.", stage.label, stage.role),
        );
    }
    const next = w.edges.filter((e) => e.type === "next");
    if (next.length !== STAGES.length - 1)
      errors.push(localize("Exactly five sequencing connections are required."));
    for (let i = 0; i < STAGES.length - 1; i++) {
      const source = agents.find((n) => n.stageId === STAGES[i].id)?.id;
      const target = agents.find((n) => n.stageId === STAGES[i + 1].id)?.id;
      if (
        next.filter((e) => e.source === source && e.target === target)
          .length !== 1
      )
        errors.push(
          localize("Invalid transition {0} → {1}.", STAGES[i].label, STAGES[i + 1].label),
        );
    }
    return errors;
  },
};
export const methodologies: Record<string, MethodologyDefinition> = {
  waterfall: WaterfallMethodology,
};
export function validateWorkflow(value: unknown, ready = true): string[] {
  const parsed = WorkflowSchema.safeParse(value);
  if (!parsed.success)
    return parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  const w = parsed.data;
  const errors: string[] = [];
  const method = methodologies[w.methodologyId];
  if (!method) return [localize("The methodology is unsupported.")];
  errors.push(...method.validate(w));
  if (new Set(w.nodes.map((n) => n.id)).size !== w.nodes.length)
    errors.push(localize("Node IDs must be unique."));
  if (new Set(w.edges.map((n) => n.id)).size !== w.edges.length)
    errors.push(localize("Edge IDs must be unique."));
  const pairs = new Set<string>();
  for (const edge of w.edges) {
    const s = w.nodes.find((n) => n.id === edge.source),
      t = w.nodes.find((n) => n.id === edge.target);
    const key = `${edge.type}:${edge.source}:${edge.target}`;
    if (pairs.has(key)) errors.push(localize("Duplicate connection."));
    pairs.add(key);
    if (!s || !t || s === t) errors.push(localize("Invalid connection {0}.", edge.id));
    else if (edge.type === "next" && (s.type !== "agent" || t.type !== "agent"))
      errors.push(localize("Sequencing connections can only connect agents."));
    else if (
      edge.type === "uses-skill" &&
      (s.type !== "skill" || t.type !== "agent")
    )
      errors.push(localize("Connect a skill to an agent: skill → agent."));
  }
  if (ready) {
    if (!w.task.trim()) errors.push(localize("Enter the overall task."));
    for (const n of w.nodes)
      if (n.type === "agent" && !n.task.trim())
        errors.push(localize("{0}: enter a task.", n.label));
  }
  return [...new Set(errors)];
}
export function createWorkflow(newId: () => string): Workflow {
  return {
    schemaVersion: 1,
    id: newId(),
    name: localize("New process"),
    methodologyId: "waterfall",
    task: "",
    manualApproval: false,
    nodes: STAGES.map((s, i) => ({
      id: s.id,
      type: "agent",
      stageId: s.id,
      role: s.role,
      label: s.label,
      task: s.task,
      sprite: "bot",
      position: { x: 40 + i * 350, y: 50 + i * 180 },
    })),
    edges: STAGES.slice(0, -1).map((s, i) => ({
      id: `next-${i}`,
      source: s.id,
      target: STAGES[i + 1].id,
      type: "next",
    })),
  };
}
export const labels: Record<string, string> = {
  get idle() { return localize("Idle"); },
  get queued() { return localize("Queued"); },
  get running() { return localize("Running"); },
  get waiting_input() { return localize("Input required"); },
  get waiting_approval() { return localize("Approval required"); },
  get validating() { return localize("Validating"); },
  get completed() { return localize("Accepted"); },
  get blocked() { return localize("Blocked"); },
  get failed() { return localize("Error"); },
  get cancelled() { return localize("Stopped"); },
  get interrupted() { return localize("Interrupted"); },
  get created() { return localize("Created"); },
  get waiting() { return localize("Waiting"); },
};

export const ResultJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "schemaVersion",
    "runId",
    "nodeId",
    "attemptId",
    "stageId",
    "outcome",
    "summary",
    "artifacts",
    "checks",
    "blockers",
    "handoff",
  ],
  properties: {
    schemaVersion: { type: "integer", enum: [1] },
    ...Object.fromEntries(
      ["runId", "nodeId", "attemptId", "stageId", "summary", "handoff"].map(
        (k) => [k, { type: "string" }],
      ),
    ),
    outcome: { type: "string", enum: ["completed", "blocked", "failed"] },
    blockers: { type: "array", items: { type: "string" } },
    artifacts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "description"],
        properties: {
          path: { type: "string" },
          description: { type: "string" },
        },
      },
    },
    checks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["requirementId", "name", "result", "evidence"],
        properties: {
          requirementId: { type: "string" },
          name: { type: "string" },
          result: { type: "string", enum: ["passed", "failed", "not_run"] },
          evidence: { type: "string" },
        },
      },
    },
  },
};
