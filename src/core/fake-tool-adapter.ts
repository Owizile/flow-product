import { randomUUID } from "node:crypto";
import { StageResultSchema, type StageResult } from "../shared/model";
import type {
  ToolAdapter,
  ToolDescriptor,
  ToolExecutionContext,
  ToolExecutionError,
  ToolExecutionOutcome,
  ToolExecutionRequest,
} from "../shared/tool-adapter";

/** An explicit test plan; no executable is launched and no files are written. */
export type FakeToolPlan =
  | { outcome: "completed"; result: StageResult }
  | { outcome: "failed"; error: ToolExecutionError }
  | { outcome: "wait-for-cancel" };

const cancelled = (): ToolExecutionOutcome => ({
  status: "cancelled",
  cancellation: { reason: "requested" },
  sawSubagent: false,
});

export class FakeToolAdapter implements ToolAdapter {
  readonly descriptor = {
    id: "flow-test-double",
    label: "Flow test double (no external execution)",
    kind: "test-double",
    capabilities: {
      modelSelection: {
        supported: false,
        reason: "The test double does not connect to model providers.",
      },
      reasoningEffort: {
        supported: false,
        reason: "The test double does not execute a reasoning model.",
      },
      events: { supported: true, kinds: ["running"] },
      cancellation: { supported: true, scope: "execution" },
      delegation: {
        supported: false,
        reason: "The test double never starts child agents.",
      },
    },
  } as const satisfies ToolDescriptor;

  constructor(private readonly plan: FakeToolPlan) {}

  async execute(
    request: ToolExecutionRequest,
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
    if (request.model)
      return unsupported(
        "modelSelection",
        this.descriptor.capabilities.modelSelection.reason,
      );
    if (request.allowDelegation !== undefined)
      return unsupported(
        "delegation",
        this.descriptor.capabilities.delegation.reason,
      );

    emit({
      eventId: randomUUID(),
      runId: request.runId,
      nodeId: request.nodeId,
      attemptId: request.attemptId,
      at: Date.now(),
      kind: "running",
      message: "Running an explicit test-double scenario; no model is called.",
    });
    if (signal.aborted) return cancelled();

    if (this.plan.outcome === "wait-for-cancel") {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return cancelled();
    }
    if (this.plan.outcome === "failed")
      return {
        status: "failed",
        error: { ...this.plan.error },
        sawSubagent: false,
      };

    const parsed = StageResultSchema.safeParse(this.plan.result);
    if (
      !parsed.success ||
      parsed.data.runId !== request.runId ||
      parsed.data.nodeId !== request.nodeId ||
      parsed.data.attemptId !== request.attemptId
    )
      return {
        status: "failed",
        error: {
          code: "invalid_result",
          message:
            "Test result must be a StageResult for this execution attempt.",
        },
        sawSubagent: false,
      };
    return { status: "completed", result: parsed.data, sawSubagent: false };
  }
}
