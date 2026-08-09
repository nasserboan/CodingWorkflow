import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import fastifyWebsocket from "@fastify/websocket";
import {
  answerAttentionInputSchema,
  createWorkflowInputSchema,
  manualPromptInputSchema,
  restartRunInputSchema,
  startRunInputSchema,
  steerInputSchema,
  workflowDefinitionSchema,
} from "@coding-workflows/contracts";
import { ClaudeAgentClient, resolveClaudeBinary } from "./claude-adapter.js";
import { CodexAgentClient } from "./codex-adapter.js";
import { createConfig } from "./config.js";
import { AppDatabase } from "./database.js";
import { EventHub } from "./event-hub.js";
import { GitService } from "./git-service.js";
import { NotificationService } from "./notification-service.js";
import { WorkflowScheduler } from "./scheduler.js";

const config = createConfig();
const database = new AppDatabase(config.dataDir);
const events = new EventHub();
const git = new GitService(join(config.dataDir, "workspaces"));
const agent =
  config.backend === "claude"
    ? new ClaudeAgentClient(resolveClaudeBinary(config.claudePath))
    : new CodexAgentClient();
const scheduler = new WorkflowScheduler(
  database,
  git,
  agent,
  events,
  new NotificationService(),
);
scheduler.recoverInterruptedRuns();

const app = Fastify({ logger: true });
await app.register(fastifyWebsocket);

for (const run of database.listRuns()) {
  if (!existsSync(run.workspacePath)) continue;
  try {
    const repaired = await git.repairWorkspaceExcludes(run.workspacePath);
    if (repaired.length) app.log.info({ runId: run.id, paths: repaired }, "Repaired linked workspace Git exclusions");
  } catch (error) {
    app.log.warn({ runId: run.id, error }, "Could not repair linked workspace Git exclusions");
  }
}

const allowedOrigins = new Set([
  `http://${config.host}:${config.port}`,
  `http://localhost:${config.port}`,
  "http://127.0.0.1:5173",
  "http://localhost:5173",
]);

app.addHook("onRequest", async (request, reply) => {
  const origin = request.headers.origin;
  if (origin && !allowedOrigins.has(origin)) {
    return reply.code(403).send({ error: "Origin is not allowed" });
  }
  if (request.url === "/api/session") return;
  if (request.url.startsWith("/events")) return;
  if (request.url.startsWith("/api/")) {
    const token = request.headers["x-workflow-token"];
    if (token !== config.sessionToken) return reply.code(401).send({ error: "Invalid session token" });
  }
});

app.setErrorHandler((error, _request, reply) => {
  app.log.error(error);
  const normalized = error instanceof Error ? error : new Error(String(error));
  const reportedStatus = (normalized as Error & { statusCode?: unknown }).statusCode;
  const code =
    typeof reportedStatus === "number"
      ? reportedStatus
      : normalized.name === "ZodError"
        ? 400
        : 500;
  void reply.code(code).send({ error: normalized.message });
});

app.get("/api/session", async () => ({ token: config.sessionToken, backend: config.backend }));

app.get("/api/projects", async () => database.listProjects());

app.get("/api/models", async () => agent.listModels());

app.post("/api/projects/choose", async (_request, reply) => {
  const path = await git.chooseRepository();
  if (!path) return reply.code(204).send();
  const project = await git.inspectRepository(path);
  const existing = database.listProjects().find((item) => item.rootPath === project.rootPath);
  if (existing) project.createdAt = existing.createdAt;
  database.upsertProject(project);
  return project;
});

app.post<{ Body: { path?: string } }>("/api/projects", async (request) => {
  if (!request.body?.path) throw new Error("Repository path is required");
  const project = await git.inspectRepository(request.body.path);
  const existing = database.listProjects().find((item) => item.rootPath === project.rootPath);
  if (existing) project.createdAt = existing.createdAt;
  database.upsertProject(project);
  return project;
});

app.get<{ Params: { projectId: string }; Querystring: { refresh?: string } }>("/api/projects/:projectId/skills", async (request) => {
  const project = database.getProject(request.params.projectId);
  if (!project) throw new Error("Project not found");
  return agent.listSkills(project.rootPath, request.query.refresh === "true");
});

app.get<{ Querystring: { projectId?: string } }>("/api/workflows", async (request) =>
  database.listWorkflows(request.query.projectId),
);

app.post<{ Body: unknown }>("/api/workflows", async (request) => {
  const input = createWorkflowInputSchema.parse(request.body);
  const timestamp = new Date().toISOString();
  const workflow = workflowDefinitionSchema.parse({
    ...input,
    id: crypto.randomUUID(),
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  database.saveWorkflow(workflow);
  return workflow;
});

app.put<{ Params: { workflowId: string }; Body: unknown }>(
  "/api/workflows/:workflowId",
  async (request) => {
    const existing = database.getWorkflow(request.params.workflowId);
    if (!existing) throw new Error("Workflow not found");
    const candidate = workflowDefinitionSchema.parse({
      ...(request.body as object),
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    });
    database.saveWorkflow(candidate);
    return candidate;
  },
);

app.delete<{ Params: { workflowId: string } }>("/api/workflows/:workflowId", async (request) => {
  if (database.listRuns(request.params.workflowId).length) {
    throw new Error("Delete retained runs before deleting this workflow");
  }
  database.deleteWorkflow(request.params.workflowId);
  return { ok: true };
});

app.get<{ Querystring: { workflowId?: string } }>("/api/runs", async (request) =>
  database.listRuns(request.query.workflowId),
);

app.get<{ Params: { runId: string } }>("/api/runs/:runId/activities", async (request) =>
  database.listActivities(request.params.runId),
);

app.post<{ Params: { runId: string } }>("/api/runs/:runId/open-zed", async (request) => {
  const run = database.getRun(request.params.runId);
  if (!run) throw new Error("Run not found");
  if (!existsSync(run.workspacePath)) throw new Error("The retained workspace no longer exists");
  const command = process.platform === "darwin" ? "open" : "zed";
  const args = process.platform === "darwin" ? ["-a", "Zed", run.workspacePath] : [run.workspacePath];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
  return { ok: true };
});

app.post<{ Body: unknown }>("/api/runs", async (request) => {
  const input = startRunInputSchema.parse(request.body);
  const workflow = database.getWorkflow(input.workflowId);
  if (!workflow) throw new Error("Workflow not found");
  const project = database.getProject(workflow.projectId);
  if (!project) throw new Error("Project not found");
  return scheduler.startRun(workflow, project, input.baseRef, input.branchName);
});

app.post<{ Params: { runId: string; nodeRunId: string }; Body: unknown }>(
  "/api/runs/:runId/nodes/:nodeRunId/prompt",
  async (request) => {
    const input = manualPromptInputSchema.parse(request.body);
    scheduler.submitManualPrompt(request.params.runId, request.params.nodeRunId, input.prompt);
    return { ok: true };
  },
);

app.post<{ Params: { runId: string }; Body: unknown }>(
  "/api/runs/:runId/restart",
  async (request) => {
    const input = restartRunInputSchema.parse(request.body);
    return scheduler.restartFromNode(request.params.runId, input.nodeId);
  },
);

app.post<{ Params: { runId: string; nodeRunId: string }; Body: unknown }>(
  "/api/runs/:runId/nodes/:nodeRunId/steer",
  async (request) => {
    const input = steerInputSchema.parse(request.body);
    await scheduler.steer(request.params.runId, request.params.nodeRunId, input.text);
    return { ok: true };
  },
);

app.post<{ Params: { requestId: string }; Body: unknown }>(
  "/api/attention/:requestId/respond",
  async (request) => {
    const input = answerAttentionInputSchema.parse(request.body);
    scheduler.answerAttention(request.params.requestId, input.response);
    return { ok: true };
  },
);

app.post<{ Params: { runId: string } }>("/api/runs/:runId/cancel", async (request) => {
  await scheduler.cancel(request.params.runId);
  return { ok: true };
});

app.delete<{ Params: { runId: string }; Querystring: { confirmDirty?: string } }>(
  "/api/runs/:runId",
  async (request) => {
    const run = database.getRun(request.params.runId);
    if (!run) throw new Error("Run not found");
    if (["preparing", "running", "waiting"].includes(run.status)) {
      throw new Error("Cancel the active run before deleting it");
    }
    const project = database.getProject(run.projectId);
    if (!project) throw new Error("Project not found");
    await git.deleteWorkspace({
      projectRoot: project.rootPath,
      workspacePath: run.workspacePath,
      branchName: run.branchName,
      branchCreated: run.branchCreated !== false,
      confirmDirty: request.query.confirmDirty === "true",
    });
    database.deleteRun(run.id);
    return { ok: true };
  },
);

app.get("/events", { websocket: true }, (socket, request) => {
  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
  if (url.searchParams.get("token") !== config.sessionToken) {
    socket.close(1008, "Invalid session token");
    return;
  }
  events.addClient(socket);
  socket.send(
    JSON.stringify({
      type: "snapshot",
      runs: database.listRuns(),
      attention: database.listAttention(),
    }),
  );
});

if (existsSync(config.webDist)) {
  await app.register(fastifyStatic, { root: config.webDist });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/") || request.url.startsWith("/events")) {
      return reply.code(404).send({ error: "Not found" });
    }
    return reply.sendFile("index.html");
  });
}

const close = async () => {
  agent.stop();
  database.close();
  await app.close();
  process.exit(0);
};
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());

await app.listen({ host: config.host, port: config.port });
app.log.info(`Coding Workflows is available at http://${config.host}:${config.port}`);
