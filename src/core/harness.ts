import { randomUUID } from "node:crypto";
import { RpcClient } from "./rpc";
import { ResultJsonSchema, type FlowEvent } from "../shared/model";

export interface ExecuteInput {
  runId: string;
  nodeId: string;
  attemptId: string;
  prompt: string;
  skills: Array<{ name: string; path: string }>;
}
export interface ExecuteOutput {
  result?: unknown;
  sawSubagent: boolean;
  cancelled: boolean;
}
export interface HarnessAdapter {
  execute(
    input: ExecuteInput,
    emit: (e: FlowEvent) => void,
    signal: AbortSignal,
  ): Promise<ExecuteOutput>;
}
export type RequestHandler = (
  method: string,
  params: any,
  signal: AbortSignal,
) => Promise<any>;
export class TransportInterrupted extends Error {}

export class CodexAdapter implements HarnessAdapter {
  constructor(
    readonly executable: string,
    readonly cwd: string,
    readonly handleRequest: RequestHandler,
    readonly timeoutMs = 30 * 60 * 1000,
    readonly sandbox: "read-only" | "workspace-write" = "workspace-write",
    readonly createClient: () => RpcClient = () =>
      new RpcClient(executable, cwd),
  ) {}
  async execute(
    input: ExecuteInput,
    emit: (e: FlowEvent) => void,
    signal: AbortSignal,
  ): Promise<ExecuteOutput> {
    const rpc = this.createClient();
    let threadId = "",
      turnId = "",
      finalText = "",
      stopping = signal.aborted;
    let sawSubagent = false;
    const children = new Set<string>(),
      terminalChildren = new Set<string>();
    let settle!: (v: ExecuteOutput) => void, fail!: (e: Error) => void;
    const done = new Promise<ExecuteOutput>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    // Prevent an early transport rejection from becoming an unhandled rejection during initialization.
    void done.catch(() => {});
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
          new TransportInterrupted("Не удалось подтвердить прерывание Codex."),
        );
      }
    };
    const onAbort = () => {
      void interrupt();
    };
    signal.addEventListener("abort", onAbort);
    rpc.onDisconnect = (error) => {
      send("disconnected", "Соединение с Codex потеряно.");
      fail(new TransportInterrupted(error.message));
    };
    rpc.onRequest = async (method, p) => {
      if (!relevant(p)) throw new Error("Запрос другой сессии.");
      const isInput =
        method === "item/tool/requestUserInput" ||
        method === "mcpServer/elicitation/request";
      send(
        isInput ? "waiting_input" : "waiting_approval",
        isInput
          ? "Codex ожидает ответ пользователя."
          : "Codex ожидает разрешение.",
      );
      try {
        return await this.handleRequest(method, p, signal);
      } finally {
        if (!signal.aborted)
          send("running", "Ожидание пользователя завершено.");
      }
    };
    rpc.onNotification = (method, p) => {
      if (!relevant(p)) return;
      if (method === "turn/started" && p.threadId === threadId) {
        turnId = p.turn.id;
        if (stopping) void interrupt();
      }
      if (method === "thread/status/changed" && p.threadId === threadId) {
        const flags: string[] = p.status?.activeFlags || [];
        if (flags.includes("waitingOnApproval"))
          send("waiting_approval", "Ожидание разрешения среды.");
        else if (flags.includes("waitingOnUserInput"))
          send("waiting_input", "Ожидание пользовательского ввода.");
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
            `Субагент: ${item.kind}`,
            `${p.threadId}:${item.id}:${method}`,
          );
          if (item.kind === "started" || item.kind === "interacted")
            send("running", "Наблюдается работа субагента.");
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
            send("running", "Субагент создан; наблюдается выполнение.");
          for (const [child, state] of Object.entries(
            item.agentsStates || {},
          ) as Array<[string, any]>)
            if (
              ["completed", "interrupted", "errored", "shutdown"].includes(
                state.status,
              )
            )
              terminalChildren.add(child);
          send(
            "subagent",
            `Делегирование: ${item.tool} (${item.status})`,
            `${p.threadId}:${item.id}:${method}`,
          );
        }
        if (sawSubagent && children.size > 1) {
          void interrupt();
          fail(new Error("Harness создал больше одного субагента для этапа."));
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
            ? "Codex сообщил об ошибке подключения; выполняется повтор."
            : "Codex сообщил об ошибке выполнения.",
        );
      if (
        method === "turn/completed" &&
        p.threadId === threadId &&
        (!turnId || p.turn.id === turnId)
      ) {
        if (p.turn.status === "interrupted") {
          if (stopping && [...children].every((c) => terminalChildren.has(c)))
            settle({ sawSubagent, cancelled: true });
          else
            fail(
              new TransportInterrupted(
                "Turn прерван; остановка всех дочерних агентов не подтверждена.",
              ),
            );
        } else if (p.turn.status === "failed")
          fail(
            new Error(p.turn.error?.message || "Codex завершился с ошибкой."),
          );
        else if (
          stopping &&
          [...children].every((c) => terminalChildren.has(c))
        )
          settle({ sawSubagent, cancelled: true });
        else if (stopping)
          fail(
            new TransportInterrupted(
              "Остановка дочернего агента не подтверждена.",
            ),
          );
        else {
          try {
            if ([...children].some((c) => !terminalChildren.has(c)))
              throw new Error("Harness не дождался завершения субагента.");
            settle({
              result: JSON.parse(finalText),
              sawSubagent,
              cancelled: false,
            });
          } catch {
            fail(new Error("Codex не вернул корректный StageResult JSON."));
          }
        }
      }
    };
    const timeout = setTimeout(() => {
      void interrupt();
      fail(
        new TransportInterrupted(
          "Превышено время этапа; итог работы не подтверждён.",
        ),
      );
    }, this.timeoutMs);
    try {
      await rpc.connect();
      if (signal.aborted) return { sawSubagent: false, cancelled: true };
      // Native child creation requires a persisted parent rollout in this Codex version.
      const start = await rpc.request("thread/start", {
        cwd: this.cwd,
        ephemeral: false,
        sandbox: this.sandbox,
        approvalPolicy: "on-request",
      });
      threadId = start.thread.id;
      if (signal.aborted) return { sawSubagent: false, cancelled: true };
      send("message", "Сессия Codex создана; ожидается запуск субагента.");
      const turn = await rpc.request("turn/start", {
        threadId,
        input: [
          { type: "text", text: input.prompt, text_elements: [] },
          ...input.skills.map((s) => ({ type: "skill", ...s })),
        ],
        outputSchema: ResultJsonSchema,
      });
      turnId = turn.turn.id;
      if (stopping) void interrupt();
      return await done;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", onAbort);
      rpc.close();
    }
  }
}
