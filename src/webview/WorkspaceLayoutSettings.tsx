import React, { useEffect, useState } from "react";
import type { UiPreferences } from "../shared/messages";
import {
  WORKSPACE_LAYOUT_DIMENSIONS,
  type WorkspaceLayout,
} from "../shared/workspace-layout";

const dimensions = [
  {
    key: "libraryWidth",
    label: "Ширина библиотеки",
    css: "--flow-library-width",
  },
  {
    key: "inspectorWidth",
    label: "Ширина инспектора",
    css: "--flow-inspector-width",
  },
  {
    key: "executionHeight",
    label: "Высота панели выполнения",
    css: "--flow-execution-height",
  },
  {
    key: "briefHeight",
    label: "Высота поля общей задачи",
    css: "--flow-brief-height",
  },
] as const;

export function workspaceLayoutStyle(
  layout?: WorkspaceLayout,
): React.CSSProperties {
  return Object.fromEntries(
    dimensions.flatMap(({ key, css }) =>
      layout?.[key] === undefined ? [] : [[css, `${layout[key]}px`]],
    ),
  );
}

export function WorkspaceLayoutSettings({
  layout,
  visiblePanels,
  onApply,
  onReset,
}: {
  layout?: WorkspaceLayout;
  visiblePanels: NonNullable<UiPreferences["panels"]>;
  onApply: (layout: WorkspaceLayout | undefined) => void;
  onReset: () => void;
}) {
  const [draft, setDraft] = useState<WorkspaceLayout>(layout ?? {});

  useEffect(() => {
    setDraft(layout ?? {});
  }, [layout]);

  const changed =
    draft.sidePanels !== layout?.sidePanels ||
    draft.executionPosition !== layout?.executionPosition ||
    dimensions.some(({ key }) => draft[key] !== layout?.[key]);
  const canReset =
    changed || !!layout || Object.values(visiblePanels).some((panel) => !panel);

  return (
    <fieldset className="workspace-layout-settings">
      <legend>Размеры и расположение панелей</legend>
      <div className="layout-position-controls">
        <div>
          <label htmlFor="layout-side-panels">Боковые панели</label>
          <select
            id="layout-side-panels"
            value={draft.sidePanels ?? "standard"}
            onChange={(event) =>
              setDraft({
                ...draft,
                sidePanels:
                  event.currentTarget.value === "swapped"
                    ? "swapped"
                    : undefined,
              })
            }
          >
            <option value="standard">Библиотека слева, инспектор справа</option>
            <option value="swapped">Инспектор слева, библиотека справа</option>
          </select>
        </div>
        <div>
          <label htmlFor="layout-execution-position">Панель выполнения</label>
          <select
            id="layout-execution-position"
            value={draft.executionPosition ?? "bottom"}
            onChange={(event) =>
              setDraft({
                ...draft,
                executionPosition:
                  event.currentTarget.value === "top" ? "top" : undefined,
              })
            }
          >
            <option value="bottom">Под холстом</option>
            <option value="top">Над холстом</option>
          </select>
        </div>
      </div>
      <div className="layout-dimensions">
        {dimensions.map(({ key, label }) => {
          const { min, max, initial } = WORKSPACE_LAYOUT_DIMENSIONS[key];
          const value = draft[key] ?? initial;
          return (
            <div className="layout-dimension" key={key}>
              <label htmlFor={`layout-${key}`}>{label}</label>
              <input
                type="range"
                id={`layout-${key}`}
                min={min}
                max={max}
                value={value}
                aria-valuetext={
                  draft[key] === undefined ? "Авто" : `${value} пикселей`
                }
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    [key]: event.currentTarget.valueAsNumber,
                  })
                }
              />
              <button
                type="button"
                className="layout-dimension-value"
                aria-label={`Автоматический размер: ${label.toLowerCase()}`}
                disabled={draft[key] === undefined}
                onClick={() => setDraft({ ...draft, [key]: undefined })}
              >
                {draft[key] === undefined ? "Авто" : `${value} px`}
              </button>
            </div>
          );
        })}
      </div>
      <figure
        className="layout-preview"
        aria-labelledby="layout-preview-caption"
      >
        <figcaption id="layout-preview-caption">Предпросмотр макета</figcaption>
        <div
          className="layout-preview-content"
          data-side-panels={draft.sidePanels}
          data-execution-position={draft.executionPosition}
          style={workspaceLayoutStyle(draft)}
          aria-hidden="true"
        >
          {visiblePanels.brief && (
            <span className="layout-preview-brief">Общая задача</span>
          )}
          <div className="layout-preview-workspace">
            {visiblePanels.library && (
              <span className="layout-preview-library">Библиотека</span>
            )}
            <span className="layout-preview-canvas">Холст</span>
            {visiblePanels.inspector && (
              <span className="layout-preview-inspector">Инспектор</span>
            )}
          </div>
          {visiblePanels.execution && (
            <span className="layout-preview-execution">Панель выполнения</span>
          )}
        </div>
      </figure>
      <div className="layout-actions">
        <button
          type="button"
          disabled={!changed}
          onClick={() => {
            const settings = Object.fromEntries(
              Object.entries(draft).filter(([, value]) => value !== undefined),
            );
            onApply(Object.keys(settings).length ? settings : undefined);
          }}
        >
          Применить макет
        </button>
        <button
          type="button"
          disabled={!canReset}
          onClick={() => {
            setDraft({});
            onReset();
          }}
        >
          Сбросить макет
        </button>
      </div>
    </fieldset>
  );
}
