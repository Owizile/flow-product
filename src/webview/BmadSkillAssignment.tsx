import React from "react";
import {
  MAX_ASSIGNED_BMAD_SKILLS,
  type BmadLibrarySkill,
} from "../shared/bmad-preview";

export function BmadSkillAssignment({
  assigned,
  skills,
  issue,
  locked,
  onChange,
  onImport,
}: {
  assigned: readonly string[];
  skills: readonly BmadLibrarySkill[];
  issue?: string;
  locked: boolean;
  onChange: (ids: string[]) => void;
  onImport: () => void;
}) {
  const available = skills.filter(({ id }) => !assigned.includes(id));
  return (
    <fieldset className="bmad-skill-assignment">
      <legend>Навыки BMAD</legend>
      {assigned.length === 0 && <p className="muted">Навыки не назначены</p>}
      {issue && <p role="status">{issue}</p>}
      {assigned.length > 0 && (
        <ul>
          {assigned.map((id) => {
            const name = skills.find((skill) => skill.id === id)?.name;
            return (
              <li key={id}>
                <span>{name ?? "Навык отсутствует в библиотеке"}</span>
                <button
                  type="button"
                  className="quiet"
                  disabled={locked}
                  onClick={() =>
                    onChange(assigned.filter((item) => item !== id))
                  }
                  aria-label={
                    name ? "Снять навык " + name : "Снять отсутствующий навык"
                  }
                >
                  Снять
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {available.length > 0 && assigned.length < MAX_ASSIGNED_BMAD_SKILLS && (
        <label>
          Назначить навык
          <select
            value=""
            disabled={locked}
            onChange={(event) => {
              if (event.target.value)
                onChange([...assigned, event.target.value]);
            }}
          >
            <option value="">Не выбран</option>
            {available.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        className="quiet"
        disabled={locked}
        onClick={onImport}
      >
        Импортировать навык BMAD
      </button>
    </fieldset>
  );
}
