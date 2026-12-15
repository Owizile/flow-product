import { localize } from "../shared/localization";
import { randomUUID } from "node:crypto";
import { RpcClient } from "./rpc";
import { CODEX_DEFAULT_PROVIDER } from "../shared/codex-models";
import { readCodexModels } from "./codex-model-catalog";
import { codexCatalogError } from "./codex-executable";
import {
  ResultJsonSchema,
  StageResultSchema,
  type FlowEvent,
  type StageResult,
} from "../shared/model";
import type {
  ToolAdapter,
  ToolDescriptor,
  ToolExecutionContext,
  ToolExecutionError,
  ToolExecutionOutcome,
  ToolExecutionRequest,
} from "../shared/tool-adapter";

export type RequestHandler = (
  method: string,
  params: any,
  signal: AbortSignal,
) => Promise<any>;
const codex = {
  id: "codex",
  label: "Codex",
  kind: "installed",
  capabilities: {
    modelSelection: { supported: true },
    reasoningEffort: { supported: true, models: [] },
    events: {
      supported: true,
      kinds: [
        "running",
        "waiting_input",
        "waiting_approval",
        "message",
        "tool",
        "subagent",
        "disconnected",
      ],
    },
    cancellation: { supported: true, scope: "execution-and-children" },
    delegation: { supported: true },
  },
} as const satisfies ToolDescriptor;

function cancelled(sawSubagent = false): ToolExecutionOutcome {
  return {
    status: "cancelled",
    cancellation: { reason: "requested" },
    sawSubagent,
  };
}

export class CodexAdapter implements ToolAdapter {
  readonly descriptor = codex;

  constructor(
    readonly executable: string,
    readonly cwd: string,
    readonly handleRequest: RequestHandler,
    readonly timeoutMs = 30 * 60 * 1000,
    readonly sandbox: "read-only" | "workspace-write" = "workspace-write",
    readonly createClient: () => RpcClient | Promise<RpcClient> = () =>
      new RpcClient(executable, cwd),
  ) {}
  async listModels() {
    const rpc = await this.createClient();
    try {
      await rpc.connect();
      return await readCodexModels(rpc);
    } finally {
      rpc.close();
    }
  }

  async execute(
    input: ToolExecutionRequest,
    { emit, signal }: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome> {
    if (signal.aborted) return cancelled();
    const unsupported = (
      feature: keyof ToolDescriptor["capabilities"],
      message: string,
    ): ToolExecutionOutcome => ({
      status: "failed",
      error: { code: "unsupported_feature", feature, message },
      sawSubagent: false,
    });
    const model = input.model;
    if (model && model.providerId !== CODEX_DEFAULT_PROVIDER)
      return unsupported(
        "modelSelection",
        localize("Flow uses the provider from the Codex settings."),
      );
    if (input.allowDelegation === false)
      return unsupported(
        "delegation",
        localize("Codex cannot disable delegation for an individual Flow run."),
      );

    let rpc: RpcClient;
    try {
      rpc = await this.createClient();
    } catch {
      return {
        status: "failed",
        error: {
          code: "execution_failed",
          message: localize("Could not create a Codex session."),
        },
        sawSubagent: false,
      };
    }
    let threadId = "",
      turnId = "",
      finalText = "",
      stopping: boolean = false;
    let sawSubagent = false;
    let recoveryTurns = 0;
    const completedTurns = new Set<string>();
    const children = new Set<string>(),
      terminalChildren = new Set<string>();
    let settle!: (value: ToolExecutionOutcome) => void;
    const done = new Promise<ToolExecutionOutcome>((resolve) => {
      settle = resolve;
    });
    const fail = (code: ToolExecutionError["code"], message: string) =>
      settle({ status: "failed", error: { code, message }, sawSubagent });
    const send = (
      kind: FlowEvent["kind"],
      message: string,
      eventId: string = randomUUID(),
    ) =>
      emit({
        eventId,
        runId: input.runId,
        nodeId: input.nodeId,
        attemptId: input.attemptId,
        at: Date.now(),
        kind,
        message,
      });
    const relevant = (p: any) =>
      p && (!p.threadId || p.threadId === threadId || children.has(p.threadId));
    let interrupting = false;
    const interrupt = async () => {
      stopping = true;
      if (!threadId || !turnId || interrupting) return;
      interrupting = true;
      try {
        await rpc.request("turn/interrupt", { threadId, turnId });
      } catch {
        fail(
          "transport_interrupted",
          localize("Could not confirm Codex interruption."),
        );
      }
    };
    const onAbort = () => {
      void interrupt();
    };
    signal.addEventListener("abort", onAbort);
    const startTurn = async (text: string, skills = input.skills) => {
      finalText = "";
      turnId = "";
      const turn = await rpc.request("turn/start", {
        threadId,
        ...(model?.reasoningEffort && { effort: model.reasoningEffort }),
        input: [
          { type: "text", text, text_elements: [] },
          ...skills.map((s) => ({ type: "skill", ...s })),
        ],
        outputSchema: ResultJsonSchema,
      });
      turnId = turn.turn.id;
      if (stopping) void interrupt();
    };
    const finishTurn = async () => {
      let result: StageResult | undefined;
      try {
        const parsed = StageResultSchema.safeParse(JSON.parse(finalText));
        if (
          parsed.success &&
          parsed.data.runId === input.runId &&
          parsed.data.nodeId === input.nodeId &&
          parsed.data.attemptId === input.attemptId
        )
          result = parsed.data;
      } catch {
        // Ask the same session to collect its existing work into StageResult.
      }
      const activeChildren = new Set<string>();
      await Promise.all(
        [...children]
          .filter((c) => !terminalChildren.has(c))
          .map(async (child) => {
            try {
              const snapshot = await rpc.request(
                "thread/read",
                {
                  threadId: child,
                  includeTurns: false,
                },
                Math.min(5000, this.timeoutMs),
              );
              const status = snapshot.thread?.status?.type;
              if (status === "idle") terminalChildren.add(child);
              else if (status === "active") activeChildren.add(child);
            } catch {
              // Missing status telemetry alone does not invalidate stage artifacts.
            }
          }),
      );
      if (stopping) {
        if ([...children].every((c) => terminalChildren.has(c)))
          settle(cancelled(sawSubagent));
        else
          fail(
            "transport_interrupted",
            localize("Stopping every child agent could not be confirmed."),
          );
        return;
      }
      const pending = [...children].filter((c) => !terminalChildren.has(c));
      if ((!result || pending.length) && recoveryTurns < 2) {
        recoveryTurns++;
        send(
          "running",
          localize("Continuing the current stage to collect available artifacts and subagent results."),
        );
        await startTurn(
          `Continue the SAME Flow stage and attempt, preserving all identifiers and the artifact directory from the original task. Recovery ${recoveryTurns}/2. The previous turn ended ${result ? "without complete child lifecycle telemetry" : "without a valid final JSON result"}. Known agents requiring reconciliation: ${JSON.stringify(pending)}. Check their actual status, wait for any active agents and collect their results. Reuse files and reports already generated; do not redo finished work, launch later stages, or spawn replacement agents just to recreate artifacts. If work is unfinished, ask the existing agents to finish it. Inspect the mandatory reports in the original attempt directory and return one complete StageResult JSON with actual checks and evidence. Do not claim checks passed solely because reports exist. If agents are already idle or closed, do not wait for missing historical notifications: return the collected result.`,
          [],
        );
        return;
      }
      if ([...activeChildren].some((c) => !terminalChildren.has(c))) {
        fail(
          "transport_interrupted",
          localize("Subagents are still running after the stage resumed. Existing files are saved, and the stage can be resumed by retrying."),
        );
        return;
      }
      if (!result) {
        fail(
          "invalid_result",
          localize("Codex did not return valid StageResult JSON after resuming the stage."),
        );
        return;
      }
      if (pending.length)
        send(
          "message",
          localize("Completion events are unavailable for some subagents. The StageResult will be checked against the artifacts and stage criteria."),
        );
      settle({ status: "completed", result, sawSubagent });
    };
    rpc.onDisconnect = (error) => {
      const message = localize("Lost the connection to Codex. {0}", error.message);
      send("disconnected", message);
      fail("transport_interrupted", message);
    };
    rpc.onRequest = async (method, p) => {
      if (!relevant(p)) throw new Error(localize("The request belongs to a different session."));
      const isInput =
        method === "item/tool/requestUserInput" ||
        method === "mcpServer/elicitation/request";
      send(
        isInput ? "waiting_input" : "waiting_approval",
        isInput
          ? localize("Codex is waiting for your input.")
          : localize("Codex is waiting for approval."),
      );
      try {
        return await this.handleRequest(method, p, signal);
      } finally {
        if (!signal.aborted)
          send("running", localize("The wait for user input ended."));
      }
    };
    rpc.onNotification = (method, p) => {
      if (!relevant(p)) return;
      if (children.has(p.threadId)) {
        if (
          method === "thread/closed" ||
          (method === "thread/status/changed" && p.status?.type === "idle") ||
          method === "turn/completed"
        )
          terminalChildren.add(p.threadId);
        else if (
          method === "turn/started" ||
          (method === "thread/status/changed" && p.status?.type === "active")
        )
          terminalChildren.delete(p.threadId);
      }
      if (method === "turn/started" && p.threadId === threadId) {
        turnId = p.turn.id;
        if (stopping) void interrupt();
      }
      if (method === "thread/status/changed" && p.threadId === threadId) {
        const flags: string[] = p.status?.activeFlags || [];
        if (flags.includes("waitingOnApproval"))
          send("waiting_approval", localize("Waiting for environment approval."));
        else if (flags.includes("waitingOnUserInput"))
          send("waiting_input", localize("Waiting for user input."));
      }
      const item = p.item;
      if ((method === "item/started" || method === "item/completed") && item) {
        if (item.type === "subAgentActivity") {
          if (item.agentThreadId) {
            children.add(item.agentThreadId);
            sawSubagent = true;
          }
          if (["completed", "interrupted"].includes(item.kind))
            terminalChildren.add(item.agentThreadId);
          send(
            "subagent",
            localize("Subagent: {0}", item.kind),
            `${p.threadId}:${item.id}:${method}`,
          );
          if (item.kind === "started" || item.kind === "interacted")
            send("running", localize("Subagent activity detected."));
        }
        if (item.type === "collabAgentToolCall") {
          if (item.tool === "spawnAgent")
            for (const child of item.receiverThreadIds || []) {
              children.add(child);
              sawSubagent = true;
            }
          if (
            item.tool === "spawnAgent" &&
            (item.receiverThreadIds || []).length
          )
            send("running", localize("A subagent has started working."));
          for (const [child, state] of Object.entries(
            item.agentsStates || {},
          ) as Array<[string, any]>)
            if (
              ["completed", "interrupted", "errored", "shutdown"].includes(
                state.status,
              )
            )
              terminalChildren.add(child);
            else if (["running", "pendingInit"].includes(state.status))
              terminalChildren.delete(child);
          send(
            "subagent",
            localize("Delegation: {0} ({1})", item.tool, item.status),
            `${p.threadId}:${item.id}:${method}`,
          );
        }
        if (
          method === "item/completed" &&
          item.type === "agentMessage" &&
          p.threadId === threadId
        )
          finalText = item.text;
        if (
          ["commandExecution", "fileChange", "mcpToolCall"].includes(item.type)
        )
          send(
            "tool",
            `${item.type}: ${item.status || method}`,
            `${p.threadId}:${item.id}:${method}`,
          );
      }
      if (method === "error")
        send(
          "message",
          p.willRetry
            ? localize("Codex reported a connection error and is retrying.")
            : localize("Codex reported an execution error."),
        );
      if (
        method === "turn/completed" &&
        p.threadId === threadId &&
        (!turnId || p.turn.id === turnId) &&
        !completedTurns.has(p.turn.id)
      ) {
        completedTurns.add(p.turn.id);
        if (p.turn.status === "interrupted") {
          if (stopping && [...children].every((c) => terminalChildren.has(c)))
            settle(cancelled(sawSubagent));
          else
            fail(
              "transport_interrupted",
              localize("The turn was interrupted. Stopping every child agent could not be confirmed."),
            );
        } else if (p.turn.status === "failed")
          fail("execution_failed", localize("Codex exited with an error."));
        else if (
          stopping &&
          [...children].every((c) => terminalChildren.has(c))
        )
          settle(cancelled(sawSubagent));
        else if (stopping)
          fail(
            "transport_interrupted",
            localize("Stopping the child agent could not be confirmed."),
          );
        else {
          turnId = "";
          void finishTurn().catch(() =>
            fail("execution_failed", localize("Could not resume the Codex stage.")),
          );
        }
      }
    };
    const timeout = setTimeout(() => {
      void interrupt();
      fail(
        "transport_interrupted",
        localize("The stage timed out before its result could be confirmed."),
      );
    }, this.timeoutMs);
    try {
      await rpc.connect();
      if (signal.aborted) return cancelled();
      if (model) {
        const catalog = await readCodexModels(rpc).catch((error: unknown) =>
          codexCatalogError(error),
        );
        if (signal.aborted) return cancelled();
        if (typeof catalog === "string")
          return unsupported("modelSelection", catalog);
        const selected = catalog.find(
          ({ modelId }) => modelId === model.modelId,
        );
        if (!selected)
          return unsupported(
            "modelSelection",
            localize("Model “{0}” is unavailable in Codex. Choose an available model or inherit the defaults.", model.modelId),
          );
        if (
          model.reasoningEffort &&
          !selected.efforts.includes(model.reasoningEffort)
        )
          return unsupported(
            "reasoningEffort",
            localize("Reasoning effort “{0}” is unavailable for model “{1}”.", model.reasoningEffort, model.modelId),
          );
      }
      // Native child creation requires a persisted parent rollout in this Codex version.
      const start = await rpc.request("thread/start", {
        cwd: this.cwd,
        ...(model && { model: model.modelId }),
        ephemeral: false,
        sandbox: this.sandbox,
        approvalPolicy: "on-request",
      });
      threadId = start.thread.id;
      if (signal.aborted) return cancelled();
      send("message", localize("Codex session created. Waiting for the subagent to start."));
      await startTurn(input.prompt);
      return await done;
    } catch {
      fail("execution_failed", localize("Could not start the Codex session."));
      return await done;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      rpc.close();
    }
  }
}
