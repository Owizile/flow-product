import { test } from "node:test";
import assert from "node:assert/strict";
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
