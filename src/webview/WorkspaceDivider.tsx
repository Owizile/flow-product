import React, { useEffect, useRef, useState } from "react";
import {
  WORKSPACE_LAYOUT_DIMENSIONS,
  type WorkspaceLayout,
} from "../shared/workspace-layout";

const dividers = {
  libraryWidth: {
    id: "workspace-library",
    label: "Ширина библиотеки",
    orientation: "vertical",
    direction: 1,
  },
  inspectorWidth: {
    id: "workspace-inspector",
    label: "Ширина инспектора",
    orientation: "vertical",
    direction: -1,
  },
  executionHeight: {
    id: "workspace-execution",
    label: "Высота панели выполнения",
    orientation: "horizontal",
    direction: -1,
  },
} as const;
type Panel = keyof typeof dividers;

const cssVariables = {
  libraryWidth: "--flow-library-width",
  inspectorWidth: "--flow-inspector-width",
  executionHeight: "--flow-execution-height",
  briefHeight: "--flow-brief-height",
} as const;

export function workspaceLayoutStyle(
  layout?: WorkspaceLayout,
): React.CSSProperties {
  return Object.fromEntries(
    (Object.keys(cssVariables) as Array<keyof typeof cssVariables>).flatMap(
      (key) =>
        layout?.[key] === undefined
          ? []
          : [[cssVariables[key], `${layout[key]}px`]],
    ),
  );
}

export function WorkspaceDivider({
  panel,
  onResize,
}: {
  panel: Panel;
  onResize: (panel: Panel, size?: number) => void;
}) {
  const { id, label, orientation, direction } = dividers[panel];
  const { initial, min, max } = WORKSPACE_LAYOUT_DIMENSIONS[panel];
  const vertical = orientation === "vertical";
  const element = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; start: number; size: number }>();
  const [dimensions, setDimensions] = useState<{ size: number; limit: number }>(
    {
      size: initial,
      limit: max,
    },
  );
  const preview = `${cssVariables[panel]}-preview`;

  function geometry() {
    const region = document.getElementById(id)?.getBoundingClientRect();
    const workspace = element.current?.parentElement;
    const limit = vertical
      ? (workspace?.clientWidth ?? window.innerWidth) * 0.32
      : (window.innerWidth <= 800
          ? window.innerHeight
          : (workspace?.clientHeight ?? window.innerHeight)) * 0.42;
    return {
      size: Math.round((vertical ? region?.width : region?.height) || initial),
      limit: Math.min(max, Math.max(min, Math.floor(limit))),
    };
  }

  useEffect(() => {
    const workspace = element.current?.parentElement;
    const region = document.getElementById(id);
    if (!region || !workspace) return;
    const observer = new ResizeObserver(() => setDimensions(geometry()));
    observer.observe(region);
    observer.observe(workspace);
    return () => {
      observer.disconnect();
      workspace.style.removeProperty(preview);
    };
  }, [panel]);

  const coordinate = (event: React.PointerEvent) =>
    vertical ? event.clientX : event.clientY;
  const constrain = (size: number) =>
    Math.min(geometry().limit, Math.max(min, Math.round(size)));
  const endDrag = (target: HTMLDivElement, size?: number) => {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    target.parentElement?.style.removeProperty(preview);
    if (target.hasPointerCapture(current.pointer))
      target.releasePointerCapture(current.pointer);
    if (size !== undefined && size !== current.size) onResize(panel, size);
  };

  return (
    <div
      ref={element}
      className="workspace-divider"
      data-panel={panel}
      role="separator"
      tabIndex={0}
      aria-controls={id}
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={min}
      aria-valuemax={dimensions.limit}
      aria-valuenow={dimensions.size}
      title={label}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        const target = event.currentTarget;
        drag.current = {
          pointer: event.pointerId,
          start: coordinate(event),
          size: geometry().size,
        };
        target.focus();
        target.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (current?.pointer !== event.pointerId) return;
        const distance = coordinate(event) - current.start;
        const size = constrain(current.size + distance * direction);
        event.currentTarget.parentElement?.style.setProperty(
          preview,
          `${size}px`,
        );
      }}
      onPointerUp={(event) => {
        const current = drag.current;
        if (current?.pointer !== event.pointerId) return;
        const distance = coordinate(event) - current.start;
        endDrag(
          event.currentTarget,
          distance ? constrain(current.size + distance * direction) : undefined,
        );
      }}
      onPointerCancel={(event) => endDrag(event.currentTarget)}
      onLostPointerCapture={(event) => endDrag(event.currentTarget)}
      onDoubleClick={() => onResize(panel)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          endDrag(event.currentTarget);
          return;
        }
        const previous = vertical ? "ArrowLeft" : "ArrowUp";
        const next = vertical ? "ArrowRight" : "ArrowDown";
        if (![previous, next, "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const { size, limit } = geometry();
        const step = event.shiftKey ? 40 : 10;
        const nextSize =
          event.key === "Home"
            ? min
            : event.key === "End"
              ? limit
              : constrain(
                  size + (event.key === next ? step : -step) * direction,
                );
        if (nextSize !== size) onResize(panel, nextSize);
      }}
    />
  );
}
