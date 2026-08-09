import type {
  ActivityEntry,
  AttentionRequest,
  ModelOption,
  Project,
  ServerEvent,
  SkillReference,
  WorkflowDefinition,
  WorkflowRun,
} from "@coding-workflows/contracts";

let sessionToken = "";
let backendName = "Codex";

export function backendLabel() {
  return backendName;
}

async function request<T>(path: string, init?: RequestInit, retryAuthentication = true): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body != null && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  if (sessionToken) headers.set("x-workflow-token", sessionToken);
  const response = await fetch(path, {
    ...init,
    headers,
  });
  if (response.status === 401 && retryAuthentication && path !== "/api/session") {
    await initializeSession();
    return request<T>(path, init, false);
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json()) as T | { error: string };
  if (!response.ok) throw new Error("error" in (body as object) ? (body as { error: string }).error : response.statusText);
  return body as T;
}

export async function initializeSession() {
  const session = await request<{ token: string; backend?: string }>("/api/session");
  sessionToken = session.token;
  backendName = session.backend === "claude" ? "Claude" : "Codex";
  return sessionToken;
}

export const api = {
  projects: () => request<Project[]>("/api/projects"),
  models: () => request<ModelOption[]>("/api/models"),
  chooseProject: () => request<Project | undefined>("/api/projects/choose", { method: "POST" }),
  skills: (projectId: string, refresh = false) =>
    request<SkillReference[]>(`/api/projects/${projectId}/skills?refresh=${refresh}`),
  workflows: (projectId: string) =>
    request<WorkflowDefinition[]>(`/api/workflows?projectId=${projectId}`),
  createWorkflow: (projectId: string, name: string) =>
    request<WorkflowDefinition>("/api/workflows", {
      method: "POST",
      body: JSON.stringify({ projectId, name, nodes: [], edges: [] }),
    }),
  saveWorkflow: (workflow: WorkflowDefinition) =>
    request<WorkflowDefinition>(`/api/workflows/${workflow.id}`, {
      method: "PUT",
      body: JSON.stringify(workflow),
    }),
  deleteWorkflow: (workflowId: string) =>
    request<{ ok: boolean }>(`/api/workflows/${workflowId}`, { method: "DELETE" }),
  runs: (workflowId?: string) =>
    request<WorkflowRun[]>(`/api/runs${workflowId ? `?workflowId=${workflowId}` : ""}`),
  startRun: (workflowId: string, baseRef?: string, branchName?: string) =>
    request<WorkflowRun>("/api/runs", {
      method: "POST",
      body: JSON.stringify({
        workflowId,
        ...(baseRef ? { baseRef } : {}),
        ...(branchName ? { branchName } : {}),
      }),
    }),
  activities: (runId: string) => request<ActivityEntry[]>(`/api/runs/${runId}/activities`),
  openInZed: (runId: string) =>
    request<{ ok: boolean }>(`/api/runs/${runId}/open-zed`, { method: "POST" }),
  restartRun: (runId: string, nodeId: string) =>
    request<WorkflowRun>(`/api/runs/${runId}/restart`, {
      method: "POST",
      body: JSON.stringify({ nodeId }),
    }),
  submitPrompt: (runId: string, nodeRunId: string, prompt: string) =>
    request<{ ok: boolean }>(`/api/runs/${runId}/nodes/${nodeRunId}/prompt`, {
      method: "POST",
      body: JSON.stringify({ prompt }),
    }),
  steer: (runId: string, nodeRunId: string, text: string) =>
    request<{ ok: boolean }>(`/api/runs/${runId}/nodes/${nodeRunId}/steer`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  answer: (requestId: string | number, response: unknown) =>
    request<{ ok: boolean }>(`/api/attention/${requestId}/respond`, {
      method: "POST",
      body: JSON.stringify({ response }),
    }),
  cancelRun: (runId: string) =>
    request<{ ok: boolean }>(`/api/runs/${runId}/cancel`, { method: "POST" }),
  deleteRun: (runId: string, confirmDirty = false) =>
    request<{ ok: boolean }>(`/api/runs/${runId}?confirmDirty=${confirmDirty}`, {
      method: "DELETE",
    }),
};

export function connectEvents(
  token: string,
  onEvent: (event: ServerEvent) => void,
  onStatus: (connected: boolean) => void,
) {
  let currentToken = token;
  let socket: WebSocket | null = null;
  let retry: number | undefined;
  let stopped = false;
  const open = () => {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${location.host}/events?token=${encodeURIComponent(currentToken)}`);
    socket.onopen = () => onStatus(true);
    socket.onmessage = (message) => onEvent(JSON.parse(String(message.data)) as ServerEvent);
    socket.onclose = (event) => {
      onStatus(false);
      if (stopped) return;
      const reconnect = async () => {
        if (event.code === 1008) {
          try {
            currentToken = await initializeSession();
          } catch {
            // The server may still be restarting. Retry with the current token.
          }
        }
        if (!stopped) retry = window.setTimeout(open, 1_500);
      };
      void reconnect();
    };
  };
  open();
  return () => {
    stopped = true;
    if (retry) window.clearTimeout(retry);
    socket?.close();
  };
}

export function attentionForRun(attention: AttentionRequest[], runId: string) {
  return attention.filter((item) => item.runId === runId);
}
