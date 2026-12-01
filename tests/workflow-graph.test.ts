import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  createWorkflow,
  validateWorkflow,
  WorkflowSchema,
} from "../src/shared/model";
import {
  createWorkflowGraphModel,
  createWorkflowGraphModelFromWaterfall,
} from "../src/shared/workflow-data";
import {
  graphFromWaterfall,
  validateWorkflowGraph,
  validateWorkflowGraphForRun,
  WorkflowGraphSchema,
  type GraphDiagnosticCode,
  type WorkflowGraph,
} from "../src/shared/workflow-graph";

function example(name = "linear"): WorkflowGraph {
  return JSON.parse(
    readFileSync(
      path.resolve("examples/custom-graphs", `${name}.flow.json`),
      "utf8",
    ),
  );
}

function diagnostics(value: unknown, code: GraphDiagnosticCode) {
  const result = validateWorkflowGraph(value);
  assert.equal(result.valid, false);
  const matching = result.diagnostics.filter((item) => item.code === code);
  assert.ok(matching.length, `Expected diagnostic ${code}`);
  return matching;
}

test("graph examples: line, branch, join and independent nodes are valid without Waterfall", () => {
  for (const name of ["linear", "branching", "joining", "independent"]) {
    const graph = example(name);
    const result = validateWorkflowGraph(graph);
    assert.equal(result.valid, true, JSON.stringify(result.diagnostics));
    assert.equal(graph.schemaVersion, 2);
    assert.ok(
      !graph.name.includes("?"),
      "example text must retain its UTF-8 content",
    );
    assert.ok(graph.nodes.length < 6);
    assert.ok(graph.nodes.every((node) => !("stageId" in node)));
  }
});

test("custom roles, methodology labels and disconnected agent groups have no fixed stage rules", () => {
  const graph = example("independent");
  graph.methodologyId = "my-team-process";
  for (const node of graph.nodes) {
    if (node.type === "agent") node.role = "Исследователь: UX / продукт";
  }
  assert.equal(validateWorkflowGraph(graph).valid, true);
  graph.nodes = [];
  assert.equal(
    validateWorkflowGraph(graph).valid,
    true,
    "empty draft is structurally valid",
  );
});

test("Custom can run arbitrary roles even with the legacy methodology label", () => {
  const graph = example("independent");
  graph.methodologyId = "waterfall";
  for (const node of graph.nodes) {
    if (node.type === "agent") node.role = "Исследователь: UX / продукт";
  }
  assert.equal(validateWorkflowGraphForRun(graph).valid, true);

  const legacy = createWorkflow(() => "waterfall");
  legacy.nodes.pop();
  assert.ok(
    validateWorkflow(legacy, false).includes(
      "Нужно ровно шесть агентов Waterfall.",
    ),
  );
});

test("Custom readiness blocks empty runs and missing tasks without preventing draft validation", () => {
  const graph = example();
  graph.task = " ";
  const first = graph.nodes[0];
  assert.equal(first.type, "agent");
  first.task = "\n";

  assert.equal(validateWorkflowGraph(graph).valid, true);
  const result = validateWorkflowGraphForRun(graph);
  assert.equal(result.valid, false);
  assert.deepEqual(
    result.diagnostics.map(({ code }) => code),
    ["missing-project-task", "missing-agent-task"],
  );
  assert.deepEqual(result.diagnostics[1].nodeIds, [first.id]);
  assert.ok(result.diagnostics[1].message.includes(first.label));

  graph.nodes = [];
  graph.edges = [];
  const empty = validateWorkflowGraphForRun(graph);
  assert.equal(empty.valid, false);
  assert.equal(empty.diagnostics[0].code, "empty-agent-list");
});

test("Custom readiness preserves integrity diagnostics for broken graphs", () => {
  const graph = example();
  graph.edges.push({
    id: "return-path",
    source: graph.edges[0].target,
    target: graph.edges[0].source,
    type: "depends-on",
  });
  assert.deepEqual(
    validateWorkflowGraphForRun(graph),
    validateWorkflowGraph(graph),
  );
  assert.ok(
    validateWorkflowGraphForRun(graph).diagnostics.some(
      ({ code }) => code === "cycle",
    ),
  );
});

test("duplicate node IDs identify the ambiguous node", () => {
  const graph = example();
  graph.nodes.push(structuredClone(graph.nodes[0]));
  assert.deepEqual(diagnostics(graph, "duplicate-node-id")[0].nodeIds, [
    "research",
  ]);
});

test("duplicate edge IDs and repeated dependencies report the affected edges", () => {
  const graph = example();
  graph.edges.push({
    ...graph.edges[0],
    source: "deliver",
    target: "research",
  });
  assert.deepEqual(diagnostics(graph, "duplicate-edge-id")[0].edgeIds, [
    "research-deliver",
  ]);
  graph.edges[1] = { ...graph.edges[0], id: "same-dependency" };
  assert.deepEqual(diagnostics(graph, "duplicate-edge")[0].edgeIds, [
    "research-deliver",
    "same-dependency",
  ]);
});

test("missing endpoints and self references include stable node and edge identifiers", () => {
  const graph = example();
  graph.edges[0].source = "missing-source";
  graph.edges[0].target = "missing-target";
  assert.deepEqual(diagnostics(graph, "missing-node")[0], {
    code: "missing-node",
    message:
      "Связь «research-deliver» ссылается на отсутствующие узлы: missing-source, missing-target.",
    nodeIds: ["missing-source", "missing-target"],
    edgeIds: ["research-deliver"],
  });
  graph.edges[0].source = graph.edges[0].target = "research";
  assert.deepEqual(diagnostics(graph, "self-edge")[0].nodeIds, ["research"]);
  assert.equal(
    validateWorkflowGraph(graph).diagnostics.some(
      (item) => item.code === "cycle",
    ),
    false,
    "self references have their own diagnostic",
  );
});

test("cycles report their component and edges without blaming downstream nodes", () => {
  const graph = example("joining");
  graph.edges = [
    { id: "left-right", source: "left", target: "right", type: "depends-on" },
    { id: "right-left", source: "right", target: "left", type: "depends-on" },
    { id: "right-merge", source: "right", target: "merge", type: "depends-on" },
  ];
  const [cycle] = diagnostics(graph, "cycle");
  assert.deepEqual(new Set(cycle.nodeIds), new Set(["left", "right"]));
  assert.deepEqual(
    new Set(cycle.edgeIds),
    new Set(["left-right", "right-left"]),
  );
  assert.ok(cycle.message.includes("left-right"));
  assert.ok(!cycle.nodeIds.includes("merge"));
});

test("separate cycles in disconnected components are both diagnosed", () => {
  const graph = example("branching");
  graph.nodes.push({ ...graph.nodes[0], id: "fourth" });
  graph.edges = [
    { id: "a", source: "start", target: "left", type: "depends-on" },
    { id: "b", source: "left", target: "start", type: "depends-on" },
    { id: "c", source: "right", target: "fourth", type: "depends-on" },
    { id: "d", source: "fourth", target: "right", type: "depends-on" },
  ];
  assert.equal(diagnostics(graph, "cycle").length, 2);
});

test("skills attach to agents but cannot act as execution dependencies", () => {
  const graph = example();
  graph.nodes.push({
    id: "guide",
    type: "skill",
    label: "Руководство",
    skillPath: "skills/guide/SKILL.md",
  });
  graph.edges.push({
    id: "guide-use",
    source: "guide",
    target: "deliver",
    type: "uses-skill",
  });
  assert.equal(validateWorkflowGraph(graph).valid, true);
  graph.edges[1].type = "depends-on";
  assert.deepEqual(diagnostics(graph, "invalid-edge-type")[0].edgeIds, [
    "guide-use",
  ]);
  graph.edges[1] = {
    id: "backwards-skill",
    source: "deliver",
    target: "guide",
    type: "uses-skill",
  };
  assert.equal(
    diagnostics(graph, "invalid-edge-type")[0].code,
    "invalid-edge-type",
  );
});

test("unknown versions, corrupt fields and unsafe size limits fail structural parsing", () => {
  const graph = example();
  assert.equal(
    WorkflowGraphSchema.safeParse({ ...graph, schemaVersion: 3 }).success,
    false,
  );
  assert.equal(
    WorkflowGraphSchema.safeParse({ ...graph, extraField: "ignored?" }).success,
    false,
  );
  const damaged = { ...graph, nodes: [{ ...graph.nodes[0], role: "  " }] };
  const [issue] = diagnostics(damaged, "schema-invalid");
  assert.deepEqual(issue.path, ["nodes", 0, "role"]);
  assert.deepEqual(issue.nodeIds, ["research"]);
  assert.match(issue.message, /Узел №1.*research.*role/);
  const [invalidVersion] = diagnostics(
    { ...graph, schemaVersion: 3 },
    "schema-invalid",
  );
  assert.match(invalidVersion.message, /ожидается версия 2/);
  assert.equal(
    WorkflowGraphSchema.safeParse({
      ...graph,
      nodes: Array(201).fill(graph.nodes[0]),
    }).success,
    false,
  );
  assert.equal(
    WorkflowGraphSchema.safeParse({
      ...graph,
      edges: Array(401).fill(graph.edges[0]),
    }).success,
    false,
  );
  assert.ok(diagnostics(null, "schema-invalid")[0].message);
});

test("Waterfall conversion preserves IDs, role data, settings and skill links without mutating the source", () => {
  const legacy = createWorkflow(() => "existing-workflow");
  legacy.name = "  Прежнее имя процесса  ";
  legacy.nodes[0].label = "  Исходная подпись  ";
  legacy.task = "Проверить совместимость";
  legacy.manualApproval = true;
  legacy.nodes.push({
    id: "skill",
    type: "skill",
    label: "Навык",
    position: { x: 5, y: 10 },
    skillPath: "resources/skills/test-calculator/SKILL.md",
  });
  legacy.edges.push({
    id: "skill-use",
    source: "skill",
    target: "implementation",
    type: "uses-skill",
  });
  const original = structuredClone(legacy);
  const graph = graphFromWaterfall(legacy);
  assert.equal(graph.schemaVersion, 2);
  assert.equal(graph.id, legacy.id);
  assert.equal(graph.name, legacy.name);
  assert.equal(graph.methodologyId, "waterfall");
  assert.equal(graph.task, legacy.task);
  assert.equal(graph.manualApproval, true);
  assert.deepEqual(graph.nodes, legacy.nodes);
  assert.deepEqual(
    graph.edges.map((edge) => [edge.id, edge.source, edge.target]),
    legacy.edges.map((edge) => [edge.id, edge.source, edge.target]),
  );
  assert.ok(
    graph.edges.filter((edge) => edge.type === "depends-on").length === 5,
  );
  assert.equal(graph.edges.at(-1)?.type, "uses-skill");
  graph.nodes[0].position!.x = 999;
  assert.deepEqual(legacy, original);
  assert.equal(
    WorkflowSchema.safeParse(graph).success,
    false,
    "v2 is not silently accepted by old storage",
  );
});

test("Waterfall conversion refuses malformed or mismatched legacy input", () => {
  const legacy = createWorkflow(() => "existing-workflow");
  assert.throws(
    () => graphFromWaterfall({ ...legacy, methodologyId: "custom" }),
    /Waterfall/,
  );
  legacy.edges[0].target = "missing";
  assert.throws(() => graphFromWaterfall(legacy));
  assert.throws(() => graphFromWaterfall({ schemaVersion: 1 }));
});

test("workflow data model exposes custom nodes and directed dependencies", () => {
  const graph = example("branching");
  graph.nodes.push({
    id: "guide",
    type: "skill",
    label: "Руководство",
    skillPath: "skills/guide/SKILL.md",
  });
  graph.edges.push({
    id: "guide-use",
    source: "guide",
    target: "left",
    type: "uses-skill",
  });
  const result = createWorkflowGraphModel(graph);
  assert.equal(result.valid, true);
  const { model } = result;
  assert.equal(model.getNode("start"), model.graph.nodes[0]);
  const left = model.getNode("left");
  assert.equal(left?.type, "agent");
  assert.equal(left.role, "UX специалист");
  assert.equal(model.getNode("unknown"), undefined);
  assert.deepEqual(
    model.getDependencies("left").map((edge) => edge.id),
    ["start-left"],
  );
  assert.deepEqual(
    model.getDependents("start").map((edge) => edge.target),
    ["left", "right"],
  );
  assert.deepEqual(model.getDependents("guide"), []);
  assert.equal(model.graph.edges.at(-1)?.type, "uses-skill");
  graph.nodes[0].id = "changed";
  graph.edges[0].target = "changed";
  assert.equal(model.getNode("start")?.id, "start");
  assert.equal(model.getDependencies("left")[0]?.source, "start");
});

test("workflow data model refuses invalid graphs without discarding diagnostics", () => {
  const graph = example("branching");
  graph.edges[1].target = "missing";
  const expected = validateWorkflowGraph(graph);
  assert.equal(expected.valid, false);
  const result = createWorkflowGraphModel(graph);
  assert.deepEqual(result, expected);
  assert.equal("model" in result, false);
});

test("legacy Waterfall data uses the same model and dependency accessors", () => {
  const legacy = createWorkflow(() => "previous-workflow");
  const snapshot = structuredClone(legacy);
  const model = createWorkflowGraphModelFromWaterfall(legacy);
  assert.equal(model.graph.schemaVersion, 2);
  assert.equal(model.graph.id, legacy.id);
  assert.deepEqual(model.graph.nodes, legacy.nodes);
  for (const { id, source, target } of legacy.edges) {
    assert.deepEqual(model.getDependencies(target), [
      { id, source, target, type: "depends-on" },
    ]);
  }
  assert.deepEqual(legacy, snapshot);
});
