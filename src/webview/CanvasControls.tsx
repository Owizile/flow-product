import { localize } from "./localization";
import React from "react";
import { Controls, MiniMap, useReactFlow } from "@xyflow/react";
import type { CardNode } from "./CanvasCards";

export const canvasFitViewOptions = {
  padding: { top: "45px", left: "45px", right: "190px", bottom: "45px" },
} as const;

export function CanvasControls({
  selectedId,
  reduceMotion,
}: {
  selectedId?: string;
  reduceMotion: boolean;
}) {
  const { fitView } = useReactFlow<CardNode>();
  return (
    <>
      <Controls showInteractive={false} fitViewOptions={canvasFitViewOptions}>
        <button
          type="button"
          className="react-flow__controls-button"
          title={localize("Zoom to the selected card")}
          aria-label={localize("Zoom to the selected card")}
          disabled={!selectedId}
          onClick={() => {
            if (selectedId)
              void fitView({
                nodes: [{ id: selectedId }],
                minZoom: 1,
                maxZoom: 1,
                duration: reduceMotion ? 0 : 200,
              });
          }}
        >{localize("Aa")}</button>
      </Controls>
      <MiniMap
        style={{ width: 160, height: 100, overflow: "hidden" }}
        ariaLabel={localize("Project minimap")}
        pannable
        zoomable
        nodeColor={(node) => (node.type === "skill" ? "#9b8abd" : "#69cdb8")}
        maskColor="#0e1718bd"
      />
    </>
  );
}
