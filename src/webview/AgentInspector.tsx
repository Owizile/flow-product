import { localize } from "./localization";
import React, { useEffect, useRef } from "react";
import type { AgentNode } from "../shared/model";
import type { EditorCharacter } from "../shared/messages";
import { SpriteGlyph } from "./CanvasCards";

type Appearance = Pick<AgentNode, "sprite" | "iconPath">;

export function AgentCharacterPicker({
  node,
  characters,
  locked,
  onChange,
  onImport,
}: {
  node: Appearance;
  characters: readonly EditorCharacter[];
  locked: boolean;
  onChange: (appearance: Partial<Appearance>) => void;
  onImport: () => void;
}) {
  return (
    <div className="inspector-group">
      <h3 className="panel-title">{localize("Character")}</h3>
      <div className="sprite-options">
        {(["bot", "fox", "owl"] as const).map((sprite) => {
          const chosen = node.sprite === sprite && !node.iconPath;
          return (
            <button
              key={sprite}
              type="button"
              aria-label={localize("Character {0}", sprite)}
              aria-pressed={chosen}
              className={chosen ? "chosen" : ""}
              disabled={locked}
              onClick={() => onChange({ sprite, iconPath: undefined })}
            >
              <SpriteGlyph sprite={sprite} />
            </button>
          );
        })}
        {characters.map((character) => {
          const chosen = node.iconPath === character.path;
          return (
            <button
              key={character.path}
              type="button"
              title={character.name}
              aria-label={localize("Character {0}", character.name)}
              aria-pressed={chosen}
              className={chosen ? "chosen" : ""}
              disabled={locked}
              onClick={() => onChange({ iconPath: character.path })}
            >
              <img src={character.url} alt={character.name} />
            </button>
          );
        })}
        <button
          type="button"
          disabled={locked}
          onClick={onImport}
          title={localize("Choose PNG or WebP")}
          aria-label={localize("Add character")}
        >
          ＋
        </button>
      </div>
    </div>
  );
}

export function AgentTaskPanel({
  task,
  onOpen,
}: {
  task: string;
  onOpen: () => void;
}) {
  return (
    <div className="inspector-group">
      <h3 className="panel-title">{localize("Task")}</h3>
      <p className="task-preview">{task}</p>
      <button type="button" className="text-button" onClick={onOpen}>{localize("Open editor")}</button>
    </div>
  );
}

export function AgentTaskDialog({
  node,
  locked,
  onChange,
  onClose,
}: {
  node: Pick<AgentNode, "label" | "task">;
  locked: boolean;
  onChange: (task: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current!;
    element.showModal();
    return () => {
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="task-modal"
      aria-labelledby="task-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="task-modal-content">
        <header className="settings-heading">
          <h2 id="task-modal-title">{node.label}</h2>
          <button type="button" onClick={onClose}>{localize("Close")}</button>
        </header>
        <textarea
          aria-label={localize("Agent task")}
          autoFocus={!locked}
          value={node.task}
          readOnly={locked}
          maxLength={100000}
          onInput={(event) => onChange(event.currentTarget.value)}
        />
      </div>
    </dialog>
  );
}
