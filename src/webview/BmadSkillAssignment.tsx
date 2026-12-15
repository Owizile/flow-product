import { localize } from "./localization";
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
      <legend>{localize("BMAD skills")}</legend>
      {assigned.length === 0 && <p className="muted">{localize("No skills assigned")}</p>}
      {issue && <p role="status">{issue}</p>}
      {assigned.length > 0 && (
        <ul>
          {assigned.map((id) => {
            const name = skills.find((skill) => skill.id === id)?.name;
            return (
              <li key={id}>
                <span>{name ?? localize("This skill is missing from the library")}</span>
                <button
                  type="button"
                  className="quiet"
                  disabled={locked}
                  onClick={() =>
                    onChange(assigned.filter((item) => item !== id))
                  }
                  aria-label={
                    name ? localize("Unassign skill ") + name : localize("Unassign missing skill")
                  }
                >{localize("Unassign")}</button>
              </li>
            );
          })}
        </ul>
      )}
      {available.length > 0 && assigned.length < MAX_ASSIGNED_BMAD_SKILLS && (
        <label>{localize("Assign skill")}<select
            value=""
            disabled={locked}
            onChange={(event) => {
              if (event.target.value)
                onChange([...assigned, event.target.value]);
            }}
          >
            <option value="">{localize("None selected")}</option>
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
      >{localize("Import BMAD skill")}</button>
    </fieldset>
  );
}
