import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CodexClient, HANDOVER_OUTPUT_SCHEMA, type CodexServerRequest } from "./codex-client.js";

type SchemaNode = {
  type?: string | string[];
  properties?: Record<string, SchemaNode>;
  required?: string[];
  items?: SchemaNode;
};

function expectStrictObjectRequirements(schema: SchemaNode) {
  if (schema.properties) {
    expect(new Set(schema.required)).toEqual(new Set(Object.keys(schema.properties)));
    for (const property of Object.values(schema.properties)) expectStrictObjectRequirements(property);
  }
  if (schema.items) expectStrictObjectRequirements(schema.items);
}

describe("CodexClient", () => {
  it("requires every property in the strict handover output schema", () => {
    expectStrictObjectRequirements(HANDOVER_OUTPUT_SCHEMA as unknown as SchemaNode);
  });

  it("discovers skills, starts fresh work, and bridges approval requests", async () => {
    const fixture = join(process.cwd(), "tests", "fake-app-server.mjs");
    const client = new CodexClient(process.execPath, [fixture]);
    await client.start();
    const skills = await client.listSkills("/tmp/project", true);
    expect(skills).toHaveLength(1);
    expect(skills[0]?.path).toBe("/tmp/review/SKILL.md");
    expect(await client.listModels()).toEqual([expect.objectContaining({ model: "gpt-test", supportedReasoningEfforts: ["low", "high"] })]);

    const requestPromise = new Promise<CodexServerRequest>((resolve) => client.once("request", resolve));
    const thread = await client.startThread("/tmp/project");
    const turn = await client.startTurn({
      threadId: thread.thread.id,
      cwd: "/tmp/project",
      skill: skills[0]!,
      prompt: "Review this project",
      model: "gpt-test",
      effort: "high",
    });
    const completion = client.waitForTurn(turn.id);
    const approval = await requestPromise;
    expect(approval.method).toBe("item/commandExecution/requestApproval");
    client.respond(approval.id, { decision: "accept" });
    expect((await completion).turn.status).toBe("completed");
    client.stop();
  });
});
