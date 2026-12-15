import { localize } from "./localization";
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
  const range = localize("from {0} to {1} px", MIN_UI_FONT_SIZE, MAX_UI_FONT_SIZE);
  const parsedSize = UiFontSizeSchema.safeParse(
    /^\d+$/.test(size) ? Number(size) : NaN,
  );
  const invalidSize = size !== "" && !parsedSize.success;
  const fontSize = parsedSize.success ? parsedSize.data : undefined;
  const dirty =
    family !== preferences.fontFamily || fontSize !== preferences.fontSize;

  return (
    <fieldset className="font-settings">
      <legend>{localize("Interface font")}</legend>
      <div className="font-settings-fields">
        <label>{localize("Font family")}<select
            value={family ?? ""}
            onChange={(event) => {
              const selected = UiFontFamilySchema.safeParse(
                event.currentTarget.value,
              );
              setFamily(selected.success ? selected.data : undefined);
            }}
          >
            <option value="">{localize("VS Code font")}</option>
            {UiFontFamilySchema.options.map((value) => (
              <option key={value} value={value}>
                {UI_FONT_FAMILIES[value].label}
              </option>
            ))}
          </select>
        </label>
        <label>{localize("Text size (px)")}<input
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
          ? localize("Enter a whole number {0}.", range)
          : localize("A whole number {0}. Leave blank to use the interface size.", range)}
      </p>
      <div className="font-preview">
        <span className="muted">{localize("Preview")}</span>
        <p
          style={{
            fontFamily: family
              ? UI_FONT_FAMILIES[family].css
              : "var(--flow-default-font-family)",
            fontSize: `${invalidSize ? (preferences.fontSize ?? presetSize) : (fontSize ?? presetSize)}px`,
          }}
        >{localize("Process plan · Agent has 3 tasks")}</p>
      </div>
      <button
        type="button"
        disabled={!dirty || invalidSize}
        onClick={() => onChange({ fontFamily: family, fontSize })}
      >{localize("Apply font")}</button>
    </fieldset>
  );
}
