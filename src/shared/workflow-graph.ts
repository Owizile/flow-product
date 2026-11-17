import { z } from "zod";
import { WorkflowSchema, validateWorkflow } from "./model";

/** A separate format: existing version-1 storage and execution are unchanged. */
export const WORKFLOW_GRAPH_VERSION = 2 as const;

const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const label = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) => value.trim().length > 0,
    "Значение не должно быть пустым.",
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

export type GraphDiagnosticCode =
  | "schema-invalid"
  | "duplicate-node-id"
  | "duplicate-edge-id"
  | "missing-node"
  | "self-edge"
  | "invalid-edge-type"
  | "duplicate-edge"
  | "cycle";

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
      diagnostics: parsed.error.issues.map((issue) => ({
        code: "schema-invalid",
        message: `${issue.path.join(".") || "graph"}: ${issue.message}`,
        nodeIds: [],
        edgeIds: [],
        path: issue.path,
      })),
    };
  }

  const graph = parsed.data;
  const diagnostics: GraphDiagnostic[] = [];
  const nodes = new Map<string, GraphNode>();
  const edgeIds = new Set<string>();
  const pairs = new Map<string, string>();
  const dependencies: GraphEdge[] = [];

  for (const node of graph.nodes) {
    if (nodes.has(node.id)) {
      diagnostics.push({
        code: "duplicate-node-id",
        message: `ID узла «${node.id}» повторяется.`,
        nodeIds: [node.id],
        edgeIds: [],
      });
    } else nodes.set(node.id, node);
  }

  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) {
      diagnostics.push({
        code: "duplicate-edge-id",
        message: `ID связи «${edge.id}» повторяется.`,
        nodeIds: [edge.source, edge.target],
        edgeIds: [edge.id],
      });
    }
    edgeIds.add(edge.id);

    const pair = JSON.stringify([edge.type, edge.source, edge.target]);
    const previous = pairs.get(pair);
    if (previous !== undefined) {
      diagnostics.push({
        code: "duplicate-edge",
        message: `Связи «${previous}» и «${edge.id}» повторяют ${edge.source} → ${edge.target}.`,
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
        message: `Связь «${edge.id}» ссылается на отсутствующие узлы: ${[...new Set(missing)].join(", ")}.`,
        nodeIds: [...new Set(missing)],
        edgeIds: [edge.id],
      });
    }
    if (edge.source === edge.target) {
      diagnostics.push({
        code: "self-edge",
        message: `Связь «${edge.id}» соединяет узел «${edge.source}» с самим собой.`,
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
        message: `Связь «${edge.id}»: ${edge.type === "depends-on" ? "зависимость соединяет только агентов" : "навык присоединяется в направлении навык → агент"}.`,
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
      message: `Цикл между узлами ${component.join(", ")}; связи: ${cycleEdges.map((edge) => edge.id).join(", ")}.`,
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
    throw new Error("Ожидается процесс Waterfall версии 1.");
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
