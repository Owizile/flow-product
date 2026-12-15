import { localize } from "./localization";
import { z } from "zod";
import { WorkflowSchema, validateWorkflow } from "./model";
import { CodexModelOverrideSchema } from "./codex-models";
import {
  BmadLibraryAgentSchema,
  BmadLibrarySkillSchema,
  MAX_ASSIGNED_BMAD_SKILLS,
} from "./bmad-preview";

/** A separate format: existing version-1 storage and execution are unchanged. */
export const WORKFLOW_GRAPH_VERSION = 2 as const;

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const label = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) => value.trim().length > 0,
    () => ({ message: localize("The value must not be empty.") }),
  );
const position = z
  .object({ x: z.number().finite(), y: z.number().finite() })
  .strict();
const common = {
  id: identifier,
  label,
  position: position.optional(),
};

export const GraphAgentNodeSchema = z
  .object({
    ...common,
    type: z.literal("agent"),
    role: label,
    task: z.string().max(100000),
    bmadAgentId: BmadLibraryAgentSchema.shape.id.optional(),
    codexModel: CodexModelOverrideSchema.optional(),
    bmadSkillIds: z
      .array(BmadLibrarySkillSchema.shape.id)
      .max(MAX_ASSIGNED_BMAD_SKILLS)
      .refine(
        (ids) => new Set(ids).size === ids.length,
        () => ({ message: localize("BMAD skills must be unique.") }),
      )
      .optional(),
    // Retained as an optional migration hint, never an execution order or role rule.
    stageId: identifier.optional(),
    allowDelegation: z.boolean().optional(),
    sprite: z.enum(["bot", "fox", "owl"]).default("bot"),
    iconPath: z.string().optional(),
  })
  .strict();

export const GraphSkillNodeSchema = z
  .object({ ...common, type: z.literal("skill"), skillPath: z.string().min(1) })
  .strict();

export const GraphEdgeSchema = z
  .object({
    id: identifier,
    source: identifier,
    target: identifier,
    // source must finish before target; uses-skill is a resource attachment.
    type: z.enum(["depends-on", "uses-skill"]),
  })
  .strict();

/** Structural parsing only. Call validateWorkflowGraph for graph integrity too. */
export const WorkflowGraphSchema = z
  .object({
    schemaVersion: z.literal(WORKFLOW_GRAPH_VERSION),
    id: identifier,
    name: label,
    methodologyId: label.optional(),
    task: z.string().max(100000),
    manualApproval: z.boolean(),
    nodes: z
      .array(
        z.discriminatedUnion("type", [
          GraphAgentNodeSchema,
          GraphSkillNodeSchema,
        ]),
      )
      .max(200),
    edges: z.array(GraphEdgeSchema).max(400),
  })
  .strict();

export type WorkflowGraph = z.infer<typeof WorkflowGraphSchema>;
export type GraphNode = WorkflowGraph["nodes"][number];
export type GraphAgentNode = z.infer<typeof GraphAgentNodeSchema>;
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export function createCustomWorkflow(newId: () => string): WorkflowGraph {
  return {
    schemaVersion: WORKFLOW_GRAPH_VERSION,
    id: newId(),
    name: localize("Custom process"),
    task: "",
    manualApproval: false,
    nodes: [],
    edges: [],
  };
}

export type GraphDiagnosticCode =
  | "schema-invalid"
  | "duplicate-node-id"
  | "duplicate-edge-id"
  | "missing-node"
  | "self-edge"
  | "invalid-edge-type"
  | "duplicate-edge"
  | "cycle"
  | "empty-agent-list"
  | "missing-project-task"
  | "missing-agent-task";

export interface GraphDiagnostic {
  code: GraphDiagnosticCode;
  message: string;
  nodeIds: string[];
  edgeIds: string[];
  path?: Array<string | number>;
}

export type GraphValidation =
  | { valid: true; graph: WorkflowGraph; diagnostics: [] }
  | { valid: false; diagnostics: GraphDiagnostic[] };

/** No methodology registry, filesystem access, scheduler or fixed stage count. */
export function validateWorkflowGraph(value: unknown): GraphValidation {
  const parsed = WorkflowGraphSchema.safeParse(value);
  if (!parsed.success) {
    return {
      valid: false,
      diagnostics: parsed.error.issues.map((issue) =>
        schemaDiagnostic(value, issue),
      ),
    };
  }

  const graph = parsed.data;
  const diagnostics: GraphDiagnostic[] = [];
  const nodes = new Map<string, GraphNode>();
  const edgeIds = new Set<string>();
  const pairs = new Map<string, string>();
  const dependencies: GraphEdge[] = [];

  for (const [index, node] of graph.nodes.entries()) {
    if (nodes.has(node.id)) {
      diagnostics.push({
        code: "duplicate-node-id",
        message: localize("Node #{0} (“{1}”): ID “{2}” is already used by another node.", index + 1, node.label, node.id),
        nodeIds: [node.id],
        edgeIds: [],
        path: ["nodes", index, "id"],
      });
    } else nodes.set(node.id, node);
  }

  for (const [index, edge] of graph.edges.entries()) {
    if (edgeIds.has(edge.id)) {
      diagnostics.push({
        code: "duplicate-edge-id",
        message: localize("Edge #{0}: ID “{1}” is already used by another edge.", index + 1, edge.id),
        nodeIds: [edge.source, edge.target],
        edgeIds: [edge.id],
        path: ["edges", index, "id"],
      });
    }
    edgeIds.add(edge.id);

    const pair = JSON.stringify([edge.type, edge.source, edge.target]);
    const previous = pairs.get(pair);
    if (previous !== undefined) {
      diagnostics.push({
        code: "duplicate-edge",
        message: localize("Edges “{0}” and “{1}” duplicate {2} → {3}.", previous, edge.id, edge.source, edge.target),
        nodeIds: [edge.source, edge.target],
        edgeIds: [previous, edge.id],
      });
    } else pairs.set(pair, edge.id);

    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    const missing = [edge.source, edge.target].filter((id) => !nodes.has(id));
    if (missing.length) {
      diagnostics.push({
        code: "missing-node",
        message: localize("Edge “{0}” references missing nodes: {1}.", edge.id, [...new Set(missing)].join(", ")),
        nodeIds: [...new Set(missing)],
        edgeIds: [edge.id],
      });
    }
    if (edge.source === edge.target) {
      diagnostics.push({
        code: "self-edge",
        message: localize("Edge “{0}” connects node “{1}” to itself.", edge.id, edge.source),
        nodeIds: [edge.source],
        edgeIds: [edge.id],
      });
    }
    if (!source || !target || source.id === target.id) continue;

    const validTypes =
      edge.type === "depends-on"
        ? source.type === "agent" && target.type === "agent"
        : source.type === "skill" && target.type === "agent";
    if (!validTypes) {
      diagnostics.push({
        code: "invalid-edge-type",
        message: localize("Edge “{0}”: {1}.", edge.id, edge.type === "depends-on" ? localize("a dependency can only connect agents") : localize("attach a skill in the skill → agent direction")),
        nodeIds: [source.id, target.id],
        edgeIds: [edge.id],
      });
    } else if (edge.type === "depends-on") dependencies.push(edge);
  }

  diagnostics.push(...findCycles(nodes, dependencies));
  return diagnostics.length
    ? { valid: false, diagnostics }
    : { valid: true, graph, diagnostics: [] };
}

/** Drafts can be saved before tasks are written or agents are added. */
export function validateWorkflowGraphForRun(value: unknown): GraphValidation {
  const result = validateWorkflowGraph(value);
  if (!result.valid) return result;

  const diagnostics: GraphDiagnostic[] = [];
  const agents = result.graph.nodes.filter(
    (node): node is GraphAgentNode => node.type === "agent",
  );
  if (!agents.length)
    diagnostics.push({
      code: "empty-agent-list",
      message: localize("Add at least one agent to run the process."),
      nodeIds: [],
      edgeIds: [],
      path: ["nodes"],
    });
  if (!result.graph.task.trim())
    diagnostics.push({
      code: "missing-project-task",
      message: localize("Enter the overall task."),
      nodeIds: [],
      edgeIds: [],
      path: ["task"],
    });
  for (const agent of agents)
    if (!agent.task.trim())
      diagnostics.push({
        code: "missing-agent-task",
        message: localize("Agent “{0}” ({1}): enter a task.", agent.label, agent.id),
        nodeIds: [agent.id],
        edgeIds: [],
      });

  return diagnostics.length ? { valid: false, diagnostics } : result;
}

function schemaDiagnostic(value: unknown, issue: z.ZodIssue): GraphDiagnostic {
  const [collection, index] = issue.path;
  const isEntity =
    (collection === "nodes" || collection === "edges") &&
    typeof index === "number";
  const entities =
    isEntity && value && typeof value === "object" && collection in value
      ? (value as Record<string, unknown>)[collection]
      : undefined;
  const entity: unknown =
    Array.isArray(entities) && typeof index === "number"
      ? entities[index]
      : undefined;
  const entityId = identifier.safeParse(
    entity && typeof entity === "object" && "id" in entity
      ? entity.id
      : undefined,
  );
  const id = entityId.success ? entityId.data : undefined;
  const location = isEntity
    ? localize("{0} #{1}", collection === "nodes" ? localize("Node") : localize("Edge"), index + 1) +
      (id ? localize(" (“{0}”)", id) : "")
    : localize("Custom graph");
  const field = (isEntity ? issue.path.slice(2) : issue.path).join(".");
  const detail =
    field === "schemaVersion"
      ? localize("expected version {0}.", WORKFLOW_GRAPH_VERSION)
      : issue.message;

  return {
    code: "schema-invalid",
    message: `${location}${field ? localize(", field “{0}”", field) : ""}: ${detail}`,
    nodeIds: id && collection === "nodes" ? [id] : [],
    edgeIds: id && collection === "edges" ? [id] : [],
    path: issue.path,
  };
}

/** Strongly connected components identify actual cycles, not their downstream nodes. */
function findCycles(
  nodes: Map<string, GraphNode>,
  edges: GraphEdge[],
): GraphDiagnostic[] {
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const targets = outgoing.get(edge.source) ?? [];
    targets.push(edge.target);
    outgoing.set(edge.source, targets);
  }
  let index = 0;
  const indices = new Map<string, number>();
  const lowLinks = new Map<string, number>();
  const stack: string[] = [];
  const active = new Set<string>();
  const diagnostics: GraphDiagnostic[] = [];

  const visit = (id: string) => {
    const ownIndex = index++;
    indices.set(id, ownIndex);
    lowLinks.set(id, ownIndex);
    stack.push(id);
    active.add(id);
    for (const target of outgoing.get(id) ?? []) {
      if (!indices.has(target)) {
        visit(target);
        lowLinks.set(id, Math.min(lowLinks.get(id)!, lowLinks.get(target)!));
      } else if (active.has(target)) {
        lowLinks.set(id, Math.min(lowLinks.get(id)!, indices.get(target)!));
      }
    }
    if (lowLinks.get(id) !== indices.get(id)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      active.delete(member);
      component.push(member);
    } while (member !== id);
    if (component.length < 2) return;
    const members = new Set(component);
    const cycleEdges = edges.filter(
      (edge) => members.has(edge.source) && members.has(edge.target),
    );
    diagnostics.push({
      code: "cycle",
      message: localize("Cycle between nodes {0}. Check edges {1}.", component.join(", "), cycleEdges.map((edge) => edge.id).join(", ")),
      nodeIds: component,
      edgeIds: cycleEdges.map((edge) => edge.id),
    });
  };

  for (const [id, node] of nodes) {
    if (node.type === "agent" && !indices.has(id)) visit(id);
  }
  return diagnostics;
}

/** Pure, opt-in conversion for documenting and checking the legacy mapping. */
export function graphFromWaterfall(value: unknown): WorkflowGraph {
  const workflow = WorkflowSchema.parse(value);
  if (workflow.methodologyId !== "waterfall") {
    throw new Error(localize("A version 1 Waterfall process is expected."));
  }
  const errors = validateWorkflow(workflow, false);
  if (errors.length) throw new Error(errors.join("\n"));
  const result = validateWorkflowGraph({
    ...workflow,
    schemaVersion: WORKFLOW_GRAPH_VERSION,
    nodes: workflow.nodes.map((node) => ({
      ...node,
      position: { ...node.position },
    })),
    edges: workflow.edges.map((edge) => ({
      ...edge,
      type: edge.type === "next" ? "depends-on" : "uses-skill",
    })),
  });
  if (!result.valid) {
    throw new Error(
      result.diagnostics.map((diagnostic) => diagnostic.message).join("\n"),
    );
  }
  return result.graph;
}
