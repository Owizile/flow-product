import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readWorkspaceExecutionProfile,
  writeWorkspaceExecutionProfile,
} from "../src/core/workspace-execution-profile";
import { executionProfileIssue } from "../src/shared/execution-profile";
import { HostMessageSchema, MessageSchema } from "../src/shared/messages";

function workspaceState() {
  const record = new Map<string, unknown>();
  const state = {
    failNextWrite: false,
    get<T>(key: string, defaultValue?: T): T {
      return (record.get(key) as T | undefined) ?? (defaultValue as T);
    },
    async update(key: string, value: unknown) {
      if (value === undefined) record.delete(key);
      else record.set(key, JSON.parse(JSON.stringify(value)));
      if (state.failNextWrite) {
        state.failNextWrite = false;
        throw new Error("storage error");
      }
    },
  };
  return state;
}

test("execution profiles restore within a single workspace and can be cleared", async () => {
  const state = workspaceState();
  const other = workspaceState();
  assert.equal(readWorkspaceExecutionProfile(state), undefined);
  const profile = { modelId: "test-model", reasoningEffort: "high" };
  await writeWorkspaceExecutionProfile(state, profile);
  assert.deepEqual(readWorkspaceExecutionProfile(state), profile);
  assert.equal(readWorkspaceExecutionProfile(other), undefined);
  await writeWorkspaceExecutionProfile(state);
  assert.equal(readWorkspaceExecutionProfile(state), undefined);
});

test("a failed profile write restores the previous Memento value", async () => {
  const state = workspaceState();
  const previous = { modelId: "test-model", reasoningEffort: "medium" };
  await writeWorkspaceExecutionProfile(state, previous);
  state.failNextWrite = true;
  await assert.rejects(
    writeWorkspaceExecutionProfile(state, {
      modelId: "test-model",
      reasoningEffort: "high",
    }),
    /storage error/,
  );
  assert.deepEqual(readWorkspaceExecutionProfile(state), previous);
});

test("profile validation retains incompatibility until the effort is corrected", () => {
  const catalog = [
    { modelId: "full", displayName: "Full", efforts: ["medium", "high"] },
    { modelId: "small", displayName: "Small", efforts: ["low"] },
  ];
  assert.equal(
    executionProfileIssue(
      { modelId: "full", reasoningEffort: "high" },
      catalog,
    ),
    undefined,
  );
  assert.match(
    executionProfileIssue(
      { modelId: "small", reasoningEffort: "high" },
      catalog,
    ) ?? "",
    /high/,
  );
  assert.equal(executionProfileIssue({ modelId: "small" }, catalog), undefined);
  assert.match(
    executionProfileIssue({ modelId: "missing" }, catalog) ?? "",
    /missing/,
  );
});

test("execution profile messages accept a model override or explicit inheritance", () => {
  const requestId = "6aedea35-63de-4d7b-b150-d6f01b846911";
  for (const profile of [
    null,
    { modelId: "test-model", reasoningEffort: "high" },
  ]) {
    assert.ok(
      MessageSchema.safeParse({
        type: "saveExecutionProfile",
        requestId,
        profile,
      }).success,
    );
    assert.ok(
      HostMessageSchema.safeParse({
        type: "executionProfileSaved",
        requestId,
        profile,
      }).success,
    );
  }
  for (const profile of [
    { reasoningEffort: "high" },
    { modelId: "test-model", token: "unexpected" },
    { modelId: " " },
  ]) {
    assert.equal(
      MessageSchema.safeParse({
        type: "saveExecutionProfile",
        requestId,
        profile,
      }).success,
      false,
    );
  }
});
