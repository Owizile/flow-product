import { localize } from "./localization";
import React, { useId, useState } from "react";
import type { CodexModelOverride } from "../shared/codex-models";
import { executionProfileIssue } from "../shared/execution-profile";
import type { CodexModelCatalog } from "./CodexModelSettings";
import { ExecutionModelField } from "./ExecutionModelField";
import "./execution-profile-settings.css";

type Props = {
  profile?: CodexModelOverride;
  catalog: CodexModelCatalog;
  saving: boolean;
  saveError?: string;
  onSave: (profile?: CodexModelOverride) => void;
  onCancel: () => void;
  onRetry: () => void;
};

export function ExecutionProfileSettings({
  profile,
  catalog,
  saving,
  saveError,
  onSave,
  onCancel,
  onRetry,
}: Props) {
  const [draft, setDraft] = useState(profile);
  const effortId = useId();
  const effortHelpId = useId();
  const models = catalog === "loading" || catalog.error ? [] : catalog.models;
  const model = models.find(({ modelId }) => modelId === draft?.modelId);
  const effort = draft?.reasoningEffort;
  const effortIssue =
    draft && model ? executionProfileIssue(draft, models) : undefined;
  const canSave = !saving && (!draft || (!!model && !effortIssue));

  return (
    <form
      className="execution-profile-settings"
      aria-label={localize("Execution profile")}
      aria-busy={saving}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(draft);
      }}
    >
      <div>
        <ExecutionModelField
          modelId={draft?.modelId}
          catalog={catalog}
          onChange={(modelId) =>
            setDraft(modelId ? { modelId, reasoningEffort: effort } : undefined)
          }
          onRetry={onRetry}
          disabled={saving}
        />
      </div>
      <div>
        <label htmlFor={effortId}>{localize("Reasoning effort")}</label>
        <select
          id={effortId}
          value={effort ?? ""}
          aria-describedby={effortHelpId}
          aria-invalid={!!effortIssue || undefined}
          disabled={saving || !model?.efforts.length}
          onChange={({ currentTarget }) => {
            if (draft)
              setDraft({
                modelId: draft.modelId,
                reasoningEffort: currentTarget.value || undefined,
              });
          }}
        >
          <option value="">{localize("Inherit")}</option>
          {effort && !model?.efforts.includes(effort) && (
            <option value={effort} disabled>
              {effort}
            </option>
          )}
          {model?.efforts.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
        <div id={effortHelpId}>
          {effortIssue ? (
            <p className="error-text" role="status">
              {effortIssue}
            </p>
          ) : !model ? (
            <p className="muted">{localize("Reasoning effort is inherited. Select an available model to configure it.")}</p>
          ) : !model.efforts.length ? (
            <p className="muted">{localize("This model does not support selecting a reasoning effort.")}</p>
          ) : null}
        </div>
        {draft && effortIssue && !model?.efforts.length && (
          <button
            type="button"
            disabled={saving}
            onClick={() => setDraft({ modelId: draft.modelId })}
          >{localize("Inherit reasoning effort")}</button>
        )}
      </div>
      {saveError && (
        <p className="error-text" role="alert">
          {saveError}
        </p>
      )}
      <div className="profile-actions">
        <button type="submit" disabled={!canSave}>
          {saving ? localize("Saving…") : localize("Save")}
        </button>
        <button type="button" disabled={saving} onClick={onCancel}>{localize("Cancel")}</button>
      </div>
    </form>
  );
}
