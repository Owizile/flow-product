import { localize } from "./localization";
import React from "react";
import {
  Handle,
  MarkerType,
  Position,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { labels, type AgentNode, type FlowNode } from "../shared/model";
import type { GraphNode } from "../shared/workflow-graph";
import { CodexModelPicker, type CodexModelCatalog } from "./CodexModelSettings";

type CardData = {
  node: FlowNode | GraphNode;
  status?: string;
  icon?: string;
  duration?: string;
  locked: boolean;
  codexModels?: CodexModelCatalog;
  update: (
    id: string,
    patch: Partial<Pick<AgentNode, "label" | "task" | "codexModel">>,
  ) => void;
  select: (id: string) => void;
  selected: boolean;
  number: number;
  stageLabel?: string;
  limits?: { label: number; task: number };
};
export type CardNode = Node<CardData>;
const symbols = { bot: "◈", fox: "🦊", owl: "🦉" };
export function SpriteGlyph({ sprite }: { sprite: keyof typeof symbols }) {
  return (
    <span className="sprite-glyph" aria-hidden="true">
      {sprite === "bot" ? (
        <svg viewBox="0 0 32 32" focusable="false">
          <path
            d="M16 3 29 16 16 29 3 16Z M16 8 24 16 16 24 8 16Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle cx="13" cy="16" r="1.5" fill="#172a1b" />
          <circle cx="19" cy="16" r="1.5" fill="#172a1b" />
        </svg>
      ) : (
        <span className="sprite-emoji">{symbols[sprite]}</span>
      )}
    </span>
  );
}
const statusSymbol = (s: string) =>
  s === "completed"
    ? "✓"
    : s === "running"
      ? "●"
      : ["failed", "blocked", "interrupted"].includes(s)
        ? "!"
        : "○";
function Card({ data: d }: NodeProps<CardNode>) {
  const n = d.node;
  if (n.type === "skill")
    return (
      <div
        className={`skill-card ${d.selected ? "selected" : ""}`}
        onClick={() => d.select(n.id)}
      >
        <Handle type="source" position={Position.Top} id="skill-out" />
        <div>
          <small>{localize("Skill")}</small>
          <strong>{n.label}</strong>
          <p>{n.skillPath}</p>
        </div>
      </div>
    );
  return (
    <article
      className={`agent-card status-${d.status ?? "idle"} ${d.selected ? "selected" : ""}`}
      onClick={() => d.select(n.id)}
    >
      <Handle type="target" position={Position.Left} id="in" />
      <Handle type="target" position={Position.Top} id="skill" />
      <Handle type="source" position={Position.Right} id="out" />
      <div className="card-head">
        <span className="stage-number">
          {String(d.number).padStart(2, "0")}
        </span>
        {d.status && (
          <span className={`status-tag ${d.status}`}>
            {statusSymbol(d.status)} {labels[d.status] || d.status}
          </span>
        )}
      </div>
      <div className="agent-identity">
        <div
          className={`sprite ${n.sprite} ${d.status === "running" ? "working" : ""}`}
          aria-label={d.status ? labels[d.status] : n.role}
        >
          {d.icon ? (
            <img src={d.icon} alt={localize("Agent icon")} />
          ) : (
            <SpriteGlyph sprite={n.sprite} />
          )}
        </div>
        <div>
          <small>{n.role}</small>
          <input
            className="nodrag agent-name"
            aria-label={localize("Agent name")}
            value={n.label}
            maxLength={d.limits?.label}
            disabled={d.locked}
            onChange={(e) => d.update(n.id, { label: e.target.value })}
          />
        </div>
      </div>
      <label className="task-label" htmlFor={`task-${n.id}`}>{localize("Agent task")}</label>
      <textarea
        id={`task-${n.id}`}
        className="nodrag nowheel node-task"
        value={n.task}
        maxLength={d.limits?.task}
        disabled={d.locked}
        onInput={(e) => d.update(n.id, { task: e.currentTarget.value })}
        placeholder={localize("What should the agent do?")}
      />
      <footer>
        {d.stageLabel && <span>↳ {d.stageLabel}</span>}
        {d.duration && (
          <span title={localize("Duration based on observed events. Exact active time is unavailable.")}>
            ◷ {d.duration}
          </span>
        )}
        <CodexModelPicker
          agent={n.label}
          value={n.codexModel}
          catalog={d.codexModels}
          disabled={d.locked}
          onOpen={() => d.select(n.id)}
          onChange={(codexModel) => d.update(n.id, { codexModel })}
        />
      </footer>
    </article>
  );
}
export const nodeTypes = { agent: Card, skill: Card };

export function canvasEdge(
  edge: Pick<Edge, "id" | "source" | "target">,
  skill: boolean,
  color = skill ? "#8e7eb8" : "#435451",
): Edge {
  return {
    ...edge,
    type: "smoothstep",
    sourceHandle: skill ? "skill-out" : "out",
    targetHandle: skill ? "skill" : "in",
    style: {
      stroke: color,
      strokeWidth: 2,
      strokeDasharray: skill ? "5 5" : undefined,
    },
    markerEnd: { type: MarkerType.ArrowClosed, color },
    label: skill ? localize("skill") : undefined,
    labelStyle: { fill: color },
    labelBgStyle: { fill: "#172321" },
  };
}
