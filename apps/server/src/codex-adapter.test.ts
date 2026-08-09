import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AgentAttentionEvent } from "./agent-client.js";
import { CodexAgentClient } from "./codex-adapter.js";
import { CodexClient } from "./codex-client.js";

describe("CodexAgentClient", () => {
  it("normalizes skills, turns, attention, and activity from the app-server protocol", async () => {
    const fixture = join(process.cwd(), "tests", "fake-app-server.mjs");
    const agent = new CodexAgentClient(new CodexClient(process.execPath, [fixture]));
    const activities: Array<{ kind: string; text: string }> = [];
    agent.on("activity", (event) => activities.push({ kind: event.kind, text: event.text }));
    await agent.start();

    const skills = await agent.listSkills("/tmp/project", true);
    expect(skills).toHaveLength(1);
    expect(skills[0]?.path).toBe("/tmp/review/SKILL.md");
    expect(await agent.listModels()).toEqual([expect.objectContaining({ model: "gpt-test", supportedReasoningEfforts: ["low", "high"] })]);

    const attentionPromise = new Promise<AgentAttentionEvent>((resolve) => agent.once("attention", resolve));
    const thread = await agent.startThread("/tmp/project");
    expect(thread).toEqual({ threadId: "thread-1" });
    const turn = await agent.startTurn({
      threadId: thread.threadId,
      cwd: "/tmp/project",
      skill: skills[0]!,
      prompt: "Review this project",
      model: "gpt-test",
      effort: "high",
    });
    expect(turn).toEqual({ turnId: "turn-1" });

    const completion = agent.waitForTurn(turn.turnId);
    const attention = await attentionPromise;
    expect(attention).toMatchObject({
      threadId: "thread-1",
      kind: "command_approval",
      title: "Command approval",
      detail: "npm test",
    });
    attention.respond({ decision: "accept" });

    const result = await completion;
    expect(result.status).toBe("completed");
    expect(result.structuredOutput).toMatchObject({ summary: "Reviewed", nextPrompt: "Continue" });
    expect(activities).toContainEqual({ kind: "output", text: expect.stringContaining("Reviewed") });
    agent.stop();
  });
});
