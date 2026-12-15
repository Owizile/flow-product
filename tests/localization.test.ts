import assert from "node:assert/strict";
import { test } from "node:test";
import english from "../l10n/bundle.l10n.json";
import russian from "../l10n/bundle.l10n.ru.json";
import {
  applyLocalization,
  localize,
  resolveLocalization,
} from "../src/shared/localization";

test("Flow defaults to English and supports a separate Russian language", () => {
  applyLocalization(resolveLocalization(undefined, "ru"));
  assert.equal(localize("Settings"), "Settings");
  applyLocalization(resolveLocalization("en", "ru", russian));
  assert.equal(localize("Settings"), "Settings");
  applyLocalization(resolveLocalization("ru", "en"));
  assert.equal(localize("Settings"), "Настройки");
  assert.equal(localize("Invalid field “{0}”.", "task"), "Некорректное поле «task».");
});

test("Flow can inherit a regional locale or a contributed VS Code language pack", () => {
  const regional = resolveLocalization("auto", "ru_RU");
  assert.equal(regional.locale, "ru-RU");
  applyLocalization(regional);
  assert.equal(localize("Settings"), "Настройки");
  const contributed = resolveLocalization("auto", "fr", { Settings: "Paramètres" });
  assert.equal(contributed.locale, "fr");
  applyLocalization(contributed);
  assert.equal(localize("Settings"), "Paramètres");
  assert.equal(localize("English"), "English");
  applyLocalization(resolveLocalization("auto", "fr"));
  assert.equal(localize("Settings"), "Settings");
});

test("the built-in packages have the same keys and interpolation arguments", () => {
  assert.deepEqual(Object.keys(english).sort(), Object.keys(russian).sort());
  for (const [source, translation] of Object.entries(russian)) {
    const placeholders = (value: string) => [...new Set(value.match(/\{\d+\}/g))].sort();
    assert.deepEqual(placeholders(translation), placeholders(source), source);
  }
});
