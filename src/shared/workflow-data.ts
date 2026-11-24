import {
  graphFromWaterfall,
  validateWorkflowGraph,
  type GraphDiagnostic,
  type WorkflowGraph,
} from "./workflow-graph";

type GraphData<T> = T extends object
  ? { readonly [Key in keyof T]: GraphData<T[Key]> }
  : T;
type WorkflowModelGraph = GraphData<WorkflowGraph>;
type WorkflowModelNode = WorkflowModelGraph["nodes"][number];
type WorkflowModelEdge = WorkflowModelGraph["edges"][number];

export interface WorkflowGraphModel {
  readonly graph: WorkflowModelGraph;
  getNode(id: string): WorkflowModelNode | undefined;
  getDependencies(nodeId: string): readonly WorkflowModelEdge[];
  getDependents(nodeId: string): readonly WorkflowModelEdge[];
}

export type WorkflowGraphModelResult =
  | { valid: true; model: WorkflowGraphModel; diagnostics: [] }
  | { valid: false; diagnostics: GraphDiagnostic[] };

/** Creates the shared data model only after structural and integrity validation. */
export function createWorkflowGraphModel(
  value: unknown,
): WorkflowGraphModelResult {
  const result = validateWorkflowGraph(value);
  if (!result.valid) return result;
  return {
    valid: true,
    model: makeModel(result.graph),
    diagnostics: result.diagnostics,
  };
}

/** Projects a valid legacy workflow into the same read-only graph model. */
export function createWorkflowGraphModelFromWaterfall(
  value: unknown,
): WorkflowGraphModel {
  return makeModel(graphFromWaterfall(value));
}

function makeModel(graph: WorkflowGraph): WorkflowGraphModel {
  for (const node of graph.nodes) {
    if (node.position) Object.freeze(node.position);
    Object.freeze(node);
  }
  for (const edge of graph.edges) Object.freeze(edge);
  Object.freeze(graph.nodes);
  Object.freeze(graph.edges);
  Object.freeze(graph);

  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  return {
    graph,
    getNode: (id) => nodesById.get(id),
    getDependencies: (nodeId) =>
      graph.edges.filter(
        (edge) => edge.type === "depends-on" && edge.target === nodeId,
      ),
    getDependents: (nodeId) =>
      graph.edges.filter(
        (edge) => edge.type === "depends-on" && edge.source === nodeId,
      ),
  };
}
