import { z } from "zod";

export const skillReferenceSchema = z.object({
  name: z.string().min(1),
  path: z.string().min(1),
  description: z.string().default(""),
  displayName: z.string().optional(),
  scope: z.string().optional(),
  enabled: z.boolean().default(true),
});
export type SkillReference = z.infer<typeof skillReferenceSchema>;

export const promptModeSchema = z.enum(["automatic", "manual"]);
export type PromptMode = z.infer<typeof promptModeSchema>;

export type ModelOption = {
  model: string;
  displayName: string;
  description: string;
  supportedReasoningEfforts: string[];
  defaultReasoningEffort: string;
  isDefault: boolean;
};

export const workflowNodeSchema = z
  .object({
    id: z.string().min(1),
    skill: skillReferenceSchema,
    promptMode: promptModeSchema,
    prompt: z.string().default(""),
    promptPlaceholder: z.string().default(""),
    model: z.string().optional(),
    reasoningEffort: z.string().optional(),
    position: z.object({ x: z.number(), y: z.number() }),
  })
  .superRefine((node, context) => {
    if (node.promptMode === "automatic" && !node.prompt.trim()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["prompt"],
        message: "Automatic nodes require a prompt",
      });
    }
  });
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export const workflowEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
});
export type WorkflowEdge = z.infer<typeof workflowEdgeSchema>;

export const workflowDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  projectId: z.string().min(1),
  nodes: z.array(workflowNodeSchema),
  edges: z.array(workflowEdgeSchema),
  viewport: z
    .object({ x: z.number(), y: z.number(), zoom: z.number() })
    .default({ x: 0, y: 0, zoom: 1 }),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  rootPath: z.string().min(1),
  currentBranch: z.string().nullable(),
  dirty: z.boolean(),
  createdAt: z.string(),
  lastOpenedAt: z.string(),
});
export type Project = z.infer<typeof projectSchema>;

export const handoverSchema = z.object({
  summary: z.string(),
  decisions: z.array(z.string()),
  artifacts: z.array(z.object({ path: z.string(), description: z.string() })),
  changedFiles: z.array(
    z.object({
      path: z.string(),
      change: z.enum(["added", "modified", "deleted"]),
    }),
  ),
  validations: z.array(
    z.object({
      command: z.string().nullable(),
      result: z.enum(["passed", "failed", "not_run"]),
      summary: z.string(),
    }),
  ),
  risks: z.array(z.string()),
  nextPrompt: z.string(),
});
export type Handover = z.infer<typeof handoverSchema>;

export const nodeRunStatusSchema = z.enum([
  "queued",
  "waiting_prompt",
  "running",
  "waiting_approval",
  "waiting_input",
  "succeeded",
  "failed",
  "canceled",
  "skipped",
]);
export type NodeRunStatus = z.infer<typeof nodeRunStatusSchema>;

export const runStatusSchema = z.enum([
  "preparing",
  "running",
  "waiting",
  "succeeded",
  "failed",
  "canceled",
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const runNodeSchema = z.object({
  id: z.string(),
  runId: z.string(),
  nodeId: z.string(),
  skillName: z.string(),
  status: nodeRunStatusSchema,
  threadId: z.string().nullable(),
  turnId: z.string().nullable(),
  runtimePrompt: z.string().nullable(),
  handover: handoverSchema.nullable(),
  error: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type RunNode = z.infer<typeof runNodeSchema>;

export const runSchema = z.object({
  id: z.string(),
  workflowId: z.string(),
  workflowName: z.string(),
  workflowSnapshot: workflowDefinitionSchema,
  projectId: z.string(),
  status: runStatusSchema,
  baseRef: z.string(),
  branchName: z.string(),
  branchCreated: z.boolean().default(true),
  workspacePath: z.string(),
  error: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
  nodes: z.array(runNodeSchema),
});
export type WorkflowRun = z.infer<typeof runSchema>;

export const attentionKindSchema = z.enum([
  "command_approval",
  "file_approval",
  "permissions",
  "user_input",
  "elicitation",
]);
export type AttentionKind = z.infer<typeof attentionKindSchema>;

export const attentionRequestSchema = z.object({
  requestId: z.union([z.string(), z.number()]),
  runId: z.string(),
  nodeRunId: z.string(),
  kind: attentionKindSchema,
  title: z.string(),
  detail: z.string(),
  payload: z.unknown(),
  createdAt: z.string(),
});
export type AttentionRequest = z.infer<typeof attentionRequestSchema>;

export type ActivityEntry = {
  id: string;
  runId: string;
  nodeRunId: string | null;
  kind: "info" | "agent" | "command" | "output" | "error";
  text: string;
  createdAt: string;
};

export type ServerEvent =
  | { type: "snapshot"; runs: WorkflowRun[]; attention: AttentionRequest[] }
  | { type: "run.updated"; run: WorkflowRun }
  | { type: "activity"; entry: ActivityEntry }
  | { type: "attention.requested"; request: AttentionRequest }
  | { type: "attention.resolved"; requestId: string | number }
  | { type: "skills.changed"; projectPath?: string }
  | { type: "server.error"; message: string };

export const createWorkflowInputSchema = z.object({
  name: z.string().trim().min(1),
  projectId: z.string().min(1),
  nodes: z.array(workflowNodeSchema).default([]),
  edges: z.array(workflowEdgeSchema).default([]),
  viewport: z
    .object({ x: z.number(), y: z.number(), zoom: z.number() })
    .default({ x: 0, y: 0, zoom: 1 }),
});

export const startRunInputSchema = z.object({
  workflowId: z.string().min(1),
  baseRef: z.string().trim().min(1).optional(),
  branchName: z.string().trim().min(1).max(250).optional(),
});

export const restartRunInputSchema = z.object({
  nodeId: z.string().min(1),
});

export const answerAttentionInputSchema = z.object({
  response: z.unknown(),
});

export const manualPromptInputSchema = z.object({
  prompt: z.string().trim().min(1),
});

export const steerInputSchema = z.object({
  text: z.string().trim().min(1),
});
