import { localize } from "../shared/localization";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WorkflowPreset } from "../shared/messages";
import {
  validateWorkflowGraph,
  type WorkflowGraph,
} from "../shared/workflow-graph";

const presets = [
  { id: "linear", get description() { return localize("Two agents run in sequence."); } },
  {
    id: "branching",
    get description() { return localize("Two branches start after a shared preparation stage."); },
  },
  {
    id: "joining",
    get description() { return localize("The last agent combines results from two parallel stages."); },
  },
  {
    id: "independent",
    get description() { return localize("Two agents start independently and perform separate tasks."); },
  },
];

async function readPreset(
  extensionRoot: string,
  preset: (typeof presets)[number],
): Promise<WorkflowPreset> {
  const file = path.join(
    extensionRoot,
    "examples",
    "custom-graphs",
    `${preset.id}.flow.json`,
  );
  try {
    const result = validateWorkflowGraph(
      JSON.parse(await readFile(file, "utf8")),
    );
    if (!result.valid)
      throw new Error(
        result.diagnostics.map(({ message }) => message).join("\n"),
      );
    const graph = result.graph;
    const name = localize(graph.name);
    return {
      ...preset,
      name,
      graph: {
        ...graph,
        name,
        task: localize(graph.task),
        nodes: graph.nodes.map((node) =>
          node.type === "agent"
            ? {
                ...node,
                label: localize(node.label),
                role: localize(node.role),
                task: localize(node.task),
              }
            : { ...node, label: localize(node.label) },
        ),
      },
    };
  } catch (cause) {
    throw new Error(localize("Could not load built-in preset “{0}”.", preset.id), {
      cause,
    });
  }
}

export function readWorkflowPresets(
  extensionRoot: string,
): Promise<WorkflowPreset[]> {
  return Promise.all(
    presets.map((preset) => readPreset(extensionRoot, preset)),
  );
}

export async function createWorkflowFromPreset(
  extensionRoot: string,
  id: string,
): Promise<WorkflowGraph> {
  const preset = presets.find((preset) => preset.id === id);
  if (!preset) throw new Error(localize("Built-in preset not found."));
  const { graph } = await readPreset(extensionRoot, preset);
  return { ...graph, id: randomUUID() };
}
