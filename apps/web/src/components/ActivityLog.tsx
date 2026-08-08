import { Braces } from "lucide-react";
import type { ActivityEntry } from "@coding-workflows/contracts";

export type ActivityGroup = ActivityEntry & { entryIds: string[] };

export function groupActivities(entries: ActivityEntry[]): ActivityGroup[] {
  const groups: ActivityGroup[] = [];
  const openOutputGroup = new Map<string, ActivityGroup>();
  for (const entry of entries) {
    const streamKey = `${entry.runId}:${entry.nodeRunId ?? "run"}`;
    const existing = openOutputGroup.get(streamKey);
    if (entry.kind === "output" && existing) {
      existing.text += entry.text;
      existing.entryIds.push(entry.id);
      continue;
    }
    const group = { ...entry, entryIds: [entry.id] };
    groups.push(group);
    if (entry.kind === "output") openOutputGroup.set(streamKey, group);
    else openOutputGroup.delete(streamKey);
  }
  return groups;
}

function parsedJson(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function timestamp(value: string) {
  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function ActivityLog({ entries, nodeLabels = {} }: { entries: ActivityEntry[]; nodeLabels?: Record<string, string> }) {
  const groups = groupActivities(entries);

  return (
    <div className="terminal-log">
      {groups.map((entry) => {
        const json = parsedJson(entry.text);
        return (
          <div key={entry.entryIds[0]} className={`log-line log-${entry.kind} ${json !== undefined ? "log-json" : ""}`}>
            <div className="log-meta"><time>{timestamp(entry.createdAt)}</time>{entry.nodeRunId && <span title={nodeLabels[entry.nodeRunId]}>{nodeLabels[entry.nodeRunId] ?? "step"}</span>}</div>
            {json !== undefined ? (
              <details open>
                <summary><Braces size={12} /> Structured response</summary>
                <pre>{JSON.stringify(json, null, 2)}</pre>
              </details>
            ) : (
              <pre>{entry.text}</pre>
            )}
          </div>
        );
      })}
      {!groups.length && <p className="empty-copy">Run events will appear here.</p>}
    </div>
  );
}
