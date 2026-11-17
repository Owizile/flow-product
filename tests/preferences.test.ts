import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PANEL_VISIBILITY,
  MessageSchema,
  UiPreferencesSchema,
} from "../src/shared/messages";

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
