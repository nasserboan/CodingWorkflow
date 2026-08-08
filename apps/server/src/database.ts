import { mkdirSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import type {
  ActivityEntry,
  AttentionRequest,
  Project,
  WorkflowDefinition,
  WorkflowRun,
} from "@coding-workflows/contracts";

type JsonRow = { json: string };

export class AppDatabase {
  readonly sqlite: Database.Database;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.sqlite = new Database(join(dataDir, "coding-workflows.sqlite"));
    this.sqlite.pragma("journal_mode = WAL");
    this.sqlite.pragma("foreign_keys = ON");
    this.migrate();
  }

  private migrate() {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        root_path TEXT UNIQUE NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS activities (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS attention (
        request_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_workflows_project ON workflows(project_id);
      CREATE INDEX IF NOT EXISTS idx_runs_workflow ON runs(workflow_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_activities_run ON activities(run_id, created_at);
    `);
  }

  close() {
    this.sqlite.close();
  }

  listProjects(): Project[] {
    return this.sqlite
      .prepare("SELECT json FROM projects ORDER BY json_extract(json, '$.lastOpenedAt') DESC")
      .all()
      .map((row) => JSON.parse((row as JsonRow).json) as Project);
  }

  getProject(id: string): Project | undefined {
    const row = this.sqlite.prepare("SELECT json FROM projects WHERE id = ?").get(id) as
      | JsonRow
      | undefined;
    return row ? (JSON.parse(row.json) as Project) : undefined;
  }

  upsertProject(project: Project) {
    this.sqlite
      .prepare(
        `INSERT INTO projects (id, root_path, json) VALUES (@id, @rootPath, @json)
         ON CONFLICT(root_path) DO UPDATE SET id = excluded.id, json = excluded.json`,
      )
      .run({ id: project.id, rootPath: project.rootPath, json: JSON.stringify(project) });
  }

  listWorkflows(projectId?: string): WorkflowDefinition[] {
    const rows = projectId
      ? this.sqlite
          .prepare("SELECT json FROM workflows WHERE project_id = ? ORDER BY updated_at DESC")
          .all(projectId)
      : this.sqlite.prepare("SELECT json FROM workflows ORDER BY updated_at DESC").all();
    return rows.map((row) => JSON.parse((row as JsonRow).json) as WorkflowDefinition);
  }

  getWorkflow(id: string): WorkflowDefinition | undefined {
    const row = this.sqlite.prepare("SELECT json FROM workflows WHERE id = ?").get(id) as
      | JsonRow
      | undefined;
    return row ? (JSON.parse(row.json) as WorkflowDefinition) : undefined;
  }

  saveWorkflow(workflow: WorkflowDefinition) {
    this.sqlite
      .prepare(
        `INSERT INTO workflows (id, project_id, updated_at, json)
         VALUES (@id, @projectId, @updatedAt, @json)
         ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id,
           updated_at = excluded.updated_at, json = excluded.json`,
      )
      .run({
        id: workflow.id,
        projectId: workflow.projectId,
        updatedAt: workflow.updatedAt,
        json: JSON.stringify(workflow),
      });
  }

  deleteWorkflow(id: string) {
    this.sqlite.prepare("DELETE FROM workflows WHERE id = ?").run(id);
  }

  listRuns(workflowId?: string): WorkflowRun[] {
    const rows = workflowId
      ? this.sqlite
          .prepare("SELECT json FROM runs WHERE workflow_id = ? ORDER BY created_at DESC")
          .all(workflowId)
      : this.sqlite.prepare("SELECT json FROM runs ORDER BY created_at DESC LIMIT 100").all();
    return rows.map((row) => JSON.parse((row as JsonRow).json) as WorkflowRun);
  }

  getRun(id: string): WorkflowRun | undefined {
    const row = this.sqlite.prepare("SELECT json FROM runs WHERE id = ?").get(id) as
      | JsonRow
      | undefined;
    return row ? (JSON.parse(row.json) as WorkflowRun) : undefined;
  }

  saveRun(run: WorkflowRun) {
    this.sqlite
      .prepare(
        `INSERT INTO runs (id, workflow_id, created_at, json)
         VALUES (@id, @workflowId, @createdAt, @json)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json`,
      )
      .run({
        id: run.id,
        workflowId: run.workflowId,
        createdAt: run.createdAt,
        json: JSON.stringify(run),
      });
  }

  deleteRun(id: string) {
    const transaction = this.sqlite.transaction(() => {
      this.sqlite.prepare("DELETE FROM attention WHERE run_id = ?").run(id);
      this.sqlite.prepare("DELETE FROM activities WHERE run_id = ?").run(id);
      this.sqlite.prepare("DELETE FROM runs WHERE id = ?").run(id);
    });
    transaction();
  }

  addActivity(entry: ActivityEntry) {
    this.sqlite
      .prepare("INSERT INTO activities (id, run_id, created_at, json) VALUES (?, ?, ?, ?)")
      .run(entry.id, entry.runId, entry.createdAt, JSON.stringify(entry));
  }

  listActivities(runId: string): ActivityEntry[] {
    return this.sqlite
      .prepare("SELECT json FROM activities WHERE run_id = ? ORDER BY created_at")
      .all(runId)
      .map((row) => JSON.parse((row as JsonRow).json) as ActivityEntry);
  }

  saveAttention(request: AttentionRequest) {
    this.sqlite
      .prepare(
        `INSERT INTO attention (request_id, run_id, created_at, json) VALUES (?, ?, ?, ?)
         ON CONFLICT(request_id) DO UPDATE SET json = excluded.json`,
      )
      .run(String(request.requestId), request.runId, request.createdAt, JSON.stringify(request));
  }

  deleteAttention(requestId: string | number) {
    this.sqlite.prepare("DELETE FROM attention WHERE request_id = ?").run(String(requestId));
  }

  listAttention(): AttentionRequest[] {
    return this.sqlite
      .prepare("SELECT json FROM attention ORDER BY created_at")
      .all()
      .map((row) => JSON.parse((row as JsonRow).json) as AttentionRequest);
  }
}
