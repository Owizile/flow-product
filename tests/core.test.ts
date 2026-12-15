import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import * as TOML from "@iarna/toml";
import {
  createWorkflow,
  STAGES,
  validateWorkflow,
  WorkflowSchema,
  type StageResult,
  type FlowEvent,
} from "../src/shared/model";
import { MessageSchema } from "../src/shared/messages";
import { CODEX_DEFAULT_PROVIDER } from "../src/shared/codex-models";
import { graphFromWaterfall } from "../src/shared/workflow-graph";
import { CharacterRepository } from "../src/core/characters";
import { compilePrompt } from "../src/core/prompt";
import { WorkspaceStore, inside } from "../src/core/storage";
import { RunOrchestrator, loadSkills } from "../src/core/orchestrator";
import { FakeToolAdapter } from "../src/core/fake-tool-adapter";
import type {
  ToolAdapter,
  ToolExecutionOutcome,
  ToolExecutionRequest,
} from "../src/shared/tool-adapter";

function workflow() {
  const w = createWorkflow(randomUUID);
  w.task = "Учебный проект";
  return w;
}
test("characters: uploaded avatar persists across selection changes, workflow save and repository recreation", async () => {
  const f = await fixture();
  try {
    const source = path.join(f.root, "my-character.png");
    await fs.writeFile(
      source,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6mvkAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    const character = await new CharacterRepository(f.store).import(source);
    const w = workflow();
    (w.nodes[0] as any).iconPath = character.path;
    await f.store.saveWorkflow(w);
    const loaded = await f.store.readWorkflow(
      `.waterfall-flow/workflows/${w.id}.json`,
    );
    assert.equal((loaded.nodes[0] as any).iconPath, character.path);
    delete (loaded.nodes[0] as any).iconPath;
    await f.store.saveWorkflow(loaded);
    const gallery = await new CharacterRepository(
      new WorkspaceStore(f.root),
    ).list();
    assert.deepEqual(gallery, [character]);
    assert.equal(gallery[0].name, "my-character.png");
  } finally {
    await f.cleanup();
  }
});
test("characters: legacy imports are discoverable and invalid content is rejected", async () => {
  const f = await fixture();
  try {
    await fs.mkdir(path.join(f.root, ".waterfall-flow/assets"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(f.root, ".waterfall-flow/assets", "old.png"),
      Buffer.from("89504e470d0a1a0a", "hex"),
    );
    const repo = new CharacterRepository(f.store);
    assert.equal((await repo.list()).length, 1);
    const invalid = path.join(f.root, "invalid.png");
    await fs.writeFile(invalid, "not an image");
    await assert.rejects(repo.import(invalid), /PNG/);
    assert.equal((await repo.list()).length, 1);
  } finally {
    await f.cleanup();
  }
});
async function fixture() {
  const parent = path.resolve(".test/tmp");
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.mkdtemp(path.join(parent, "flow-"));
  await fs.mkdir(path.join(root, ".codex", "agents"), { recursive: true });
  for (const s of STAGES)
    await fs.copyFile(
      path.resolve("resources/agents", `${s.role}.toml`),
      path.join(root, ".codex/agents", `${s.role}.toml`),
    );
  return {
    root,
    store: new WorkspaceStore(root),
    async cleanup() {
      const real = await fs.realpath(root);
      if (!real.startsWith(parent + path.sep))
        throw new Error("Unsafe cleanup target");
      await fs.rm(real, { recursive: true, force: true });
    },
  };
}
function adapter(
  behavior?: (
    input: ToolExecutionRequest,
    emit: (e: FlowEvent) => void,
    signal: AbortSignal,
    result: StageResult,
    number: number,
  ) => Promise<ToolExecutionOutcome>,
  root = "",
): ToolAdapter {
  let number = 0;
  return {
    descriptor: new FakeToolAdapter({ outcome: "wait-for-cancel" }).descriptor,
    async execute(input, { emit, signal }) {
      number++;
      const ids = JSON.parse(
        /Identifiers: (\{[^\n]+\})/.exec(input.prompt)![1],
      );
      const dir = /directory: ([^\n]+)/.exec(input.prompt)![1];
      const files = JSON.parse(
        /basenames: (\[[^\n]+\])/.exec(input.prompt)![1],
      ) as string[];
      for (const name of files)
        await fs.writeFile(
          path.join(root, dir, name),
          "Actual test fixture artifact",
        );
      const result: StageResult = {
        ...ids,
        outcome: "completed",
        summary: "fixture",
        artifacts: files.map((name) => ({
          path: `${dir}/${name}`,
          description: name,
        })),
        checks: [
          {
            name: "fixture check",
            result: "passed",
            evidence: "controlled fake, not a real Codex run",
          },
        ],
        blockers: [],
        handoff: "next",
      };
      return behavior
        ? behavior(input, emit, signal, result, number)
        : { status: "completed", result, sawSubagent: true };
    },
  };
}

test("T01: correct graph; reject missing, cycle, role mismatch and reversed skill", () => {
  const w = workflow();
  assert.deepEqual(validateWorkflow(w), []);
  const missing = structuredClone(w);
  missing.nodes.pop();
  assert.ok(validateWorkflow(missing).length);
  const cycle = structuredClone(w);
  cycle.edges[4].target = "requirements";
  assert.ok(validateWorkflow(cycle).length);
  const wrong = structuredClone(w);
  (wrong.nodes[0] as any).role = "wf_quality";
  assert.ok(validateWorkflow(wrong).length);
  const duplicate = structuredClone(w);
  duplicate.nodes.push(duplicate.nodes[0]);
  assert.ok(validateWorkflow(duplicate).length);
  const skill = structuredClone(w);
  skill.nodes.push({
    id: "skill",
    type: "skill",
    label: "test",
    skillPath: "SKILL.md",
    position: { x: 0, y: 0 },
  });
  skill.edges.push({
    id: "skill-edge",
    source: "requirements",
    target: "skill",
    type: "uses-skill",
  });
  assert.ok(validateWorkflow(skill).length);
});
test("T01: unknown versions and malformed messages rejected", () => {
  assert.throws(() =>
    WorkflowSchema.parse({ ...workflow(), schemaVersion: 2 }),
  );
  assert.equal(
    MessageSchema.safeParse({ type: "stop", command: "rm" }).success,
    false,
  );
  assert.equal(
    MessageSchema.safeParse({ type: "arbitrary-shell", command: "echo" })
      .success,
    false,
  );
  assert.equal(
    MessageSchema.safeParse({ type: "play", workflow: workflow() }).success,
    true,
  );
});
test("A-01/02/03: six valid TOMLs; translations outside agent discovery", async () => {
  const files = (await fs.readdir("resources/agents")).filter((n) =>
    n.endsWith(".toml"),
  );
  assert.equal(files.length, 6);
  for (const stage of STAGES) {
    const conf = TOML.parse(
      await fs.readFile(`resources/agents/${stage.role}.toml`, "utf8"),
    );
    assert.equal(conf.name, stage.role);
    assert.match(conf.developer_instructions as string, /StageResult/);
    assert.match(
      conf.developer_instructions as string,
      /delegation policy supplied by Flow/,
    );
    const ru = await fs.readFile(`docs/agents/ru/${stage.role}_ru.md`, "utf8");
    assert.ok(ru.includes("blocked"));
  }
  assert.equal(
    (await fs.readdir(".codex/agents")).filter((n) => n.includes("_ru")).length,
    0,
  );
});
test("delegation: per-node policy survives persistence and is included in delegated stage context", async () => {
  const f = await fixture();
  try {
    const w = workflow();
    const node = w.nodes[0];
    assert.equal(node.type, "agent");
    if (node.type !== "agent") throw new Error("Expected an agent");
    const prompt = () =>
      compilePrompt(
        w,
        node,
        STAGES[0],
        { id: "run" },
        { id: "attempt" },
        "reports",
        [],
        "Boundaries: Do not spawn additional agents, start another stage.",
      );
    assert.equal(node.allowDelegation, undefined);
    assert.match(prompt(), /Delegation policy: Do not spawn additional agents/);
    assert.match(prompt(), /at least one REAL native subagent/);
    assert.doesNotMatch(
      prompt(),
      /exactly one REAL native subagent|do not create a second subagent/,
    );
    node.allowDelegation = true;
    const enabled = prompt();
    assert.match(
      enabled,
      /Delegation policy: You MAY spawn additional native subagents/,
    );
    assert.match(enabled, /use a generic native agent instead/);
    assert.doesNotMatch(enabled, /Boundaries: Do not spawn additional agents/);
    await f.store.saveWorkflow(w);
    const loaded = await f.store.readWorkflow(
      `.waterfall-flow/workflows/${w.id}.json`,
    );
    assert.deepEqual(loaded, w);
    node.allowDelegation = false;
    assert.match(prompt(), /Delegation policy: Do not spawn additional agents/);
    assert.equal(
      WorkflowSchema.safeParse({
        ...w,
        nodes: [{ ...node, allowDelegation: "yes" }],
      }).success,
      false,
    );
  } finally {
    await f.cleanup();
  }
});
test("T02: persistence roundtrip, damaged/unknown schema does not get overwritten", async () => {
  const f = await fixture();
  try {
    const w = workflow();
    await f.store.saveWorkflow(w);
    assert.deepEqual(
      await f.store.readWorkflow(`.waterfall-flow/workflows/${w.id}.json`),
      w,
    );
    await fs.writeFile(path.join(f.root, "bad.json"), "{bad");
    await assert.rejects(f.store.readWorkflow("bad.json"));
    await fs.writeFile(
      path.join(f.root, "future.json"),
      JSON.stringify({ ...w, schemaVersion: 9 }),
    );
    await assert.rejects(f.store.readWorkflow("future.json"));
    assert.match(
      await fs.readFile(path.join(f.root, "future.json"), "utf8"),
      /"schemaVersion":9/,
    );
  } finally {
    await f.cleanup();
  }
});
test("T04: six sequential accepted stages, valid artifacts, immutable snapshot", async () => {
  const f = await fixture();
  try {
    const w = workflow();
    const orch = new RunOrchestrator(f.store, adapter(undefined, f.root));
    const promise = orch.start(w);
    w.name = "changed after start";
    const run = await promise;
    assert.equal(run.status, "completed");
    assert.equal(run.snapshot.name, "New process");
    assert.deepEqual(
      run.attempts.map((a) => a.stageId),
      STAGES.map((s) => s.id),
    );
    assert.equal(run.attempts.length, 6);
    assert.equal(orch.active, false);
    const history = await f.store.history();
    assert.equal(history[0].status, "completed");
  } finally {
    await f.cleanup();
  }
});
test("Waterfall preserves a per-stage Codex model in storage, snapshots and execution", async (t) => {
  const f = await fixture();
  t.after(() => f.cleanup());
  const w = workflow();
  const first = w.nodes.find((node) => node.id === "requirements");
  assert.ok(first?.type === "agent");
  const override = { modelId: "selected-model", reasoningEffort: "high" };
  first.codexModel = override;
  await f.store.saveWorkflow(w);
  const reopened = await f.store.readWorkflow(
    `.waterfall-flow/workflows/${w.id}.json`,
  );
  assert.deepEqual(reopened.nodes, w.nodes);
  const converted = graphFromWaterfall(reopened).nodes.find(
    (node) => node.id === first.id,
  );
  assert.ok(converted?.type === "agent");
  assert.deepEqual(converted.codexModel, override);

  const requests: ToolExecutionRequest[] = [];
  const runtime = adapter(async (request, _emit, _signal, result) => {
    requests.push(request);
    return { status: "completed", result, sawSubagent: true };
  }, f.root);
  const run = await new RunOrchestrator(f.store, runtime).start(reopened);
  assert.equal(run.status, "completed");
  assert.equal(requests.length, STAGES.length);
  assert.deepEqual(requests[0].model, {
    ...override,
    providerId: CODEX_DEFAULT_PROVIDER,
  });
  assert.ok(requests.slice(1).every((request) => !("model" in request)));
  assert.deepEqual((await f.store.history())[0].snapshot, reopened);
});
test("T05: failed gate stops before next agent (checks and missing file)", async () => {
  for (const bad of ["check", "artifact", "identity", "native"]) {
    const f = await fixture();
    try {
      let calls = 0;
      const fake = adapter(async (_i, _e, _s, r) => {
        calls++;
        if (bad === "check") r.checks[0].result = "not_run";
        if (bad === "artifact") r.artifacts.pop();
        if (bad === "identity") r.runId = "wrong";
        return {
          status: "completed",
          result: r,
          sawSubagent: bad !== "native",
        };
      }, f.root);
      const run = await new RunOrchestrator(f.store, fake).start(workflow());
      assert.equal(run.status, "failed", bad);
      assert.equal(calls, 1, bad);
    } finally {
      await f.cleanup();
    }
  }
});
test("T05: explicit blocked outcome persisted and does not advance", async () => {
  const f = await fixture();
  try {
    let calls = 0;
    const run = await new RunOrchestrator(
      f.store,
      adapter(async (_i, _e, _s, r) => {
        calls++;
        r.outcome = "blocked";
        r.blockers = ["missing input"];
        return { status: "completed", result: r, sawSubagent: true };
      }, f.root),
    ).start(workflow());
    assert.equal(run.status, "blocked");
    assert.equal(calls, 1);
    const a = run.attempts[0];
    const result = JSON.parse(
      await fs.readFile(
        path.join(f.root, f.store.attemptDir(run, a), "result.json"),
        "utf8",
      ),
    );
    assert.equal(result.outcome, "blocked");
  } finally {
    await f.cleanup();
  }
});
test("T04/T06: mutex and Stop while executing; no next stage", async () => {
  const f = await fixture();
  try {
    let entered!: () => void;
    const ready = new Promise<void>((r) => (entered = r));
    const fake = adapter(async (_i, _e, signal) => {
      entered();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
      return {
        status: "cancelled",
        cancellation: { reason: "requested" },
        sawSubagent: true,
      };
    }, f.root);
    const orch = new RunOrchestrator(f.store, fake);
    const done = orch.start(workflow());
    await ready;
    await assert.rejects(orch.start(workflow()), /already running/);
    orch.stop();
    const run = await done;
    assert.equal(run.status, "cancelled");
    assert.equal(run.attempts.length, 1);
    assert.equal(orch.active, false);
  } finally {
    await f.cleanup();
  }
});
test("T06: transport failure means interrupted, not cancelled", async () => {
  const f = await fixture();
  try {
    const run = await new RunOrchestrator(
      f.store,
      adapter(async () => {
        return {
          status: "failed",
          error: { code: "transport_interrupted", message: "lost" },
          sawSubagent: false,
        };
      }, f.root),
    ).start(workflow());
    assert.equal(run.status, "interrupted");
    assert.equal(run.attempts[0].unknownTime, true);
  } finally {
    await f.cleanup();
  }
});
test("T07: explicit revision reuses only verified predecessors; repeated revision works", async () => {
  const f = await fixture();
  try {
    const orch = new RunOrchestrator(f.store, adapter(undefined, f.root));
    const first = await orch.start(workflow());
    const second = await orch.start(first.snapshot, first, "quality");
    const third = await orch.start(second.snapshot, second, "deployment");
    assert.equal(second.status, "completed", second.error);
    assert.equal(third.status, "completed", third.error);
    assert.equal(second.revisionOf, first.id);
    assert.equal(second.attempts[0].id, first.attempts[0].id);
    assert.notEqual(second.attempts[3].id, first.attempts[3].id);
    assert.equal((await f.store.history()).length, 3);
  } finally {
    await f.cleanup();
  }
});
test("T07: changed snapshot and missing predecessor prevent revision", async () => {
  const f = await fixture();
  try {
    const orch = new RunOrchestrator(f.store, adapter(undefined, f.root));
    const first = await orch.start(workflow());
    await assert.rejects(
      orch.start({ ...first.snapshot, name: "different" }, first, "quality"),
      /original snapshot/,
    );
    const a = first.attempts[0];
    await fs.unlink(path.join(f.root, a.result!.artifacts[0].path));
    const next = await orch.start(first.snapshot, first, "quality");
    assert.equal(next.status, "failed");
    assert.equal(next.attempts.length, 0);
  } finally {
    await f.cleanup();
  }
});
test("start from stage: fresh run executes only selected stage and successors without inventing predecessor completion", async () => {
  const f = await fixture();
  try {
    const prompts: string[] = [];
    const orch = new RunOrchestrator(
      f.store,
      adapter(async (i, _e, _s, result) => {
        prompts.push(i.prompt);
        return { status: "completed", result, sawSubagent: true };
      }, f.root),
    );
    const run = await orch.start(workflow(), undefined, "quality", true);
    assert.equal(run.status, "completed", run.error);
    assert.equal(run.startStage, "quality");
    assert.deepEqual(
      run.attempts.map((a) => a.stageId),
      ["quality", "deployment", "maintenance"],
    );
    assert.equal(prompts.length, 3);
    assert.match(prompts[0], /Earlier stages.*were NOT executed or accepted/);
    assert.equal((await f.store.history())[0].startStage, "quality");
    await assert.rejects(
      orch.start(workflow(), undefined, "unknown", true),
      /restart point/,
    );
  } finally {
    await f.cleanup();
  }
});
test("start from stage: failed attempt artifacts are offered for recovery and only accepted predecessors are reused", async () => {
  const f = await fixture();
  try {
    const first = await new RunOrchestrator(
      f.store,
      adapter(async (_i, _e, _s, result, number) => {
        if (number === 2) throw new Error("Lost final agent notification");
        return { status: "completed", result, sawSubagent: true };
      }, f.root),
    ).start(workflow());
    const prompts: string[] = [];
    const orch = new RunOrchestrator(
      f.store,
      adapter(async (i, _e, _s, result) => {
        prompts.push(i.prompt);
        return { status: "completed", result, sawSubagent: true };
      }, f.root),
    );
    const resumed = await orch.start(
      first.snapshot,
      first,
      "architecture",
      true,
    );
    assert.equal(resumed.status, "completed", resumed.error);
    assert.equal(resumed.attempts[0].id, first.attempts[0].id);
    assert.ok(
      prompts[0].includes(
        `${f.store.attemptDir(first, first.attempts[1])}/artifacts`,
      ),
    );
    assert.match(
      prompts[0],
      /recovery material, not accepted predecessor inputs/,
    );
    const skipped = await orch.start(
      first.snapshot,
      first,
      "implementation",
      true,
    );
    assert.equal(skipped.status, "completed", skipped.error);
    assert.equal(
      skipped.attempts.some((a) => a.stageId === "architecture"),
      false,
    );
    assert.equal(skipped.attempts[0].inheritedFrom, first.id);
    await fs.unlink(
      path.join(f.root, first.attempts[0].result!.artifacts[0].path),
    );
    const withoutReports = await orch.start(
      first.snapshot,
      first,
      "quality",
      true,
    );
    assert.equal(withoutReports.status, "completed", withoutReports.error);
    assert.deepEqual(
      withoutReports.attempts.map((a) => a.stageId),
      ["quality", "deployment", "maintenance"],
    );
  } finally {
    await f.cleanup();
  }
});
test("T08: duplicates and previous attempts ignored; waiting excluded from observed time", async () => {
  const f = await fixture();
  try {
    const fake = adapter(async (i, emit, _s, r, n) => {
      const base = { runId: i.runId, nodeId: i.nodeId, attemptId: i.attemptId };
      emit({
        ...base,
        eventId: `start-${n}`,
        kind: "running",
        message: "start",
        at: 100,
      });
      emit({
        ...base,
        eventId: `wait-${n}`,
        kind: "waiting_input",
        message: "wait",
        at: 250,
      });
      emit({
        ...base,
        eventId: `wait-${n}`,
        kind: "running",
        message: "duplicate",
        at: 300,
      });
      emit({
        ...base,
        attemptId: "stale",
        eventId: `late-${n}`,
        kind: "running",
        message: "late",
        at: 350,
      });
      return { status: "completed", result: r, sawSubagent: true };
    }, f.root);
    const run = await new RunOrchestrator(f.store, fake).start(workflow());
    assert.equal(run.status, "completed");
    assert.ok(run.attempts.every((a) => a.observedMs === 150));
    const events = await f.store.events(run.id);
    assert.equal(events.length, 12);
    assert.ok(!events.some((e) => e.message === "late"));
  } finally {
    await f.cleanup();
  }
});
test("T09: restart recovers unfinished attempts as interrupted", async () => {
  const f = await fixture();
  try {
    const run = await new RunOrchestrator(
      f.store,
      adapter(undefined, f.root),
    ).start(workflow());
    run.status = "running";
    run.attempts[5].status = "running";
    await f.store.saveRun(run);
    const recovered = await f.store.history(true);
    assert.equal(recovered[0].status, "interrupted");
    assert.equal(recovered[0].attempts[5].status, "interrupted");
    assert.equal(recovered[0].attempts[5].unknownTime, true);
  } finally {
    await f.cleanup();
  }
});
test("T03: traversal and symbolic-link escape blocked", async () => {
  const f = await fixture();
  const outside = await fixture();
  try {
    await assert.rejects(inside(f.root, "../escape", false), /outside the workspace/);
    await fs.symlink(outside.root, path.join(f.root, "escape"), "junction");
    await assert.rejects(inside(f.root, "escape"), /symbolic link/i);
    await assert.rejects(
      inside(f.root, "escape/new/file.json", false),
      /symbolic link/i,
    );
  } finally {
    await fs.unlink(path.join(f.root, "escape")).catch(() => {});
    await f.cleanup();
    await outside.cleanup();
  }
});
test("B-R09: skill metadata checked; missing and malformed skills fail", async () => {
  const f = await fixture();
  try {
    const w = workflow();
    w.nodes.push({
      id: "s",
      type: "skill",
      label: "demo",
      skillPath: "SKILL.md",
      position: { x: 0, y: 0 },
    });
    await assert.rejects(loadSkills(f.root, w));
    await fs.writeFile(path.join(f.root, "SKILL.md"), "No metadata");
    await assert.rejects(loadSkills(f.root, w), /front matter/);
    await fs.writeFile(
      path.join(f.root, "SKILL.md"),
      "---\n---\nname: demo\ndescription: Metadata outside the header\n---",
    );
    await assert.rejects(loadSkills(f.root, w), /front matter/);
    await fs.writeFile(
      path.join(f.root, "SKILL.md"),
      "---\nname: demo\ndescription: A test skill\n---\nInstructions",
    );
    const selected = await loadSkills(f.root, w);
    assert.equal(selected[0].name, "demo");
  } finally {
    await f.cleanup();
  }
});
test("T02: save refuses to overwrite an unknown existing schema version", async () => {
  const f = await fixture();
  try {
    const w = workflow();
    await f.store.saveWorkflow(w);
    const file = path.join(f.root, ".waterfall-flow/workflows", w.id + ".json");
    const future = JSON.stringify({ ...w, schemaVersion: 77 });
    await fs.writeFile(file, future);
    await assert.rejects(f.store.saveWorkflow(w));
    assert.equal(await fs.readFile(file, "utf8"), future);
  } finally {
    await f.cleanup();
  }
});
test("T05: useful blocked result is preserved when delegation is unavailable", async () => {
  const f = await fixture();
  try {
    const run = await new RunOrchestrator(
      f.store,
      adapter(async (_i, _e, _s, r) => {
        r.outcome = "blocked";
        r.blockers = ["Native spawning unavailable"];
        return { status: "completed", result: r, sawSubagent: false };
      }, f.root),
    ).start(workflow());
    assert.equal(run.status, "blocked");
    assert.match(run.attempts[0].result!.blockers[0], /unavailable/);
  } finally {
    await f.cleanup();
  }
});
test("T06: Stop during manual stage approval cancels without advancing", async () => {
  const f = await fixture();
  try {
    let waiting!: () => void;
    const reached = new Promise<void>((r) => (waiting = r));
    const orch = new RunOrchestrator(
      f.store,
      adapter(undefined, f.root),
      async (_m, signal) => {
        waiting();
        await new Promise<void>((r) =>
          signal.addEventListener("abort", () => r(), { once: true }),
        );
        return false;
      },
    );
    const w = workflow();
    w.manualApproval = true;
    const pending = orch.start(w);
    await reached;
    orch.stop();
    const run = await pending;
    assert.equal(run.status, "cancelled");
    assert.equal(run.attempts.length, 1);
  } finally {
    await f.cleanup();
  }
});
test("T05: preparation failure marks the node failed instead of leaving queued", async () => {
  const f = await fixture();
  try {
    f.store.prepareAttempt = async () => {
      throw new Error("disk unavailable");
    };
    const run = await new RunOrchestrator(
      f.store,
      adapter(undefined, f.root),
    ).start(workflow());
    assert.equal(run.status, "failed");
    assert.equal(run.attempts[0].status, "failed");
    assert.equal(run.attempts[0].failurePhase, "preparation");
    assert.equal(run.attempts.length, 1);
  } finally {
    await f.cleanup();
  }
});
