import assert from "node:assert/strict";
import { test } from "node:test";
import english from "../l10n/bundle.l10n.json";
import russian from "../l10n/bundle.l10n.ru.json";
import {
  applyLocalization,
  localize,
  resolveLanguage,
} from "../src/shared/localization";

test("Flow defaults to English and supports a separate Russian language", () => {
  applyLocalization(resolveLanguage(undefined));
  assert.equal(localize("Settings"), "Settings");
  applyLocalization(resolveLanguage("en"));
  assert.equal(localize("Settings"), "Settings");
  applyLocalization(resolveLanguage("ru"));
  assert.equal(localize("Settings"), "Настройки");
  assert.equal(localize("Invalid field “{0}”.", "task"), "Некорректное поле «task».");
});

test("legacy and unsupported language preferences fall back to English", () => {
  for (const preference of ["auto", "fr", "ru-RU"]) {
    applyLocalization(resolveLanguage(preference));
    assert.equal(localize("Settings"), "Settings");
  }
});

test("the built-in packages have the same keys and interpolation arguments", () => {
  assert.deepEqual(Object.keys(english).sort(), Object.keys(russian).sort());
  for (const [source, translation] of Object.entries(russian)) {
    const placeholders = (value: string) => [...new Set(value.match(/\{\d+\}/g))].sort();
    assert.deepEqual(placeholders(translation), placeholders(source), source);
  }
});
