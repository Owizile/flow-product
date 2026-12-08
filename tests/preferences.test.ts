import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readWorkspacePreferences,
  writeWorkspacePreferences,
} from "../src/core/workspace-preferences";
import {
  DEFAULT_PANEL_VISIBILITY,
  MessageSchema,
  UiPreferencesSchema,
  normalizePanelPreferences,
} from "../src/shared/messages";

test("legacy panel modes migrate to independently editable visibility", () => {
  const migrated = normalizePanelPreferences(
    UiPreferencesSchema.parse({ focusCanvas: true, panelCollapsed: true }),
  );
  assert.deepEqual(migrated.panels, {
    library: false,
    inspector: false,
    brief: false,
    execution: false,
  });
  assert.equal(migrated.focusCanvas, false);
  assert.equal(migrated.panelCollapsed, false);
  assert.deepEqual(normalizePanelPreferences(migrated), migrated);
});

test("explicit panel choices take precedence over retired flags", () => {
  const migrated = normalizePanelPreferences(
    UiPreferencesSchema.parse({
      focusCanvas: true,
      panelCollapsed: true,
      panels: { library: true, execution: true },
    }),
  );
  assert.deepEqual(migrated.panels, DEFAULT_PANEL_VISIBILITY);
  assert.equal(migrated.focusCanvas, false);
  assert.equal(migrated.panelCollapsed, false);
});

test("workspace preferences migrate once and restore the saved layout on reopen", async () => {
  const record = new Map<string, unknown>([
    [
      "flow.uiPreferences",
      {
        focusCanvas: true,
        panelCollapsed: true,
        fontFamily: "mono",
        fontSize: 18,
        layout: {
          sidePanels: "swapped",
          executionPosition: "top",
          libraryWidth: 350,
          inspectorWidth: 310,
        },
      },
    ],
  ]);
  let writes = 0;
  const state = {
    get<T>(key: string, defaultValue?: T): T {
      return (record.get(key) as T | undefined) ?? (defaultValue as T);
    },
    async update(key: string, value: unknown) {
      writes++;
      record.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
  const otherWorkspace = {
    get<T>(_key: string, defaultValue?: T): T {
      return defaultValue as T;
    },
    async update() {
      assert.fail("Opening a clean workspace should not write preferences");
    },
  };
  assert.equal(await readWorkspacePreferences(otherWorkspace), undefined);

  const migrated = await readWorkspacePreferences(state);
  assert.ok(migrated);
  assert.deepEqual(migrated.panels, {
    library: false,
    inspector: false,
    brief: false,
    execution: false,
  });
  assert.equal(migrated.fontFamily, "mono");
  assert.equal(migrated.fontSize, 18);
  assert.deepEqual(migrated.layout, {
    libraryWidth: 350,
    inspectorWidth: 310,
  });
  assert.deepEqual(await readWorkspacePreferences(state), migrated);
  assert.equal(writes, 1);

  const layout = { libraryWidth: 325, executionHeight: 295 };
  await writeWorkspacePreferences(state, { ...migrated, layout });
  assert.deepEqual(await readWorkspacePreferences(state), {
    ...migrated,
    layout,
  });
  assert.equal(await readWorkspacePreferences(otherWorkspace), undefined);

  await writeWorkspacePreferences(state, {
    ...migrated,
    layout: undefined,
    panels: DEFAULT_PANEL_VISIBILITY,
  });
  const reset = await readWorkspacePreferences(state);
  assert.equal(reset?.layout, undefined);
  assert.deepEqual(reset?.panels, DEFAULT_PANEL_VISIBILITY);
  assert.equal(reset?.fontFamily, "mono");
  assert.equal(reset?.fontSize, 18);
  assert.equal(writes, 3);
});

test("legacy preferences preserve their shape and inherit visible panels", () => {
  const old = { size: "large", focusCanvas: true, panelCollapsed: true };
  const parsed = UiPreferencesSchema.parse(old);
  assert.deepEqual(parsed, old);
  assert.deepEqual(parsed.panels ?? DEFAULT_PANEL_VISIBILITY, {
    library: true,
    inspector: true,
    brief: true,
    execution: true,
  });
});

test("preferences messages validate panel selections at the host boundary", () => {
  const parsed = MessageSchema.parse({
    type: "preferences",
    preferences: { panels: { library: false } },
  });
  assert.equal(parsed.type, "preferences");
  if (parsed.type === "preferences")
    assert.deepEqual(parsed.preferences.panels, {
      library: false,
      inspector: true,
      brief: true,
      execution: true,
    });
  for (const panels of [{ library: "false" }, { unknownPanel: false }, null]) {
    assert.equal(
      MessageSchema.safeParse({ type: "preferences", preferences: { panels } })
        .success,
      false,
    );
  }
});

test("preferences carry only supported font families and integer sizes from 12 to 24", () => {
  for (const [fontFamily, fontSize] of [
    ["sans", 12],
    ["serif", 24],
    ["mono", 18],
  ] as const) {
    const preferences = { fontFamily, fontSize };
    const message = MessageSchema.parse({ type: "preferences", preferences });
    assert.equal(message.type, "preferences");
    if (message.type === "preferences") {
      const normalized = normalizePanelPreferences(message.preferences);
      assert.equal(normalized.fontFamily, fontFamily);
      assert.equal(normalized.fontSize, fontSize);
    }
  }
  for (const preferences of [
    { fontFamily: "unknown" },
    { fontSize: 11 },
    { fontSize: 25 },
    { fontSize: 16.5 },
    { fontSize: "18" },
  ]) {
    assert.equal(
      MessageSchema.safeParse({ type: "preferences", preferences }).success,
      false,
    );
  }
});
