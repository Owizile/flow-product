import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExecuteInput } from "../src/core/harness";
import { FakeToolAdapter } from "../src/core/fake-tool-adapter";
import type { StageResult } from "../src/shared/model";
import type {
  ToolDescriptor,
  ToolExecutionEvent,
  ToolExecutionRequest,
} from "../src/shared/tool-adapter";

const legacyInput = {
  runId: "run",
  nodeId: "agent",
  attemptId: "attempt",
  prompt: "Check the supplied fixture",
  skills: [{ name: "example", path: "resources/skills/example/SKILL.md" }],
} satisfies ExecuteInput;
const request = legacyInput satisfies ToolExecutionRequest;
const result = {
  schemaVersion: 1,
  runId: request.runId,
  nodeId: request.nodeId,
  attemptId: request.attemptId,
  stageId: "requirements",
  outcome: "completed",
  summary: "Explicit fixture, not an actual model result",
  artifacts: [],
  checks: [],
  blockers: [],
  handoff: "",
} satisfies StageResult;

test("adapter contract: success preserves StageResult and event correlation", async () => {
  const adapter = new FakeToolAdapter({ outcome: "completed", result });
  const events: ToolExecutionEvent[] = [];
  const outcome = await adapter.execute(request, {
    emit: (event) => events.push(event),
    signal: new AbortController().signal,
  });
  assert.deepEqual(outcome, {
    status: "completed",
    result,
    sawSubagent: false,
  });
  assert.equal(adapter.descriptor.kind, "test-double");
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "running");
  assert.equal(events[0].runId, request.runId);
  assert.equal(events[0].nodeId, request.nodeId);
  assert.equal(events[0].attemptId, request.attemptId);
  assert.ok(events[0].eventId);
  assert.ok(Number.isFinite(events[0].at));
});

test("adapter contract: structured failure contains no fabricated result", async () => {
  const error = {
    code: "execution_failed",
    message: "Planned fixture error",
  } as const;
  const outcome = await new FakeToolAdapter({
    outcome: "failed",
    error,
  }).execute(request, {
    emit: () => {},
    signal: new AbortController().signal,
  });
  assert.deepEqual(outcome, { status: "failed", error, sawSubagent: false });
  assert.equal("result" in outcome, false);
});

test("adapter contract: cancellation settles a waiting execution without timers", async () => {
  const controller = new AbortController();
  const events: ToolExecutionEvent[] = [];
  const pending = new FakeToolAdapter({ outcome: "wait-for-cancel" }).execute(
    request,
    {
      emit: (event) => events.push(event),
      signal: controller.signal,
    },
  );
  assert.equal(events.length, 1);
  controller.abort();
  assert.deepEqual(await pending, {
    status: "cancelled",
    cancellation: { reason: "requested" },
    sawSubagent: false,
  });
});

test("adapter contract: already cancelled requests emit no running event", async () => {
  const controller = new AbortController();
  controller.abort();
  const outcome = await new FakeToolAdapter({
    outcome: "completed",
    result,
  }).execute(request, {
    emit: () => assert.fail("an aborted execution must not start"),
    signal: controller.signal,
  });
  assert.equal(outcome.status, "cancelled");
});

test("adapter contract: cancellation from the first event cannot be lost", async () => {
  const controller = new AbortController();
  const outcome = await new FakeToolAdapter({
    outcome: "wait-for-cancel",
  }).execute(request, {
    emit: () => controller.abort(),
    signal: controller.signal,
  });
  assert.equal(outcome.status, "cancelled");
});

test("adapter contract: unsupported model/delegation choices fail before execution", async () => {
  const adapter = new FakeToolAdapter({ outcome: "completed", result });
  for (const options of [
    {
      model: {
        providerId: "example-provider",
        modelId: "example-model",
        reasoningEffort: "example-effort",
      },
    },
    { allowDelegation: true },
    { allowDelegation: false },
  ]) {
    const outcome = await adapter.execute(
      { ...request, ...options },
      {
        emit: () => assert.fail("unsupported settings must not be ignored"),
        signal: new AbortController().signal,
      },
    );
    assert.equal(outcome.status, "failed");
    if (outcome.status === "failed")
      assert.equal(outcome.error.code, "unsupported_feature");
  }
});

test("adapter contract: rejects a result correlated with another run, node or attempt", async () => {
  for (const field of ["runId", "nodeId", "attemptId"] as const) {
    const outcome = await new FakeToolAdapter({
      outcome: "completed",
      result: { ...result, [field]: "another" },
    }).execute(request, {
      emit: () => {},
      signal: new AbortController().signal,
    });
    assert.equal(outcome.status, "failed");
    if (outcome.status === "failed")
      assert.equal(outcome.error.code, "invalid_result");
  }
});

test("adapter contract: stage business outcome is distinct from adapter completion", async () => {
  const outcome = await new FakeToolAdapter({
    outcome: "completed",
    result: { ...result, outcome: "blocked", blockers: ["Missing input"] },
  }).execute(request, { emit: () => {}, signal: new AbortController().signal });
  assert.equal(outcome.status, "completed");
  if (outcome.status === "completed")
    assert.equal(outcome.result.outcome, "blocked");
});

test("adapter contract: effort capabilities are scoped to provider/model, not tool IDs", () => {
  const descriptor = {
    id: "example-tool",
    label: "Typed capability example; not an installed integration",
    kind: "test-double",
    capabilities: {
      modelSelection: { supported: true },
      reasoningEffort: {
        supported: true,
        models: [
          {
            providerId: "example-provider",
            modelId: "example-model",
            values: ["example-effort"],
          },
        ],
      },
      events: { supported: false, reason: "Example has no event transport" },
      cancellation: {
        supported: false,
        reason: "Example cannot confirm cancellation",
      },
      delegation: { supported: false, reason: "Example has no child agents" },
    },
  } satisfies ToolDescriptor;
  const selection = {
    ...request,
    model: {
      providerId: "example-provider",
      modelId: "example-model",
      reasoningEffort: "example-effort",
    },
  } satisfies ToolExecutionRequest;
  assert.notEqual(descriptor.id, selection.model.providerId);
  assert.deepEqual(descriptor.capabilities.reasoningEffort.models[0].values, [
    selection.model.reasoningEffort,
  ]);
});
