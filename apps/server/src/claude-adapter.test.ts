import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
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
});
