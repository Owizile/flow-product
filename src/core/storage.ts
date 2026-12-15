import { localize } from "../shared/localization";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  WorkflowSchema,
  RunSchema,
  FlowEventSchema,
  type Workflow,
  type Run,
  type FlowEvent,
  type StageDefinition,
  type StageResult,
  type Attempt,
  StageResultSchema,
} from "../shared/model";
import {
  WorkflowGraphSchema,
  validateWorkflowGraph,
  type WorkflowGraph,
} from "../shared/workflow-graph";

const graphFolder = ".waterfall-flow/graphs";

function graphFile(id: string): string {
  return `${graphFolder}/${WorkflowGraphSchema.shape.id.parse(id)}.json`;
}

function requireGraph(value: unknown): WorkflowGraph {
  const result = validateWorkflowGraph(value);
  if (!result.valid)
    throw new Error(
      result.diagnostics.map(({ message }) => message).join("\n"),
    );
  return result.graph;
}

export async function inside(
  root: string,
  candidate: string,
  mustExist = true,
): Promise<string> {
  const rootReal = await fs.realpath(root);
  const absolute = path.resolve(root, candidate);
  const relative = path.relative(rootReal, absolute);
  if (
    relative.startsWith(".." + path.sep) ||
    relative === ".." ||
    path.isAbsolute(relative)
  )
    throw new Error(localize("The path is outside the workspace."));
  let real: string;
  try {
    real = await fs.realpath(absolute);
  } catch (error: any) {
    if (mustExist || error.code !== "ENOENT") throw error;
    // Resolve every existing ancestor to prevent writes through symlinks.
    let parent = path.dirname(absolute);
    while (true) {
      try {
        await inside(rootReal, parent);
        break;
      } catch (parentError: any) {
        if (parentError.code !== "ENOENT" || parent === path.dirname(parent))
          throw parentError;
        parent = path.dirname(parent);
      }
    }
    real = absolute;
  }
  const realRelative = path.relative(rootReal, real);
  if (
    realRelative.startsWith(".." + path.sep) ||
    realRelative === ".." ||
    path.isAbsolute(realRelative)
  )
    throw new Error(localize("The symbolic link points outside the workspace."));
  return real;
}

export class WorkspaceStore {
  constructor(readonly root: string) {}
  async atomic(relative: string, value: unknown): Promise<void> {
    const target = await inside(this.root, relative, false);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await inside(this.root, path.dirname(target));
    const temp = `${target}.${randomUUID()}.tmp`;
    await fs.writeFile(temp, JSON.stringify(value, null, 2), {
      encoding: "utf8",
      flag: "wx",
    });
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          await fs.rename(temp, target);
          break;
        } catch (error: any) {
          if (
            process.platform !== "win32" ||
            attempt >= 5 ||
            !["EPERM", "EACCES", "EBUSY"].includes(error.code)
          )
            throw error;
          await new Promise((resolve) =>
            setTimeout(resolve, 20 * (attempt + 1)),
          );
        }
      }
    } catch (error) {
      await fs.unlink(temp).catch(() => {});
      throw error;
    }
  }
  async saveWorkflow(value: unknown): Promise<Workflow> {
    const w = WorkflowSchema.parse(value);
    const existingPath = await inside(
      this.root,
      `.waterfall-flow/workflows/${w.id}.json`,
      false,
    );
    const existing = await fs.readFile(existingPath, "utf8").catch((e: any) => {
      if (e.code === "ENOENT") return undefined;
      throw e;
    });
    if (existing !== undefined) WorkflowSchema.parse(JSON.parse(existing));
    await this.atomic(`.waterfall-flow/workflows/${w.id}.json`, w);
    return w;
  }
  async readWorkflow(relative: string): Promise<Workflow> {
    return WorkflowSchema.parse(
      JSON.parse(await fs.readFile(await inside(this.root, relative), "utf8")),
    );
  }
  async workflows(): Promise<Workflow[]> {
    const folder = await inside(this.root, ".waterfall-flow/workflows", false);
    const names = await fs.readdir(folder).catch((e: any) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    const result: Workflow[] = [];
    for (const name of names.filter((n) => n.endsWith(".json")))
      result.push(await this.readWorkflow(`.waterfall-flow/workflows/${name}`));
    return result;
  }
  async saveGraph(value: unknown): Promise<WorkflowGraph> {
    const graph = requireGraph(value);
    await this.readGraph(graph.id).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    await this.atomic(graphFile(graph.id), graph);
    return graph;
  }
  async readGraph(id: string): Promise<WorkflowGraph> {
    const file = await inside(this.root, graphFile(id));
    const graph = requireGraph(JSON.parse(await fs.readFile(file, "utf8")));
    if (graph.id !== id)
      throw new Error(
        localize("Graph ID {0} does not match the filename {1}.json.", graph.id, id),
      );
    return graph;
  }
  async graphs(): Promise<Array<{ id: string; name: string }>> {
    const folder = await inside(this.root, graphFolder, false);
    const files = await fs
      .readdir(folder, { withFileTypes: true })
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
    const ids = files
      .filter((file) => file.isFile() && file.name.endsWith(".json"))
      .map((file) => file.name.slice(0, -5))
      .filter((id) => WorkflowGraphSchema.shape.id.safeParse(id).success);
    return Promise.all(
      ids.map(async (id) => {
        // Keep damaged files selectable so opening one can show its diagnostics.
        const name = await this.readGraph(id).then(
          (graph) => graph.name,
          () => id,
        );
        return { id, name };
      }),
    );
  }
  async saveRun(run: Run): Promise<void> {
    await this.atomic(`.waterfall-flow/runs/${run.id}/run.json`, run);
  }
  async snapshot(run: Run): Promise<void> {
    await this.atomic(
      `.waterfall-flow/runs/${run.id}/workflow.snapshot.json`,
      run.snapshot,
    );
  }
  async append(event: FlowEvent): Promise<void> {
    const target = await inside(
      this.root,
      `.waterfall-flow/runs/${event.runId}/events.jsonl`,
      false,
    );
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.appendFile(target, JSON.stringify(event) + "\n", "utf8");
  }
  async history(recover = false): Promise<Run[]> {
    const base = await inside(this.root, ".waterfall-flow/runs", false);
    const names = await fs.readdir(base).catch((e: any) => {
      if (e.code === "ENOENT") return [];
      throw e;
    });
    const runs: Run[] = [];
    for (const name of names.filter((n) => /^[A-Za-z0-9_-]+$/.test(n))) {
      const file = await inside(
        this.root,
        `.waterfall-flow/runs/${name}/run.json`,
      );
      const run = RunSchema.parse(JSON.parse(await fs.readFile(file, "utf8")));
      if (recover && ["created", "running", "waiting"].includes(run.status)) {
        run.status = "interrupted";
        run.error = localize("VS Code closed before the result could be confirmed.");
        for (const a of run.attempts)
          if (
            ![
              "completed",
              "blocked",
              "failed",
              "cancelled",
              "interrupted",
            ].includes(a.status)
          ) {
            a.status = "interrupted";
            a.unknownTime = true;
          }
        await this.saveRun(run);
      }
      runs.push(run);
    }
    return runs.sort((a, b) => b.createdAt - a.createdAt);
  }
  async events(runId: string): Promise<FlowEvent[]> {
    if (!/^[A-Za-z0-9_-]+$/.test(runId))
      throw new Error(localize("Invalid run ID."));
    const data = await fs
      .readFile(
        await inside(this.root, `.waterfall-flow/runs/${runId}/events.jsonl`),
        "utf8",
      )
      .catch((e: any) => {
        if (e.code === "ENOENT") return "";
        throw e;
      });
    return data
      .split("\n")
      .filter(Boolean)
      .map((line) => FlowEventSchema.parse(JSON.parse(line)));
  }
  attemptDir(run: Run, a: Attempt): string {
    return `.waterfall-flow/runs/${run.id}/stages/${a.stageId}/${a.id}`;
  }
  async prepareAttempt(run: Run, a: Attempt): Promise<string> {
    const dir = this.attemptDir(run, a) + "/artifacts";
    await fs.mkdir(await inside(this.root, dir, false), { recursive: true });
    return dir;
  }
  async acceptResult(
    value: unknown,
    run: Run,
    a: Attempt,
    stage: StageDefinition,
    dir: string,
  ): Promise<StageResult> {
    const result = StageResultSchema.parse(value);
    for (const [key, expected] of Object.entries({
      runId: run.id,
      nodeId: a.nodeId,
      attemptId: a.id,
      stageId: stage.id,
    }))
      if ((result as any)[key] !== expected)
        throw new Error(localize("The result does not match the current {0}.", key));
    if (result.outcome !== "completed") {
      await this.atomic(this.attemptDir(run, a) + "/result.json", result);
      return result;
    }
    if (
      result.blockers.length ||
      !result.checks.length ||
      result.checks.some((c) => c.result !== "passed" || !c.evidence?.trim())
    )
      throw new Error(
        localize("Gate: there are blockers or acceptance criteria without verified evidence."),
      );
    const expectedDir = await inside(this.root, dir);
    const found = new Set<string>();
    for (const artifact of result.artifacts) {
      if (path.isAbsolute(artifact.path))
        throw new Error(
          localize("Gate: artifact paths must be relative to the workspace."),
        );
      const real = await inside(this.root, artifact.path);
      const stat = await fs.stat(real);
      if (!stat.isFile() || stat.size === 0)
        throw new Error(localize("The artifact is empty or is not a file: {0}", artifact.path));
      if (path.dirname(real) === expectedDir) found.add(path.basename(real));
    }
    for (const file of stage.artifacts)
      if (!found.has(file))
        throw new Error(
          localize("Gate: required artifact {0} is missing from the attempt directory.", file),
        );
    await this.atomic(this.attemptDir(run, a) + "/result.json", result);
    return result;
  }
}
