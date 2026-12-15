import { localize } from "../shared/localization";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as TOML from "@iarna/toml";
import {
  type AgentNode,
  type Workflow,
  type Run,
  type RunExecution,
  type Attempt,
  type FlowEvent,
  type StageResult,
  type StageDefinition,
  type MethodologyDefinition,
  methodologies,
  validateWorkflow,
  WorkflowSchema,
} from "../shared/model";
import {
  validateWorkflowGraphForRun,
  type GraphAgentNode,
  type WorkflowGraph,
} from "../shared/workflow-graph";
import type { ToolAdapter, ToolExecutionError } from "../shared/tool-adapter";
import { WorkspaceStore, inside } from "./storage";
import { compilePrompt } from "./prompt";
import { BmadAgentLibrary } from "./bmad-library";
import {
  CODEX_DEFAULT_PROVIDER,
  CodexModelOverrideSchema,
  type CodexModelOverride,
} from "../shared/codex-models";
import { codexCatalogError } from "./codex-executable";
import { executionProfileIssue } from "../shared/execution-profile";
import { BmadSkillLibrary } from "./bmad-skill-library";
import type { BmadLibrarySkill } from "../shared/bmad-preview";

class StageExecutionError extends Error {
  constructor(
    readonly code: ToolExecutionError["code"],
    message: string,
  ) {
    super(message);
  }
}

export async function loadRole(root: string, role: string): Promise<string> {
  if (!/^[a-z][a-z0-9_-]{0,99}$/.test(role))
    throw new Error(localize("Invalid role."));
  const text = await fs.readFile(
    await inside(root, `.codex/agents/${role}.toml`),
    "utf8",
  );
  const conf = TOML.parse(text);
  if (
    conf.name !== role ||
    typeof conf.description !== "string" ||
    typeof conf.developer_instructions !== "string"
  )
    throw new Error(localize("Invalid configuration in {0}.", role));
  return conf.developer_instructions;
}
export async function readSkill(
  root: string,
  skill: { label: string; skillPath: string },
) {
  const file = path.resolve(root, skill.skillPath);
  if (path.basename(file) !== "SKILL.md")
    throw new Error(localize("{0}: select SKILL.md.", skill.label));
  const content = await fs.readFile(file, "utf8");
  const frontmatter = /^---\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(content);
  const header = frontmatter?.index === 0 ? frontmatter[1] : "";
  const name = /^name:[ \t]*["']?([^\r\n"']+)/m.exec(header)?.[1]?.trim();
  if (!name || !/^description:[ \t]*\S/m.test(header))
    throw new Error(
      localize("{0}: SKILL.md must contain name and description in its front matter.", skill.label),
    );
  return { name, path: file };
}

export async function loadSkills(
  root: string,
  w: Workflow | WorkflowGraph,
  nodeId?: string,
): Promise<Array<{ name: string; path: string }>> {
  const selected = nodeId
    ? w.nodes.filter(
        (n) =>
          n.type === "skill" &&
          w.edges.some(
            (e) =>
              e.type === "uses-skill" &&
              e.source === n.id &&
              e.target === nodeId,
          ),
      )
    : w.nodes.filter((n) => n.type === "skill");
  const result: Array<{ name: string; path: string }> = [];
  for (const skill of selected) {
    if (skill.type !== "skill") continue;
    result.push(await readSkill(root, skill));
  }
  return result;
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function loadGraphRole(
  root: string,
  node: GraphAgentNode,
): Promise<string> {
  if (/^[a-z][a-z0-9_-]{0,99}$/.test(node.role)) {
    try {
      return await loadRole(root, node.role);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return `Work in the user-selected role ${JSON.stringify(node.role)}. Complete the current node task using the accepted predecessor results.`;
}

const terminalAttempt = new Set<Attempt["status"]>([
  "completed",
  "failed",
  "blocked",
  "cancelled",
  "interrupted",
]);

function requestedExecution(profile?: CodexModelOverride): RunExecution {
  return {
    tool: "codex",
    requested: profile ? CodexModelOverrideSchema.parse(profile) : null,
  };
}

export class RunOrchestrator {
  current?: Run;
  private abort?: AbortController;
  private queue: Promise<void> = Promise.resolve();
  private seen = new Set<string>();
  private runningSince = new Map<string, number>();
  onChange: (run: Run, event?: FlowEvent) => void = () => {};
  constructor(
    readonly store: WorkspaceStore,
    readonly adapter: ToolAdapter,
    readonly approve: (
      message: string,
      signal: AbortSignal,
    ) => Promise<boolean> = async () => true,
    readonly methodFor: (w: Workflow) => MethodologyDefinition = (w) =>
      methodologies[w.methodologyId],
  ) {}
  get active(): boolean {
    return !!this.abort;
  }
  stop(): void {
    this.abort?.abort();
  }
  private update(run: Run, event?: FlowEvent): Promise<void> {
    const snapshot = structuredClone(run);
    this.queue = this.queue.then(async () => {
      if (event) await this.store.append(event);
      await this.store.saveRun(snapshot);
      this.onChange(snapshot, event);
    });
    // The run observes storage errors when it waits for the queue.
    void this.queue.catch(() => {});
    return this.queue;
  }
  private closeInterval(at: number, attempt: Attempt): void {
    const start = this.runningSince.get(attempt.id);
    if (start === undefined) return;
    attempt.observedMs += Math.max(0, at - start);
    this.runningSince.delete(attempt.id);
  }
  private updateActiveStatus(run: Run): void {
    const active = run.attempts.filter(
      ({ status }) => !terminalAttempt.has(status),
    );
    run.status =
      active.length &&
      active.every(
        ({ status }) =>
          status === "waiting_input" || status === "waiting_approval",
      )
        ? "waiting"
        : "running";
  }
  private event(run: Run, event: FlowEvent, attempt: Attempt): void {
    const key = `${attempt.id}:${event.eventId}`;
    if (
      run !== this.current ||
      event.runId !== run.id ||
      event.attemptId !== attempt.id ||
      event.nodeId !== attempt.nodeId ||
      !this.abort ||
      this.seen.has(key) ||
      terminalAttempt.has(attempt.status) ||
      attempt.status === "validating"
    )
      return;
    this.seen.add(key);
    switch (event.kind) {
      case "running":
        this.closeInterval(event.at, attempt);
        attempt.status = "running";
        this.runningSince.set(attempt.id, event.at);
        break;
      case "disconnected":
        this.closeInterval(event.at, attempt);
        attempt.unknownTime = true;
        break;
      case "waiting_input":
      case "waiting_approval":
        this.closeInterval(event.at, attempt);
        attempt.status = event.kind;
        break;
    }
    this.updateActiveStatus(run);
    void this.update(run, event);
  }
  private async runSession(
    run: Run,
    execute: (signal: AbortSignal) => Promise<void>,
  ): Promise<Run> {
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.queue = Promise.resolve();
    this.seen.clear();
    this.runningSince.clear();
    this.current = run;
    try {
      await execute(signal);
    } catch (error) {
      run.status = "failed";
      run.error = errorMessage(error);
    } finally {
      try {
        await this.queue.catch((error: unknown) => {
          run.status = "failed";
          run.error = localize("Could not write the log: {0}", errorMessage(error));
        });
        await this.store.saveRun(run);
        this.onChange(structuredClone(run));
      } finally {
        this.abort = undefined;
      }
    }
    return structuredClone(run);
  }
  private async validateExecutionModels(
    run: Run,
    nodes: readonly (AgentNode | GraphAgentNode)[],
    signal: AbortSignal,
  ): Promise<void> {
    if (!this.adapter.listModels || signal.aborted) return;
    const selections = nodes.flatMap(({ codexModel, label }) =>
      codexModel
        ? [
            {
              model: codexModel,
              context: localize("Agent “{0}”", label),
              source: localize("Choose an available option on the agent card."),
            },
          ]
        : [],
    );
    if (run.execution?.requested)
      selections.unshift({
        model: run.execution.requested,
        context: localize("Execution profile"),
        source: run.revisionOf
          ? localize("Create a new run with an updated profile in Settings → Execution.")
          : localize("Open Settings → Execution and choose an available option."),
      });
    if (!selections.length) return;

    const catalog = await this.adapter.listModels().catch((error: unknown) => {
      if (signal.aborted) return [];
      throw new Error(
        localize("{0} Open Settings → Execution and try loading the models again.", codexCatalogError(error)),
      );
    });
    if (signal.aborted) return;
    for (const { model, context, source } of selections) {
      const issue = executionProfileIssue(model, catalog);
      if (issue) throw new Error(`${context}: ${issue} ${source}`);
    }
  }
  private async executeNode(
    run: Run,
    node: AgentNode | GraphAgentNode,
    stage: StageDefinition,
    signal: AbortSignal,
    inputs: StageResult[],
    instructions: () => Promise<string>,
    priorArtifactDirs: string[] = [],
    bmadSkills: BmadLibrarySkill[] = [],
  ): Promise<Attempt> {
    const attempt: Attempt = {
      id: randomUUID(),
      nodeId: node.id,
      stageId: stage.id,
      status: "queued",
      startedAt: Date.now(),
      observedMs: 0,
      unknownTime: true,
    };
    run.attempts.push(attempt);
    this.updateActiveStatus(run);
    let phase: Attempt["failurePhase"] = "preparation";
    try {
      await this.update(run);
      const dir = await this.store.prepareAttempt(run, attempt);
      const roleInstructions = await instructions();
      const skills = await loadSkills(this.store.root, run.snapshot, node.id);
      if (signal.aborted) {
        attempt.status = "cancelled";
        return attempt;
      }
      const prompt = compilePrompt(
        run.snapshot,
        node,
        stage,
        run,
        attempt,
        dir,
        inputs,
        roleInstructions,
        priorArtifactDirs,
        bmadSkills,
      );
      phase = "execution";
      const codexModel = node.codexModel ?? run.execution?.requested;
      const outcome = await this.adapter.execute(
        {
          runId: run.id,
          nodeId: node.id,
          attemptId: attempt.id,
          prompt,
          skills,
          ...(codexModel && {
            model: { ...codexModel, providerId: CODEX_DEFAULT_PROVIDER },
          }),
        },
        { emit: (event) => this.event(run, event, attempt), signal },
      );
      await this.queue;
      this.closeInterval(Date.now(), attempt);
      if (outcome.status === "cancelled") {
        attempt.status = "cancelled";
        return attempt;
      }
      if (signal.aborted)
        throw new StageExecutionError(
          "transport_interrupted",
          localize("Stop was requested, but the runtime did not confirm the result."),
        );
      if (outcome.status === "failed")
        throw new StageExecutionError(
          outcome.error.code,
          outcome.error.message,
        );
      if (!outcome.sawSubagent && outcome.result.outcome === "completed")
        throw new Error(localize("No confirmed event from an actual subagent."));

      phase = "validation";
      attempt.status = "validating";
      this.updateActiveStatus(run);
      await this.update(run);
      const result = await this.store.acceptResult(
        outcome.result,
        run,
        attempt,
        stage,
        dir,
      );
      attempt.result = result;
      if (result.outcome !== "completed") {
        attempt.status = result.outcome;
        return attempt;
      }
      if (run.snapshot.manualApproval) {
        phase = "approval";
        attempt.status = "waiting_approval";
        this.updateActiveStatus(run);
        await this.update(run);
        const accepted = await this.approve(
          localize("Approve stage “{0}”?\n{1}", stage.label, result.summary),
          signal,
        );
        if (signal.aborted || !accepted) {
          attempt.status = signal.aborted ? "cancelled" : "blocked";
          return attempt;
        }
      }
      attempt.status = "completed";
    } catch (error) {
      this.closeInterval(Date.now(), attempt);
      attempt.status =
        error instanceof StageExecutionError &&
        error.code === "transport_interrupted"
          ? "interrupted"
          : "failed";
      attempt.failurePhase = phase;
      attempt.error = errorMessage(error);
    } finally {
      attempt.endedAt = Date.now();
      this.updateActiveStatus(run);
      await this.update(run);
    }
    return attempt;
  }

  async start(
    value: unknown,
    previous?: Run,
    restartStage?: string,
    startFromStage = false,
    profile?: CodexModelOverride,
  ): Promise<Run> {
    if (this.active) throw new Error(localize("A workflow is already running in this workspace."));
    const errors = validateWorkflow(value);
    if (errors.length) throw new Error(errors.join("\n"));
    const workflow = WorkflowSchema.parse(structuredClone(value));
    const method = this.methodFor(workflow);
    const restartIndex = restartStage
      ? method.stages.findIndex((s) => s.id === restartStage)
      : 0;
    if (restartIndex < 0 || (restartStage && !previous && !startFromStage))
      throw new Error(localize("Invalid restart point."));
    if (
      previous &&
      JSON.stringify(workflow) !== JSON.stringify(previous.snapshot)
    )
      throw new Error(
        localize("A retry uses the original snapshot. Create a new run to apply changes."),
      );

    const execution = previous
      ? structuredClone(previous.execution)
      : requestedExecution(profile);
    const run: Run = {
      schemaVersion: 1,
      id: randomUUID(),
      workflowId: workflow.id,
      snapshot: workflow,
      ...(execution && { execution }),
      createdAt: Date.now(),
      status: "created",
      attempts: [],
      ...(startFromStage ? { startStage: method.stages[restartIndex].id } : {}),
      ...(previous
        ? {
            revisionOf: previous.id,
            restartStage,
            staleStages: method.stages.slice(restartIndex).map((s) => s.id),
          }
        : {}),
    };
    return this.runSession(run, async (signal) => {
      const stages = method.stages.slice(restartIndex);
      const nodes = stages.map(
        (stage) =>
          workflow.nodes.find(
            (node): node is AgentNode =>
              node.type === "agent" && node.stageId === stage.id,
          )!,
      );
      await this.validateExecutionModels(run, nodes, signal);
      if (signal.aborted) {
        run.status = "cancelled";
        return;
      }
      for (const n of workflow.nodes)
        if (n.type === "agent") await loadRole(this.store.root, n.role);
      await loadSkills(this.store.root, workflow);
      for (const n of workflow.nodes)
        if (n.type === "agent" && n.iconPath)
          await inside(this.store.root, n.iconPath);
      await this.update(run);
      await this.store.snapshot(run);
      const inputs: StageResult[] = [];
      if (previous)
        for (const stage of method.stages.slice(0, restartIndex)) {
          const old = previous.attempts.find(
            (a) => a.stageId === stage.id && a.status === "completed",
          );
          if (!old?.result && startFromStage) continue;
          if (!old?.result)
            throw new Error(localize("No accepted input for stage {0}.", stage.label));
          const origin = { ...previous, id: old.result.runId };
          try {
            await this.store.acceptResult(
              old.result,
              origin,
              old,
              stage,
              `${this.store.attemptDir(origin, old)}/artifacts`,
            );
          } catch (error) {
            // A manual start may use project files without a complete accepted history.
            if (startFromStage) continue;
            throw error;
          }
          inputs.push(old.result);
          run.attempts.push({
            ...structuredClone(old),
            inheritedFrom: old.inheritedFrom || previous.id,
          });
        }
      for (const [index, stage] of stages.entries()) {
        if (signal.aborted) {
          run.status = "cancelled";
          return;
        }
        const node = nodes[index];
        const attempt = await this.executeNode(
          run,
          node,
          stage,
          signal,
          inputs,
          () => loadRole(this.store.root, node.role),
          previous?.attempts
            .filter((a) => a.stageId === stage.id)
            .map(
              (a) =>
                `${this.store.attemptDir({ ...previous, id: a.result?.runId || previous.id }, a)}/artifacts`,
            ),
        );
        if (attempt.status !== "completed") {
          run.status = terminalRunStatus(attempt);
          run.error = attempt.error;
          return;
        }
        inputs.push(attempt.result!);
        run.staleStages = run.staleStages?.filter((s) => s !== stage.id);
      }
      run.status = "completed";
    });
  }

  async startCustom(
    value: unknown,
    profile?: CodexModelOverride,
  ): Promise<Run> {
    if (this.active) throw new Error(localize("A workflow is already running in this workspace."));
    const parsed = validateWorkflowGraphForRun(value);
    if (!parsed.valid)
      throw new Error(
        parsed.diagnostics.map(({ message }) => message).join("\n"),
      );
    const graph = parsed.graph;
    const nodes = graph.nodes.filter(
      (node): node is GraphAgentNode => node.type === "agent",
    );
    const run: Run = {
      schemaVersion: 1,
      id: randomUUID(),
      workflowId: graph.id,
      snapshot: graph,
      execution: requestedExecution(profile),
      createdAt: Date.now(),
      status: "created",
      attempts: [],
    };
    return this.runSession(run, async (signal) => {
      await this.validateExecutionModels(run, nodes, signal);
      if (signal.aborted) {
        run.status = "cancelled";
        return;
      }
      await this.update(run);
      await this.store.snapshot(run);
      const library = new BmadAgentLibrary(this.store);
      const skillLibrary = new BmadSkillLibrary(this.store);
      const bmadInstructions = new Map<string, string>();
      const bmadSkills = new Map<string, BmadLibrarySkill>();
      for (const { bmadAgentId, label } of nodes) {
        if (!bmadAgentId || bmadInstructions.has(bmadAgentId)) continue;
        try {
          const agent = await library.get(bmadAgentId);
          bmadInstructions.set(bmadAgentId, agent.instructions);
        } catch {
          throw new Error(
            localize("Node “{0}”: the BMAD agent is unavailable. Import it into the library and select it in the inspector.", label),
          );
        }
      }
      for (const { bmadSkillIds, label } of nodes) {
        for (const id of bmadSkillIds ?? []) {
          if (bmadSkills.has(id)) continue;
          try {
            const skill = await skillLibrary.get(id);
            if (skill.sourceDirectory) {
              const dir = await inside(this.store.root, skill.sourceDirectory);
              if (!(await fs.stat(dir)).isDirectory()) throw new Error();
            }
            bmadSkills.set(id, skill);
          } catch {
            throw new Error(
              localize("Node “{0}”: an assigned BMAD skill is unavailable. Check the library and the assignment in the inspector.", label),
            );
          }
        }
      }
      const nodesById = new Map(nodes.map((node) => [node.id, node]));
      const prerequisites = new Map(
        nodes.map((node) => [node.id, [] as string[]]),
      );
      for (const { source, target, type } of graph.edges)
        if (type === "depends-on") prerequisites.get(target)!.push(source);
      const scheduled = new Map<string, Promise<Attempt | undefined>>();
      // A node waits on its own incoming edges. Independent branches can advance
      // while other branches are still running, without a level-wide barrier.
      const schedule = (node: GraphAgentNode): Promise<Attempt | undefined> => {
        const existing = scheduled.get(node.id);
        if (existing) return existing;
        const pending = Promise.all(
          prerequisites.get(node.id)!.map((id) => schedule(nodesById.get(id)!)),
        ).then(async (parents) => {
          if (signal.aborted) return;
          const blockedBy = parents.filter(
            (parent): parent is Attempt =>
              !!parent && parent.status !== "completed",
          );
          if (blockedBy.length) {
            const endedAt = Date.now();
            const attempt: Attempt = {
              id: randomUUID(),
              nodeId: node.id,
              stageId: node.id,
              status: "blocked",
              error: localize("Dependencies have not been accepted: {0}.", blockedBy.map(({ nodeId }) => nodesById.get(nodeId)!.label).join(", ")),
              startedAt: endedAt,
              endedAt,
              observedMs: 0,
              unknownTime: false,
            };
            run.attempts.push(attempt);
            await this.update(run);
            return attempt;
          }
          return this.executeNode(
            run,
            node,
            {
              id: node.id,
              label: node.label,
              role: node.role,
              artifacts: [],
              task: node.task,
            },
            signal,
            parents.flatMap((parent) =>
              parent?.result ? [parent.result] : [],
            ),
            async () => {
              if (node.iconPath) await inside(this.store.root, node.iconPath);
              if (node.bmadAgentId)
                return `Work in the user-selected role ${JSON.stringify(node.role)}.\n\n${bmadInstructions.get(node.bmadAgentId)!}`;
              return loadGraphRole(this.store.root, node);
            },
            [],
            (node.bmadSkillIds ?? []).map((id) => bmadSkills.get(id)!),
          );
        });
        scheduled.set(node.id, pending);
        return pending;
      };

      const tasks = await Promise.allSettled(nodes.map(schedule));
      const rejected = tasks.find((task) => task.status === "rejected");
      if (rejected) throw rejected.reason;

      const interrupted = run.attempts.find(
        ({ status }) => status === "interrupted",
      );
      const failed = run.attempts.find(({ status }) => status === "failed");
      const blocked = run.attempts.find(({ status }) => status === "blocked");
      const unsuccessful = interrupted ?? failed ?? blocked;
      if (interrupted || (failed && !signal.aborted)) {
        run.status = terminalRunStatus(unsuccessful!);
        run.error = unsuccessful?.error;
      } else if (
        signal.aborted ||
        run.attempts.some(({ status }) => status === "cancelled")
      ) {
        run.status = "cancelled";
      } else if (unsuccessful) {
        run.status = terminalRunStatus(unsuccessful);
        run.error = unsuccessful.error;
      } else run.status = "completed";
    });
  }
}

function terminalRunStatus(attempt: Attempt): Run["status"] {
  switch (attempt.status) {
    case "blocked":
    case "cancelled":
    case "interrupted":
      return attempt.status;
    default:
      return "failed";
  }
}
