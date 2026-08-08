import { GitBranch, Play, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Props = {
  open: boolean;
  workflowName: string;
  defaultBaseRef: string;
  busy: boolean;
  onCancel: () => void;
  onRun: (options: { baseRef: string; branchName?: string }) => Promise<void>;
};

export function RunDialog({
  open,
  workflowName,
  defaultBaseRef,
  busy,
  onCancel,
  onRun,
}: Props) {
  const [baseRef, setBaseRef] = useState(defaultBaseRef);
  const [branchName, setBranchName] = useState("");

  useEffect(() => {
    if (!open) return;
    setBaseRef(defaultBaseRef);
    setBranchName("");
  }, [open, defaultBaseRef]);

  if (!open) return null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!baseRef.trim() || busy) return;
    void onRun({
      baseRef: baseRef.trim(),
      ...(branchName.trim() ? { branchName: branchName.trim() } : {}),
    });
  };

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onCancel();
    }}>
      <form className="run-dialog" role="dialog" aria-modal="true" aria-labelledby="run-dialog-title" onSubmit={submit}>
        <div className="dialog-heading">
          <span className="dialog-icon"><GitBranch size={18} /></span>
          <div>
            <span className="eyebrow">New retained worktree</span>
            <h2 id="run-dialog-title">Run {workflowName}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onCancel} disabled={busy} aria-label="Close run dialog"><X size={16} /></button>
        </div>

        <div className="dialog-fields">
          <label className="field">
            <span>Start from</span>
            <input
              autoFocus
              value={baseRef}
              onChange={(event) => setBaseRef(event.target.value)}
              placeholder="main, develop, or a commit SHA"
              required
            />
            <small>The committed Git branch, tag, or commit used when a new run branch must be created.</small>
          </label>
          <label className="field">
            <span>Run branch name <small>optional</small></span>
            <input
              value={branchName}
              onChange={(event) => setBranchName(event.target.value)}
              placeholder="feature/my-workflow-run"
            />
            <small>Existing branches are checked out directly. Missing branches are created from “Start from”. Leave empty to generate a unique branch.</small>
          </label>
        </div>

        <div className="dialog-note">
          Deleting the run removes its worktree. A branch that existed before the run is always preserved.
        </div>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" disabled={busy || !baseRef.trim()}><Play size={14} /> {busy ? "Preparing…" : "Start run"}</button>
        </div>
      </form>
    </div>
  );
}
