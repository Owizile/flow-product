import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import * as TOML from "@iarna/toml";
import {
  type AgentNode,
  type Workflow,
  type Run,
  type Attempt,
  type FlowEvent,
  type StageResult,
  type MethodologyDefinition,
  methodologies,
  validateWorkflow,
  WorkflowSchema,
} from "../shared/model";
import type { ToolAdapter, ToolExecutionError } from "../shared/tool-adapter";
import { WorkspaceStore, inside } from "./storage";
import { compilePrompt } from "./prompt";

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
    throw new Error("Недопустимая роль.");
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
    throw new Error(`Неверная конфигурация ${role}.`);
  return conf.developer_instructions;
}
export async function readSkill(
  root: string,
  skill: { label: string; skillPath: string },
) {
  const file = path.resolve(root, skill.skillPath);
  if (path.basename(file) !== "SKILL.md")
    throw new Error(`${skill.label}: выберите SKILL.md.`);
  const content = await fs.readFile(file, "utf8");
  const frontmatter = /^---\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(content);
  const header = frontmatter?.index === 0 ? frontmatter[1] : "";
  const name = /^name:[ \t]*["']?([^\r\n"']+)/m.exec(header)?.[1]?.trim();
  if (!name || !/^description:[ \t]*\S/m.test(header))
    throw new Error(
      `${skill.label}: SKILL.md должен иметь frontmatter name и description.`,
    );
  return { name, path: file };
}

export async function loadSkills(
  root: string,
  w: Workflow,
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
export class RunOrchestrator {
  current?: Run;
  private abort?: AbortController;
  private queue: Promise<void> = Promise.resolve();
  private seen = new Set<string>();
  private runningSince?: number;
  private gateCancel?: () => void;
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
    this.gateCancel?.();
  }
  private async update(): Promise<void> {
    if (this.current) {
      await this.store.saveRun(this.current);
      this.onChange(structuredClone(this.current));
    }
  }
  private closeInterval(at: number, a: Attempt): void {
    if (this.runningSince !== undefined) {
      a.observedMs += Math.max(0, at - this.runningSince);
      this.runningSince = undefined;
    }
  }
  private event(e: FlowEvent, a: Attempt): void {
    if (
      !this.current ||
      e.runId !== this.current.id ||
      e.attemptId !== a.id ||
      e.nodeId !== a.nodeId ||
      this.current.attempts.at(-1)?.id !== a.id ||
      !this.abort ||
      this.seen.has(e.eventId) ||
      ["completed", "failed", "blocked", "cancelled", "interrupted"].includes(
        a.status,
      )
    )
      return;
    this.seen.add(e.eventId);
    if (
      ["running", "waiting_input", "waiting_approval", "disconnected"].includes(
        e.kind,
      )
    ) {
      this.closeInterval(e.at, a);
      if (e.kind === "running") {
        a.status = "running";
        this.current.status = "running";
        this.runningSince = e.at;
      } else if (e.kind === "disconnected") {
        a.unknownTime = true;
      } else if (e.kind === "waiting_input" || e.kind === "waiting_approval") {
        a.status = e.kind;
        this.current.status = "waiting";
      }
    }
    const copy = structuredClone(this.current);
    this.queue = this.queue.then(async () => {
      await this.store.append(e);
      await this.store.saveRun(copy);
      this.onChange(copy, e);
    });
    // Storage failure is observed at the next drain; no unhandled rejection.
    void this.queue.catch(() => {});
  }
  async start(
    value: unknown,
    previous?: Run,
    restartStage?: string,
    startFromStage = false,
  ): Promise<Run> {
    if (this.active) throw new Error("В workspace уже выполняется цепочка.");
    const errors = validateWorkflow(value);
    if (errors.length) throw new Error(errors.join("\n"));
    const workflow = WorkflowSchema.parse(structuredClone(value));
    const method = this.methodFor(workflow);
    const restartIndex = restartStage
      ? method.stages.findIndex((s) => s.id === restartStage)
      : 0;
    if (restartIndex < 0 || (restartStage && !previous && !startFromStage))
      throw new Error("Некорректная точка повторного запуска.");
    if (
      previous &&
      JSON.stringify(workflow) !== JSON.stringify(previous.snapshot)
    )
      throw new Error(
        "Повтор использует исходный снимок. Для изменений создайте новый запуск.",
      );
    // Lock before asynchronous preflight to prevent concurrent starts.
    this.abort = new AbortController();
    const signal = this.abort.signal;
    this.queue = Promise.resolve();
    this.seen.clear();
    this.runningSince = undefined;
    const run: Run = {
      schemaVersion: 1,
      id: randomUUID(),
      workflowId: workflow.id,
      snapshot: workflow,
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
    this.current = run;
    try {
      for (const n of workflow.nodes)
        if (n.type === "agent") await loadRole(this.store.root, n.role);
      await loadSkills(this.store.root, workflow);
      for (const n of workflow.nodes)
        if (n.type === "agent" && n.iconPath)
          await inside(this.store.root, n.iconPath);
      await this.store.snapshot(run);
      await this.update();
      const inputs: StageResult[] = [];
      if (previous)
        for (const stage of method.stages.slice(0, restartIndex)) {
          const old = previous.attempts.find(
            (a) => a.stageId === stage.id && a.status === "completed",
          );
          if (!old?.result && startFromStage) continue;
          if (!old?.result)
            throw new Error(`Нет принятого входа этапа ${stage.label}.`);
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
            // A manual start can use project files without a complete accepted
            // history. Never pass an invalid old result as an accepted input.
            if (startFromStage) continue;
            throw error;
          }
          inputs.push(old.result);
          run.attempts.push({
            ...structuredClone(old),
            inheritedFrom: old.inheritedFrom || previous.id,
          });
        }
      for (const stage of method.stages.slice(restartIndex)) {
        if (signal.aborted) {
          run.status = "cancelled";
          break;
        }
        const node = workflow.nodes.find(
          (n): n is AgentNode => n.type === "agent" && n.stageId === stage.id,
        )!;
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
        run.status = "running";
        await this.update();
        let phase: Attempt["failurePhase"] = "preparation";
        try {
          const dir = await this.store.prepareAttempt(run, attempt);
          const instructions = await loadRole(this.store.root, node.role);
          const prompt = compilePrompt(
            workflow,
            node,
            stage,
            run,
            attempt,
            dir,
            inputs,
            instructions,
            previous?.attempts
              .filter((a) => a.stageId === stage.id)
              .map(
                (a) =>
                  `${this.store.attemptDir({ ...previous, id: a.result?.runId || previous.id }, a)}/artifacts`,
              ),
          );
          phase = "execution";
          const output = await this.adapter.execute(
            {
              runId: run.id,
              nodeId: node.id,
              attemptId: attempt.id,
              prompt,
              skills: await loadSkills(this.store.root, workflow, node.id),
            },
            { emit: (event) => this.event(event, attempt), signal },
          );
          await this.queue;
          this.closeInterval(Date.now(), attempt);
          if (output.status === "cancelled") {
            attempt.status = "cancelled";
            run.status = "cancelled";
            break;
          }
          if (signal.aborted)
            throw new StageExecutionError(
              "transport_interrupted",
              "Остановка запрошена, но runtime не подтвердил итог.",
            );
          if (output.status === "failed")
            throw new StageExecutionError(
              output.error.code,
              output.error.message,
            );
          if (!output.sawSubagent && output.result.outcome === "completed")
            throw new Error(
              "Нет подтверждённого события настоящего субагента.",
            );
          phase = "validation";
          attempt.status = "validating";
          run.status = "running";
          await this.update();
          const result = await this.store.acceptResult(
            output.result,
            run,
            attempt,
            stage,
            dir,
          );
          attempt.result = result;
          if (result.outcome !== "completed") {
            attempt.status = result.outcome;
            run.status = result.outcome;
            break;
          }
          if (workflow.manualApproval) {
            phase = "approval";
            attempt.status = "waiting_approval";
            run.status = "waiting";
            await this.update();
            const accepted = await this.approve(
              `Принять этап «${stage.label}»?\n${result.summary}`,
              signal,
            );
            if (signal.aborted) {
              attempt.status = "cancelled";
              run.status = "cancelled";
              break;
            }
            if (!accepted) {
              attempt.status = "blocked";
              run.status = "blocked";
              break;
            }
          }
          attempt.status = "completed";
          attempt.endedAt = Date.now();
          inputs.push(result);
          run.staleStages = run.staleStages?.filter((s) => s !== stage.id);
          await this.update();
        } catch (error: any) {
          this.closeInterval(Date.now(), attempt);
          attempt.status =
            error instanceof StageExecutionError &&
            error.code === "transport_interrupted"
              ? "interrupted"
              : "failed";
          attempt.failurePhase = phase;
          attempt.error = error.message;
          run.status = attempt.status;
          run.error = error.message;
          break;
        } finally {
          attempt.endedAt = Date.now();
        }
      }
      if (
        method.stages
          .slice(restartIndex)
          .every((s) =>
            run.attempts.some(
              (a) => a.stageId === s.id && a.status === "completed",
            ),
          )
      )
        run.status = "completed";
    } catch (error: any) {
      run.status = "failed";
      run.error = error.message;
    } finally {
      try {
        await this.queue.catch((e: Error) => {
          run.status = "failed";
          run.error = `Ошибка записи журнала: ${e.message}`;
        });
        await this.update();
      } finally {
        this.abort = undefined;
      }
    }
    return structuredClone(run);
  }
}
