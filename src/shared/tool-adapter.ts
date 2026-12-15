import type { FlowEvent, StageResult } from "./model";
import type { CodexModelOption } from "./codex-models";

/** Tool identifiers name executors; provider identifiers name model sources. */
export interface ModelReference {
  providerId: string;
  modelId: string;
}

export interface ModelSelection extends ModelReference {
  /** Values belong to the selected tool/model, not to a global effort enum. */
  reasoningEffort?: string;
}

export type FeatureSupport<Details extends object = Record<never, never>> =
  | ({ supported: true } & Details)
  | { supported: false; reason: string };

export interface ToolCapabilities {
  modelSelection: FeatureSupport;
  reasoningEffort: FeatureSupport<{
    models: ReadonlyArray<ModelReference & { values: readonly string[] }>;
  }>;
  events: FeatureSupport<{ kinds: readonly FlowEvent["kind"][] }>;
  cancellation: FeatureSupport<{
    scope: "execution" | "execution-and-children";
  }>;
  delegation: FeatureSupport<{ maxDepth?: number }>;
}

export interface ToolDescriptor {
  id: string;
  label: string;
  kind: "installed" | "test-double";
  version?: string;
  capabilities: ToolCapabilities;
}

export interface ToolExecutionRequest {
  runId: string;
  nodeId: string;
  attemptId: string;
  prompt: string;
  skills: Array<{ name: string; path: string }>;
  /** Absent means inherit the tool's configuration. Never contains credentials. */
  model?: ModelSelection;
  /** Absent means inherit; false requests disabling delegation explicitly. */
  allowDelegation?: boolean;
}

export type ToolExecutionEvent = FlowEvent;

export interface ToolExecutionError {
  code:
    | "unsupported_feature"
    | "execution_failed"
    | "transport_interrupted"
    | "invalid_result";
  /** Public diagnostic only: raw transport output may contain credentials. */
  message: string;
  feature?: keyof ToolCapabilities;
}

export type ToolExecutionOutcome =
  | { status: "completed"; result: StageResult; sawSubagent: boolean }
  | { status: "failed"; error: ToolExecutionError; sawSubagent: boolean }
  | {
      status: "cancelled";
      cancellation: { reason: "requested" };
      sawSubagent: boolean;
    };

export interface ToolExecutionContext {
  emit(event: ToolExecutionEvent): void;
  /** Abort requests cancellation; only the terminal outcome confirms it. */
  signal: AbortSignal;
}

export interface ToolAdapter {
  readonly descriptor: ToolDescriptor;
  listModels?(): Promise<CodexModelOption[]>;
  execute(
    request: ToolExecutionRequest,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionOutcome>;
}
