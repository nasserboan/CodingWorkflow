import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ClaudeAgentClient } from "./claude-adapter.js";

const fixture = join(process.cwd(), "tests", "fake-claude.mjs");
const projectDir = mkdtempSync(join(tmpdir(), "claude-adapter-"));

afterAll(() => rmSync(projectDir, { recursive: true, force: true }));

describe("ClaudeAgentClient", () => {
  it("lists project skills with path, scope, and display name derived from the skills directory", async () => {
    const skillDir = join(projectDir, ".claude", "skills", "review");
    mkdirSync(skillDir, { recursive: true });
    writeFileSync(join(skillDir, "SKILL.md"), "---\nname: Code Review\ndescription: Review code\n---\n\nReview.\n");

    const agent = new ClaudeAgentClient(fixture);
    const skills = await agent.listSkills(projectDir);
    expect(skills).toEqual([
      {
        name: "review",
        path: join(skillDir, "SKILL.md"),
        description: "Review code",
        displayName: "Code Review",
        scope: "project",
        enabled: true,
      },
    ]);
  });

  it("maps the model catalog onto ModelOption with effort levels", async () => {
    const agent = new ClaudeAgentClient(fixture);
    expect(await agent.listModels()).toEqual([
      {
        model: "claude-sonnet-5",
        displayName: "Claude Sonnet 5",
        description: "Balanced model",
        supportedReasoningEfforts: ["low", "medium", "high", "xhigh", "max"],
        defaultReasoningEffort: "high",
        isDefault: false,
      },
    ]);
  });

  it("fails with an actionable error when no claude binary is available", async () => {
    const agent = new ClaudeAgentClient(null);
    await expect(agent.listSkills(projectDir)).rejects.toThrow(/Claude Code CLI not found.*CODING_WORKFLOWS_CLAUDE_PATH/);
  });

  it("runs a turn to a structured handover with streamed activity and a sanitized child env", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-must-not-leak");
    try {
      const agent = new ClaudeAgentClient(fixture);
      const activities: Array<{ kind: string; text: string }> = [];
      agent.on("activity", (event) => activities.push({ kind: event.kind, text: event.text }));
      const attentions: Array<{ kind: string; detail: string }> = [];
      agent.on("attention", (event) => {
        attentions.push({ kind: event.kind, detail: event.detail });
        event.respond({ decision: "accept" });
      });

      const { threadId } = await agent.startThread(projectDir);
      const { turnId } = await agent.startTurn({
        threadId,
        cwd: projectDir,
        skill: { name: "review", path: join(projectDir, ".claude", "skills", "review", "SKILL.md"), description: "", enabled: true },
        prompt: "Review this project",
        model: "claude-sonnet-5",
        effort: "high",
      });
      const result = await agent.waitForTurn(turnId);

      // The fake fails the turn when it sees ANTHROPIC_API_KEY, so success proves the env was sanitized.
      expect(result.status).toBe("completed");
      expect(result.structuredOutput).toMatchObject({ summary: expect.stringContaining("/review Review this project") });
      // Full approval round-trip: the fake blocked on the command approval and saw the allow.
      expect(attentions).toEqual([{ kind: "command_approval", detail: "npm test" }]);
      expect((result.structuredOutput as { decisions: string[] }).decisions).toContainEqual(
        expect.stringContaining('approval:{"behavior":"allow"'),
      );
      expect(activities).toContainEqual({ kind: "output", text: "Working on the step." });
      expect(activities).toContainEqual({ kind: "command", text: "npm test" });
      expect(activities).toContainEqual({ kind: "output", text: "2 tests passed" });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  async function runTurn(agent: ClaudeAgentClient) {
    const { threadId } = await agent.startThread(projectDir);
    const { turnId } = await agent.startTurn({
      threadId,
      cwd: projectDir,
      skill: { name: "review", path: "unused", description: "", enabled: true },
      prompt: "Review this project",
    });
    return agent.waitForTurn(turnId);
  }

  function decisionsOf(result: { structuredOutput?: unknown }) {
    return (result.structuredOutput as { decisions: string[] }).decisions;
  }

  it("routes a denial back to the agent", async () => {
    const agent = new ClaudeAgentClient(fixture);
    agent.on("attention", (event) => event.respond({ decision: "decline" }));
    const result = await runTurn(agent);
    expect(result.status).toBe("completed");
    expect(decisionsOf(result)).toContainEqual(expect.stringContaining('approval:{"behavior":"deny"'));
  });

  it("serves AskUserQuestion as user_input and returns the answers", async () => {
    writeFileSync(join(projectDir, "ask-questions"), "");
    try {
      const agent = new ClaudeAgentClient(fixture);
      let seen: { kind: string; payload: unknown } | undefined;
      agent.on("attention", (event) => {
        seen = { kind: event.kind, payload: event.payload };
        event.respond({ answers: { "Which strategy?": "Safe" }, response: "free-text note" });
      });
      const result = await runTurn(agent);
      expect(seen?.kind).toBe("user_input");
      expect(seen?.payload).toMatchObject({ toolName: "AskUserQuestion" });
      const approval = decisionsOf(result).find((entry) => entry.startsWith("approval:"))!;
      expect(approval).toContain('"answers":{"Which strategy?":"Safe"}');
      expect(approval).toContain('"response":"free-text note"');
    } finally {
      rmSync(join(projectDir, "ask-questions"));
    }
  });

  it("serves elicitation and passes the submitted content through", async () => {
    writeFileSync(join(projectDir, "elicit"), "");
    try {
      const agent = new ClaudeAgentClient(fixture);
      let seen: { kind: string; detail: string } | undefined;
      agent.on("attention", (event) => {
        seen = { kind: event.kind, detail: event.detail };
        event.respond({ action: "accept", content: { url: "https://api.example.com" }, _meta: null });
      });
      const result = await runTurn(agent);
      expect(seen).toEqual({ kind: "elicitation", detail: "Provide the API base URL" });
      const approval = decisionsOf(result).find((entry) => entry.startsWith("approval:"))!;
      expect(approval).toContain('"action":"accept"');
      expect(approval).toContain("api.example.com");
    } finally {
      rmSync(join(projectDir, "elicit"));
    }
  });

  it("serves Edit approvals as file_approval with the edit inputs in the payload", async () => {
    writeFileSync(join(projectDir, "ask-edit"), "");
    try {
      const agent = new ClaudeAgentClient(fixture);
      let seen: { kind: string; detail: string; payload: unknown } | undefined;
      agent.on("attention", (event) => {
        seen = { kind: event.kind, detail: event.detail, payload: event.payload };
        event.respond({ decision: "accept" });
      });
      const result = await runTurn(agent);
      expect(result.status).toBe("completed");
      expect(seen?.kind).toBe("file_approval");
      expect(seen?.detail).toBe("src/app.ts");
      expect(seen?.payload).toMatchObject({
        toolName: "Edit",
        input: { file_path: "src/app.ts", old_string: "const a = 1;", new_string: "const a = 2;" },
      });
    } finally {
      rmSync(join(projectDir, "ask-edit"));
    }
  });

  it("delivers steered text into the running turn", async () => {
    // The await-steer flag makes the fake hold the turn open until a steer
    // arrives, so the test does not depend on stdio write ordering.
    writeFileSync(join(projectDir, "await-steer"), "");
    try {
      const agent = new ClaudeAgentClient(fixture);
      agent.on("attention", (event) => event.respond({ decision: "accept" }));
      const { threadId } = await agent.startThread(projectDir);
      const { turnId } = await agent.startTurn({
        threadId,
        cwd: projectDir,
        skill: { name: "review", path: "unused", description: "", enabled: true },
        prompt: "Review this project",
      });
      await agent.steer(threadId, turnId, "Also check the lint rules");
      const result = await agent.waitForTurn(turnId);
      expect(result.status).toBe("completed");
      expect(decisionsOf(result)).toContainEqual("steer:Also check the lint rules");
    } finally {
      rmSync(join(projectDir, "await-steer"));
    }
  });

  it("interrupt stops the running turn", async () => {
    const agent = new ClaudeAgentClient(fixture);
    const { threadId } = await agent.startThread(projectDir);
    const { turnId } = await agent.startTurn({
      threadId,
      cwd: projectDir,
      skill: { name: "review", path: "unused", description: "", enabled: true },
      prompt: "Review this project",
    });
    // The fake blocks on a command approval, so attention means the turn is mid-flight.
    agent.on("attention", () => void agent.interrupt(threadId, turnId).catch(() => {}));
    const result = await agent.waitForTurn(turnId);
    expect(result.status).toBe("failed");
    expect(result.error).toContain("error_during_execution");
  });

  it("maps structured-output retry exhaustion to a failed turn", async () => {
    writeFileSync(join(projectDir, "fail-turn"), "");
    try {
      const agent = new ClaudeAgentClient(fixture);
      const { threadId } = await agent.startThread(projectDir);
      const { turnId } = await agent.startTurn({
        threadId,
        cwd: projectDir,
        skill: { name: "review", path: "unused", description: "", enabled: true },
        prompt: "Review this project",
      });
      const result = await agent.waitForTurn(turnId);
      expect(result.status).toBe("failed");
      expect(result.error).toContain("error_max_structured_output_retries");
    } finally {
      rmSync(join(projectDir, "fail-turn"));
    }
  });
});
