import React, { useEffect, useRef, useState } from "react";
import type { UiPreferences } from "../shared/messages";
import { DEFAULT_PANEL_VISIBILITY } from "../shared/messages";

const panels = [
  { id: "library", label: "Библиотека" },
  { id: "inspector", label: "Свойства агента" },
  { id: "brief", label: "Общая задача" },
  { id: "execution", label: "Панель выполнения" },
] as const;

const sections = [
  { id: "appearance", label: "Внешний вид" },
  { id: "workspace", label: "Рабочая область" },
] as const;
type Section = (typeof sections)[number]["id"];

export function SettingsDialog({
  preferences,
  onChange,
  onClose,
}: {
  preferences: UiPreferences;
  onChange: (patch: Partial<UiPreferences>) => void;
  onClose: () => void;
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
        <h2 id="settings-title">Настройки</h2>
        <button onClick={onClose} aria-label="Закрыть настройки">
          Закрыть
        </button>
      </header>
      <div className="settings-body">
        <nav role="tablist" aria-label="Разделы настроек">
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
          <h3>Размер интерфейса</h3>
          <label htmlFor="interface-size">Интерфейс</label>
          <select
            id="interface-size"
            value={preferences.size}
            onChange={(event) =>
              onChange({
                size: event.currentTarget.value as UiPreferences["size"],
              })
            }
          >
            <option value="compact">Компактный</option>
            <option value="comfortable">Обычный</option>
            <option value="large">Крупный</option>
          </select>
          <p className="muted">Размер текста и элементов во всём Flow.</p>
        </section>
        <section
          id="settings-panel-workspace"
          role="tabpanel"
          aria-labelledby="settings-tab-workspace"
          hidden={section !== "workspace"}
          tabIndex={0}
        >
          <h3>Панели и холст</h3>
          <fieldset className="panel-visibility">
            <legend>Показывать панели</legend>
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
                  focusCanvas: false,
                  panelCollapsed: false,
                })
              }
            >
              Показать все панели
            </button>
          </fieldset>
          <label className="settings-option">
            <input
              type="checkbox"
              checked={preferences.focusCanvas}
              onChange={(event) =>
                onChange({ focusCanvas: event.currentTarget.checked })
              }
            />
            <span>Больше холста</span>
          </label>
          <p className="muted">
            Временно скрыть библиотеку, свойства и общую задачу. Выбор панелей в
            списке сохраняется и восстанавливается при отключении режима.
          </p>
          <label className="settings-option">
            <input
              type="checkbox"
              checked={preferences.panelCollapsed}
              onChange={(event) =>
                onChange({ panelCollapsed: event.currentTarget.checked })
              }
            />
            <span>Свернуть панель выполнения</span>
          </label>
          <p className="muted">
            Оставить только заголовок панели. Выбор «Активность», «Результаты»
            или «История» также раскрывает её.
          </p>
        </section>
      </div>
      <footer id="settings-description">
        Изменения применяются сразу и сохраняются для текущего workspace.
      </footer>
    </dialog>
  );
}
