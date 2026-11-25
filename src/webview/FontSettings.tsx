import React, { useState } from "react";
import type { UiPreferences } from "../shared/messages";
import {
  INTERFACE_FONT_SIZES,
  MAX_UI_FONT_SIZE,
  MIN_UI_FONT_SIZE,
  UiFontFamilySchema,
  UiFontSizeSchema,
} from "../shared/typography";
import { UI_FONT_FAMILIES } from "./font-families";
import "./font-settings.css";

type FontPreferences = Pick<UiPreferences, "fontFamily" | "fontSize">;

export function FontSettings({
  preferences,
  onChange,
}: {
  preferences: UiPreferences;
  onChange: (patch: FontPreferences) => void;
}) {
  const [family, setFamily] = useState(preferences.fontFamily);
  const [size, setSize] = useState(preferences.fontSize?.toString() ?? "");
  const presetSize = INTERFACE_FONT_SIZES[preferences.size];
  const range = `от ${MIN_UI_FONT_SIZE} до ${MAX_UI_FONT_SIZE} px`;
  const parsedSize = UiFontSizeSchema.safeParse(
    /^\d+$/.test(size) ? Number(size) : NaN,
  );
  const invalidSize = size !== "" && !parsedSize.success;
  const fontSize = parsedSize.success ? parsedSize.data : undefined;
  const dirty =
    family !== preferences.fontFamily || fontSize !== preferences.fontSize;

  return (
    <fieldset className="font-settings">
      <legend>Шрифт интерфейса</legend>
      <div className="font-settings-fields">
        <label>
          Семейство шрифта
          <select
            value={family ?? ""}
            onChange={(event) => {
              const selected = UiFontFamilySchema.safeParse(
                event.currentTarget.value,
              );
              setFamily(selected.success ? selected.data : undefined);
            }}
          >
            <option value="">Шрифт VS Code</option>
            {UiFontFamilySchema.options.map((value) => (
              <option key={value} value={value}>
                {UI_FONT_FAMILIES[value].label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Размер текста (px)
          <input
            type="text"
            inputMode="numeric"
            value={size}
            placeholder={String(presetSize)}
            aria-invalid={invalidSize}
            aria-describedby="font-size-hint"
            onChange={(event) => setSize(event.currentTarget.value)}
          />
        </label>
      </div>
      <p
        id="font-size-hint"
        className={invalidSize ? "font-size-error" : "muted"}
        aria-live="polite"
      >
        {invalidSize
          ? `Введите целое число ${range}.`
          : `Целое число ${range}. Пустое поле использует размер интерфейса.`}
      </p>
      <div className="font-preview">
        <span className="muted">Предпросмотр</span>
        <p
          style={{
            fontFamily: family
              ? UI_FONT_FAMILIES[family].css
              : "var(--flow-default-font-family)",
            fontSize: `${invalidSize ? (preferences.fontSize ?? presetSize) : (fontSize ?? presetSize)}px`,
          }}
        >
          План процесса · У агента 3 задачи
        </p>
      </div>
      <button
        type="button"
        disabled={!dirty || invalidSize}
        onClick={() => onChange({ fontFamily: family, fontSize })}
      >
        Применить шрифт
      </button>
    </fieldset>
  );
}
