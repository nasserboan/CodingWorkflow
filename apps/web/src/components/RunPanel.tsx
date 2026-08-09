import { Ban, ChevronDown, ChevronUp, ExternalLink, FolderGit2, MessageSquareText, Send, Terminal, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type {
  ActivityEntry,
  AttentionRequest,
  WorkflowDefinition,
  WorkflowRun,
} from "@coding-workflows/contracts";
import { ActivityLog } from "./ActivityLog.js";
import { AttentionCard } from "./AttentionCard.js";
import { MarkdownEditor } from "./MarkdownEditor.js";
import { clampPanelSize, ResizeHandle } from "./ResizeHandle.js";
import { backendLabel } from "../api.js";
import { useStoredValue } from "../useStoredValue.js";

type Props = {
  run: WorkflowRun | null;
  workflow: WorkflowDefinition | null;
  activities: ActivityEntry[];
  attention: AttentionRequest[];
  onLoadActivities: (runId: string) => void;
  onOpenZed: (runId: string) => Promise<void>;
  onPrompt: (runId: string, nodeRunId: string, prompt: string) => Promise<void>;
  onSteer: (runId: string, nodeRunId: string, text: string) => Promise<void>;
  onAnswer: (requestId: string | number, response: unknown) => Promise<void>;
  onCancel: (runId: string) => Promise<void>;
  onDelete: (runId: string) => Promise<void>;
};

export function RunPanel({
  run,
  workflow,
  activities,
  attention,
  onLoadActivities,
  onOpenZed,
  onPrompt,
  onSteer,
  onAnswer,
  onCancel,
  onDelete,
}: Props) {
  const [open, setOpen] = useStoredValue("coding-workflows:terminal-open", true, (value): value is boolean => typeof value === "boolean");
  const [storedHeight, setStoredHeight] = useStoredValue("coding-workflows:terminal-height", 330, (value): value is number => typeof value === "number");
  const maximumHeight = Math.max(220, window.innerHeight - 160);
  const terminalHeight = clampPanelSize(storedHeight, 180, maximumHeight);
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [promptErrors, setPromptErrors] = useState<Record<string, string>>({});
  const [submittingPrompts, setSubmittingPrompts] = useState<Record<string, boolean>>({});
  const [activePromptNodeId, setActivePromptNodeId] = useState<string | null>(null);
  const [steers, setSteers] = useState<Record<string, string>>({});
  const waitingNodes = run?.nodes.filter((node) => node.status === "waiting_prompt") ?? [];
  const runningNodes = run?.nodes.filter((node) => node.status === "running") ?? [];
  const activePromptNode = waitingNodes.find((node) => node.id === activePromptNodeId);
  const activePromptDefinition = workflow?.nodes.find((node) => node.id === activePromptNode?.nodeId);
  const activePrompt = activePromptNode ? prompts[activePromptNode.id] ?? "" : "";
  const activePromptError = activePromptNode ? promptErrors[activePromptNode.id] : undefined;
  const submittingPrompt = activePromptNode ? submittingPrompts[activePromptNode.id] ?? false : false;

  useEffect(() => {
    if (run) onLoadActivities(run.id);
  }, [run?.id]);

  useEffect(() => {
    if (activePromptNodeId && !waitingNodes.some((node) => node.id === activePromptNodeId)) setActivePromptNodeId(null);
  }, [activePromptNodeId, waitingNodes]);

  const visibleActivities = useMemo(
    () => activities.filter((entry) => !run || entry.runId === run.id),
    [activities, run],
  );
  const nodeLabels = useMemo(
    () => Object.fromEntries(run?.nodes.map((node) => [node.id, node.skillName]) ?? []),
    [run?.nodes],
  );

  if (!run) return null;
  const active = ["preparing", "running", "waiting"].includes(run.status);

  const submitPrompt = async (event: FormEvent) => {
    event.preventDefault();
    if (!activePromptNode || !activePrompt.trim() || submittingPrompt) return;
    setSubmittingPrompts((current) => ({ ...current, [activePromptNode.id]: true }));
    setPromptErrors((current) => {
      const next = { ...current };
      delete next[activePromptNode.id];
      return next;
    });
    try {
      await onPrompt(run.id, activePromptNode.id, activePrompt);
      setPrompts((current) => ({ ...current, [activePromptNode.id]: "" }));
      setActivePromptNodeId(null);
    } catch (error) {
      setPromptErrors((current) => ({ ...current, [activePromptNode.id]: error instanceof Error ? error.message : String(error) }));
    } finally {
      setSubmittingPrompts((current) => ({ ...current, [activePromptNode.id]: false }));
    }
  };

  return (
    <section className={`run-panel ${open ? "open" : "closed"}`}>
      <ResizeHandle
        className="terminal-resizer"
        orientation="vertical"
        direction={-1}
        value={terminalHeight}
        min={180}
        max={maximumHeight}
        label="Resize terminal panel"
        hidden={!open}
        onChange={setStoredHeight}
      />
      <button className="run-panel__handle" onClick={() => setOpen(!open)}>
        <span><Terminal size={15} /> Run activity <span className={`run-dot status-${run.status}`} /> {run.status}</span>
        {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
      </button>
      {open && (
        <div className="run-panel__content" style={{ height: terminalHeight }}>
          <div className="run-summary">
            <div>
              <span className="eyebrow">Workspace</span>
              <strong><FolderGit2 size={14} /> {run.branchName}{run.branchCreated === false && <span className="branch-origin">existing branch</span>}</strong>
              <code>{run.workspacePath}</code>
            </div>
            <div className="run-nodes">
              {run.nodes.map((node, index) => (
                <span key={node.id} className={`run-node status-${node.status}`} title={node.skillName}>
                  {index + 1}
                </span>
              ))}
            </div>
            <div className="button-row compact">
              <button className="secondary" onClick={() => void onOpenZed(run.id)}><ExternalLink size={14} /> Open in Zed</button>
              {active ? (
                <button className="danger ghost" onClick={() => void onCancel(run.id)}><Ban size={14} /> Cancel</button>
              ) : (
                <button className="danger ghost" onClick={() => void onDelete(run.id)}><Trash2 size={14} /> Delete run</button>
              )}
            </div>
          </div>

          <div className="run-columns">
            <ActivityLog entries={visibleActivities} nodeLabels={nodeLabels} />
            <div className="attention-stack">
              {waitingNodes.map((waitingNode) => {
                const nodeDefinition = workflow?.nodes.find((node) => node.id === waitingNode.nodeId);
                return (
                <div key={waitingNode.id} className="attention-card manual-prompt">
                  <span className="attention-label">Step prompt required</span>
                  <h4>{waitingNode.skillName}</h4>
                  {nodeDefinition?.promptPlaceholder && <p>{nodeDefinition.promptPlaceholder}</p>}
                  <button onClick={() => setActivePromptNodeId(waitingNode.id)}><MessageSquareText size={14} /> Write prompt</button>
                </div>
                );
              })}
              {attention.filter((item) => item.runId === run.id).map((request) => (
                <AttentionCard key={request.requestId} request={request} onRespond={(response) => onAnswer(request.requestId, response)} />
              ))}
              {runningNodes.filter((runningNode) => !attention.some((item) => item.nodeRunId === runningNode.id)).map((runningNode) => {
                const steer = steers[runningNode.id] ?? "";
                return (
                <div key={runningNode.id} className="steer-box">
                  <label className="field">
                    <span>Steer {runningNode.skillName}</span>
                    <input value={steer} onChange={(event) => setSteers((current) => ({ ...current, [runningNode.id]: event.target.value }))} placeholder={`Add context while ${backendLabel()} is running…`} />
                  </label>
                  <button className="secondary" disabled={!steer.trim()} onClick={async () => {
                    await onSteer(run.id, runningNode.id, steer);
                    setSteers((current) => ({ ...current, [runningNode.id]: "" }));
                  }}><Send size={14} /></button>
                </div>
                );
              })}
              {!waitingNodes.length && !attention.some((item) => item.runId === run.id) && !runningNodes.length && (
                <div className="empty-state compact"><p>{["failed", "canceled"].includes(run.status) ? "Select a workflow block to restart from that step." : "No action required."}</p></div>
              )}
            </div>
          </div>
        </div>
      )}
      {activePromptNode && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !submittingPrompt) setActivePromptNodeId(null);
        }}>
          <form className="run-dialog prompt-dialog" role="dialog" aria-modal="true" aria-labelledby="prompt-dialog-title" onSubmit={(event) => void submitPrompt(event)}>
            <div className="dialog-heading">
              <span className="dialog-icon"><MessageSquareText size={18} /></span>
              <div>
                <span className="eyebrow">Step prompt required</span>
                <h2 id="prompt-dialog-title">{activePromptNode.skillName}</h2>
              </div>
              <button type="button" className="icon-button" onClick={() => setActivePromptNodeId(null)} disabled={submittingPrompt} aria-label="Close prompt dialog"><X size={16} /></button>
            </div>
            <div className="prompt-dialog__body">
              {activePromptDefinition?.promptPlaceholder && <p>{activePromptDefinition.promptPlaceholder}</p>}
              <MarkdownEditor
                autoFocus
                value={activePrompt}
                onChange={(value) => setPrompts((current) => ({ ...current, [activePromptNode.id]: value }))}
                placeholder="Enter the prompt for this step…"
              />
              {activePromptError && <p className="inline-error" role="alert">{activePromptError}</p>}
            </div>
            <div className="dialog-actions">
              <button type="button" className="secondary" onClick={() => setActivePromptNodeId(null)} disabled={submittingPrompt}>Cancel</button>
              <button type="submit" disabled={!activePrompt.trim() || submittingPrompt}><Send size={14} /> {submittingPrompt ? "Starting…" : "Start step"}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
