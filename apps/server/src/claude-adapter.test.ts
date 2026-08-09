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
      expect(activities).toContainEqual({ kind: "output", text: "Working on the step." });
      expect(activities).toContainEqual({ kind: "command", text: "npm test" });
      expect(activities).toContainEqual({ kind: "output", text: "2 tests passed" });
    } finally {
      vi.unstubAllEnvs();
    }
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
