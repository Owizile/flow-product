import { localization, localize } from "./localization";
import type { LanguagePreference } from "../shared/localization";
import React, { useEffect, useRef, useState } from "react";
import type { RuntimeTool, UiPreferences } from "../shared/messages";
import { DEFAULT_PANEL_VISIBILITY } from "../shared/messages";
import { FontSettings } from "./FontSettings";
import { ToolCapabilitiesPanel } from "./ToolCapabilitiesPanel";
import type { CodexModelOverride } from "../shared/codex-models";
import type { CodexModelCatalog } from "./CodexModelSettings";
import { ExecutionProfileSettings } from "./ExecutionProfileSettings";

const panels = [
  { id: "library", label: localize("Library") },
  { id: "inspector", label: localize("Agent properties") },
  { id: "brief", label: localize("Overall task") },
  { id: "execution", label: localize("Execution panel") },
] as const;

const sections = [
  { id: "appearance", label: localize("Appearance") },
  { id: "workspace", label: localize("Workspace") },
  { id: "execution", label: localize("Execution") },
] as const;
type Section = (typeof sections)[number]["id"];

export function SettingsDialog({
  preferences,
  language,
  languageSaving,
  languageError,
  onLanguageChange,
  tool,
  executionProfile,
  profileReady,
  profileSaving,
  profileSaveError,
  catalog,
  onChange,
  onClose,
  onSaveProfile,
  onRetryCatalog,
}: {
  preferences: UiPreferences;
  language: LanguagePreference;
  languageSaving: boolean;
  languageError?: string;
  onLanguageChange: (language: LanguagePreference) => void;
  tool?: RuntimeTool;
  executionProfile?: CodexModelOverride;
  profileReady: boolean;
  profileSaving: boolean;
  profileSaveError?: string;
  catalog: CodexModelCatalog;
  onChange: (patch: Partial<UiPreferences>) => void;
  onClose: () => void;
  onSaveProfile: (profile?: CodexModelOverride) => void;
  onRetryCatalog: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const [section, setSection] = useState<Section>("appearance");
  const visiblePanels = preferences.panels ?? DEFAULT_PANEL_VISIBILITY;
  useEffect(() => {
    const previousFocus = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected)
        previousFocus.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className="settings-dialog"
      aria-labelledby="settings-title"
      aria-describedby="settings-description"
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        const targets = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            "button, input, select, textarea, [tabindex]",
          ),
        ).filter(
          (element) =>
            element.tabIndex >= 0 &&
            !element.matches(":disabled") &&
            element.getClientRects().length > 0,
        );
        const first = targets[0],
          last = targets.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="settings-heading">
        <h2 id="settings-title">{localize("Settings")}</h2>
        <button
          onClick={onClose}
          aria-label={localize("Close settings")}
          disabled={profileSaving}
        >{localize("Close")}</button>
      </header>
      <div className="settings-body">
        <nav role="tablist" aria-label={localize("Settings sections")}>
          {sections.map((item, index) => (
            <button
              key={item.id}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              id={`settings-tab-${item.id}`}
              role="tab"
              aria-selected={section === item.id}
              aria-controls={`settings-panel-${item.id}`}
              tabIndex={section === item.id ? 0 : -1}
              onClick={() => setSection(item.id)}
              onKeyDown={(event) => {
                let next: number;
                if (event.key === "ArrowRight" || event.key === "ArrowDown")
                  next = (index + 1) % sections.length;
                else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
                  next = (index + sections.length - 1) % sections.length;
                else if (event.key === "Home") next = 0;
                else if (event.key === "End") next = sections.length - 1;
                else return;
                event.preventDefault();
                setSection(sections[next].id);
                tabs.current[next]?.focus();
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <section
          id="settings-panel-appearance"
          role="tabpanel"
          aria-labelledby="settings-tab-appearance"
          hidden={section !== "appearance"}
          tabIndex={0}
        >
          <h3>{localize("Interface size")}</h3>
          <label htmlFor="interface-size">{localize("Interface")}</label>
          <select
            id="interface-size"
            value={preferences.size}
            onChange={(event) =>
              onChange({
                size: event.currentTarget.value as UiPreferences["size"],
              })
            }
          >
            <option value="compact">{localize("Compact")}</option>
            <option value="comfortable">{localize("Comfortable")}</option>
            <option value="large">{localize("Large")}</option>
          </select>
          <p className="muted">{localize("Scale and default text size.")}</p>
          <FontSettings preferences={preferences} onChange={onChange} />
          <label htmlFor="interface-language">{localize("Interface language")}</label>
          <select
            id="interface-language"
            value={language}
            disabled={languageSaving}
            onChange={(event) => onLanguageChange(event.currentTarget.value as LanguagePreference)}
          >
            <option value="en">English</option>
            <option value="ru">Русский</option>
            <option value="auto">{localize("Follow VS Code")}</option>
          </select>
          {languageError ? (
            <p className="error-text" role="alert">{languageError}</p>
          ) : language !== localization.preference && (
            <p className="muted" role="status">{localize("Reopen Flow to apply the language change.")}</p>
          )}
        </section>
        <section
          id="settings-panel-workspace"
          role="tabpanel"
          aria-labelledby="settings-tab-workspace"
          hidden={section !== "workspace"}
          tabIndex={0}
        >
          <h3>{localize("Panels")}</h3>
          <fieldset className="panel-visibility">
            <legend>{localize("Show panels")}</legend>
            {panels.map((panel) => (
              <label className="settings-option" key={panel.id}>
                <input
                  type="checkbox"
                  checked={visiblePanels[panel.id]}
                  onChange={(event) =>
                    onChange({
                      panels: {
                        ...visiblePanels,
                        [panel.id]: event.currentTarget.checked,
                      },
                    })
                  }
                />
                <span>{panel.label}</span>
              </label>
            ))}
            <button
              type="button"
              onClick={() =>
                onChange({
                  panels: { ...DEFAULT_PANEL_VISIBILITY },
                })
              }
            >{localize("Show all panels")}</button>
          </fieldset>
        </section>
        <section
          id="settings-panel-execution"
          role="tabpanel"
          aria-labelledby="settings-tab-execution"
          hidden={section !== "execution"}
          tabIndex={0}
        >
          <ToolCapabilitiesPanel tool={tool} />
          {profileReady && (
            <ExecutionProfileSettings
              profile={executionProfile}
              catalog={catalog}
              saving={profileSaving}
              saveError={profileSaveError}
              onSave={onSaveProfile}
              onCancel={onClose}
              onRetry={onRetryCatalog}
            />
          )}
        </section>
      </div>
      <footer id="settings-description">{localize("Appearance and panel settings are saved for the current workspace.")}</footer>
    </dialog>
  );
}
