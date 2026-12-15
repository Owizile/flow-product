import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WorkflowPreset } from "../shared/messages";
import {
  validateWorkflowGraph,
  type WorkflowGraph,
} from "../shared/workflow-graph";

const presets = [
  { id: "linear", description: "Два агента работают последовательно." },
  {
    id: "branching",
    description: "Две ветви начинают работу после общей подготовки.",
  },
  {
    id: "joining",
    description:
      "Последний агент собирает результаты двух параллельных этапов.",
  },
  {
    id: "independent",
    description: "Два агента стартуют независимо и выполняют отдельные задачи.",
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
    return { ...preset, name: result.graph.name, graph: result.graph };
  } catch (cause) {
    throw new Error(`Не удалось загрузить встроенный пресет «${preset.id}».`, {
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
  if (!preset) throw new Error("Встроенный пресет не найден.");
  const { graph } = await readPreset(extensionRoot, preset);
  return { ...graph, id: randomUUID() };
}
