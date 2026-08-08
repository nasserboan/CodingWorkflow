import { ExternalLink, PanelRightClose, RotateCcw, Trash2 } from "lucide-react";
import type { ModelOption, RunNode } from "@coding-workflows/contracts";
import type { SkillNodeData } from "./SkillNode.js";

type Props = {
  data: SkillNodeData | null;
  models: ModelOption[];
  runNode: RunNode | null;
  hidden?: boolean;
  onCollapse: () => void;
  restartable?: boolean;
  restarting?: boolean;
  restartDisabledReason?: string | null;
  onRestart?: () => Promise<void>;
  onChange: (patch: Partial<SkillNodeData>) => void;
  onDelete: () => void;
};

export function NodeInspector({ data, models, runNode, hidden, onCollapse, restartable, restarting, restartDisabledReason, onRestart, onChange, onDelete }: Props) {
  const selectedModel = models.find((model) => model.model === data?.model)
    ?? models.find((model) => model.isDefault);
  return (
    <aside className="panel inspector" hidden={hidden}>
      <div className="panel-heading">
        <div>
          <span className="eyebrow">Configuration</span>
          <h2>Step</h2>
        </div>
        <button className="icon-button" onClick={onCollapse} title="Hide step sidebar" aria-label="Hide step sidebar"><PanelRightClose size={15} /></button>
      </div>
      {!data ? (
        <div className="empty-state">
          <span>←</span>
          <p>Select a skill block to configure its prompt and execution mode.</p>
        </div>
      ) : (
        <div className="inspector-form">
          <div className="selected-skill">
            <span className="scope">{data.skill.scope}</span>
            <strong>{data.skill.displayName ?? data.skill.name}</strong>
            <p>{data.skill.description}</p>
          </div>
          <fieldset>
            <legend>Prompt mode</legend>
            <label className="radio-row">
              <input
                type="radio"
                checked={data.promptMode === "automatic"}
                onChange={() => onChange({ promptMode: "automatic" })}
              />
              <span><strong>Automatic</strong><small>Run as soon as dependencies finish.</small></span>
            </label>
            <label className="radio-row">
              <input
                type="radio"
                checked={data.promptMode === "manual"}
                onChange={() => onChange({ promptMode: "manual", prompt: "" })}
              />
              <span><strong>Wait for prompt</strong><small>Pause this run and ask you for the step prompt.</small></span>
            </label>
          </fieldset>
          <label className="field">
            <span>Model</span>
            <select aria-label="Model" value={data.model} onChange={(event) => onChange({ model: event.target.value, reasoningEffort: "" })}>
              <option value="">Default{selectedModel ? ` (${selectedModel.displayName})` : ""}</option>
              {models.map((model) => <option key={model.model} value={model.model}>{model.displayName}</option>)}
            </select>
            {selectedModel?.description && <small>{selectedModel.description}</small>}
          </label>
          <label className="field">
            <span>Reasoning effort</span>
            <select aria-label="Reasoning effort" value={data.reasoningEffort} onChange={(event) => onChange({ reasoningEffort: event.target.value })}>
              <option value="">Default{selectedModel ? ` (${selectedModel.defaultReasoningEffort})` : ""}</option>
              {selectedModel?.supportedReasoningEfforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
            </select>
          </label>
          {data.promptMode === "automatic" ? (
            <label className="field">
              <span>Step prompt</span>
              <textarea
                rows={10}
                value={data.prompt}
                onChange={(event) => onChange({ prompt: event.target.value })}
                placeholder="Describe exactly what this skill should do..."
              />
            </label>
          ) : (
            <label className="field">
              <span>Runtime guidance <small>optional</small></span>
              <textarea
                rows={5}
                value={data.promptPlaceholder}
                onChange={(event) => onChange({ promptPlaceholder: event.target.value })}
                placeholder="Shown as guidance when this step pauses..."
              />
            </label>
          )}
          {runNode && (
            <section className="node-output">
              <div className="node-output__heading">
                <span>Selected run output</span>
                <span className={`status-pill status-${runNode.status}`}>{runNode.status.replace("_", " ")}</span>
              </div>
              {runNode.handover ? (
                <>
                  <p className="node-output__summary">{runNode.handover.summary}</p>
                  {!!runNode.handover.decisions.length && (
                    <details open><summary>Decisions ({runNode.handover.decisions.length})</summary><ul>{runNode.handover.decisions.map((decision) => <li key={decision}>{decision}</li>)}</ul></details>
                  )}
                  {!!runNode.handover.artifacts.length && (
                    <details open><summary>Artifacts ({runNode.handover.artifacts.length})</summary><ul>{runNode.handover.artifacts.map((artifact) => (
                      <li key={`${artifact.path}-${artifact.description}`}>
                        {artifact.path.startsWith("http") ? <a href={artifact.path} target="_blank" rel="noreferrer">{artifact.path}<ExternalLink size={10} /></a> : <code>{artifact.path}</code>}
                        <span>{artifact.description}</span>
                      </li>
                    ))}</ul></details>
                  )}
                  {!!runNode.handover.changedFiles.length && (
                    <details open><summary>Changed files ({runNode.handover.changedFiles.length})</summary><ul>{runNode.handover.changedFiles.map((file) => <li key={file.path}><span className="file-change">{file.change}</span><code>{file.path}</code></li>)}</ul></details>
                  )}
                  {!!runNode.handover.validations.length && (
                    <details><summary>Validations ({runNode.handover.validations.length})</summary><ul>{runNode.handover.validations.map((validation, index) => <li key={`${validation.command}-${index}`}><span className={`validation-result result-${validation.result}`}>{validation.result.replace("_", " ")}</span>{validation.command && <code>{validation.command}</code>}<span>{validation.summary}</span></li>)}</ul></details>
                  )}
                  {!!runNode.handover.risks.length && (
                    <details><summary>Risks ({runNode.handover.risks.length})</summary><ul>{runNode.handover.risks.map((risk) => <li key={risk}>{risk}</li>)}</ul></details>
                  )}
                  {runNode.handover.nextPrompt && (
                    <details><summary>Recommended next prompt</summary><p>{runNode.handover.nextPrompt}</p></details>
                  )}
                  <details><summary>Raw handover JSON</summary><pre>{JSON.stringify(runNode.handover, null, 2)}</pre></details>
                </>
              ) : (
                <p className="node-output__empty">{runNode.error ?? "This step has not generated a handover yet."}</p>
              )}
              {restartable && (
                <div className="restart-step">
                  <button
                    className="secondary"
                    disabled={Boolean(restartDisabledReason) || restarting}
                    onClick={() => void onRestart?.()}
                  ><RotateCcw size={14} /> {restarting ? "Restarting…" : "Restart from this step"}</button>
                  <small>{restartDisabledReason ?? "Runs this step and every later step in the same retained workspace."}</small>
                </div>
              )}
            </section>
          )}
          <button className="danger ghost" onClick={onDelete}><Trash2 size={15} /> Remove step</button>
        </div>
      )}
    </aside>
  );
}
