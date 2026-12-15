import { localize } from "./localization";
import React, { useEffect, useRef, useState } from "react";
import {
  WORKSPACE_LAYOUT_DIMENSIONS,
  type WorkspaceLayout,
} from "../shared/workspace-layout";

const dividers = {
  libraryWidth: {
    id: "workspace-library",
    label: localize("Library width"),
    orientation: "vertical",
    direction: 1,
  },
  inspectorWidth: {
    id: "workspace-inspector",
    label: localize("Inspector width"),
    orientation: "vertical",
    direction: -1,
  },
  executionHeight: {
    id: "workspace-execution",
    label: localize("Execution panel height"),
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

function useDividerHighlight() {
  const timer = useRef<number>();
  const stopHover = () => window.clearTimeout(timer.current);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    onPointerEnter(event: React.PointerEvent<HTMLDivElement>) {
      const target = event.currentTarget;
      if (event.pointerType === "touch" || event.buttons) return;
      stopHover();
      timer.current = window.setTimeout(() => {
        target.dataset.hoverHighlight = "";
      }, 220);
    },
    onPointerLeave(event: React.PointerEvent<HTMLDivElement>) {
      stopHover();
      delete event.currentTarget.dataset.hoverHighlight;
    },
    press(target: HTMLDivElement) {
      stopHover();
      delete target.dataset.hoverHighlight;
      target.dataset.dragHighlight = "";
    },
    release(target: HTMLDivElement) {
      stopHover();
      delete target.dataset.hoverHighlight;
      delete target.dataset.dragHighlight;
    },
  };
}

export function HeaderDivider({
  compact,
  onPreview,
  onResize,
}: {
  compact: boolean;
  onPreview: (compact?: boolean) => void;
  onResize: (compact: boolean) => void;
}) {
  const drag = useRef<{ pointer: number; start: number; compact: boolean }>();
  const highlight = useDividerHighlight();
  const modeAt = (event: React.PointerEvent) => {
    const current = drag.current;
    if (!current || current.pointer !== event.pointerId) return;
    const distance = event.clientY - current.start;
    return Math.abs(distance) < 20 ? current.compact : distance < 0;
  };
  const cancel = (separator: HTMLDivElement) => {
    const current = drag.current;
    if (!current) return;
    drag.current = undefined;
    highlight.release(separator);
    onPreview();
    if (separator.hasPointerCapture(current.pointer))
      separator.releasePointerCapture(current.pointer);
  };

  return (
    <div
      className="workspace-divider header-divider"
      role="separator"
      aria-controls="editor-header"
      aria-label={localize("Header height")}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={compact ? 0 : 1}
      aria-valuetext={compact ? localize("Compact header") : localize("Full header")}
      tabIndex={0}
      title={localize("Drag up or down to resize the header")}
      onPointerEnter={highlight.onPointerEnter}
      onPointerLeave={highlight.onPointerLeave}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        const separator = event.currentTarget;
        drag.current = {
          pointer: event.pointerId,
          start: event.clientY,
          compact,
        };
        highlight.press(separator);
        separator.focus();
        separator.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const next = modeAt(event);
        if (next !== undefined) onPreview(next);
      }}
      onPointerUp={(event) => {
        const next = modeAt(event);
        if (next === undefined) return;
        const previous = drag.current?.compact;
        cancel(event.currentTarget);
        if (next !== previous) onResize(next);
      }}
      onPointerCancel={(event) => {
        if (drag.current?.pointer === event.pointerId)
          cancel(event.currentTarget);
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer === event.pointerId)
          cancel(event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && drag.current) {
          event.preventDefault();
          cancel(event.currentTarget);
          return;
        }
        const next = ["ArrowUp", "Home"].includes(event.key)
          ? true
          : ["ArrowDown", "End"].includes(event.key)
            ? false
            : undefined;
        if (next === undefined || drag.current) return;
        event.preventDefault();
        if (next !== compact) onResize(next);
      }}
    />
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
  const highlight = useDividerHighlight();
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
    highlight.release(target);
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
      onPointerEnter={highlight.onPointerEnter}
      onPointerLeave={highlight.onPointerLeave}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        const target = event.currentTarget;
        drag.current = {
          pointer: event.pointerId,
          start: coordinate(event),
          size: geometry().size,
        };
        highlight.press(target);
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
