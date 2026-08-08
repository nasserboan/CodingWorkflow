import readline from "node:readline";

const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ id: message.id, result: { userAgent: "fake", platformFamily: "unix", platformOs: "macos" } });
  } else if (message.method === "skills/list") {
    send({ id: message.id, result: { data: [{ cwd: message.params.cwds[0], errors: [], skills: [{ name: "review", description: "Review code", path: "/tmp/review/SKILL.md", scope: "user", enabled: true }] }] } });
  } else if (message.method === "model/list") {
    send({ id: message.id, result: { data: [{ id: "gpt-test", model: "gpt-test", displayName: "GPT Test", description: "Test model", hidden: false, supportedReasoningEfforts: [{ reasoningEffort: "low", description: "Fast" }, { reasoningEffort: "high", description: "Thorough" }], defaultReasoningEffort: "low", isDefault: true }], nextCursor: null } });
  } else if (message.method === "thread/start") {
    send({ id: message.id, result: { thread: { id: "thread-1" }, model: "fake", modelProvider: "fake", cwd: message.params.cwd, instructionSources: [], approvalPolicy: "on-request", approvalsReviewer: "user", sandbox: { type: "workspaceWrite", writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }, reasoningEffort: null } });
  } else if (message.method === "turn/start") {
    if (message.params.model !== "gpt-test" || message.params.effort !== "high") {
      send({ id: message.id, error: { code: -32602, message: "Missing model settings" } });
      return;
    }
    send({ id: message.id, result: { turn: { id: "turn-1", items: [], itemsView: "full", status: "inProgress", error: null, startedAt: 0, completedAt: null, durationMs: null } } });
    setTimeout(() => send({ method: "item/commandExecution/requestApproval", id: 700, params: { threadId: "thread-1", turnId: "turn-1", itemId: "command-1", startedAtMs: Date.now(), command: "npm test", cwd: message.params.cwd, environmentId: null } }), 10);
  } else if (message.id === 700 && message.result) {
    const text = JSON.stringify({ summary: "Reviewed", decisions: [], artifacts: [], validations: [], risks: [], nextPrompt: "Continue" });
    send({ method: "item/agentMessage/delta", params: { threadId: "thread-1", turnId: "turn-1", itemId: "message-1", delta: text } });
    send({ method: "item/completed", params: { threadId: "thread-1", turnId: "turn-1", completedAtMs: Date.now(), item: { type: "agentMessage", id: "message-1", text, phase: "final_answer", memoryCitation: null } } });
    send({ method: "turn/completed", params: { threadId: "thread-1", turn: { id: "turn-1", items: [{ type: "agentMessage", id: "message-1", text, phase: "final_answer", memoryCitation: null }], itemsView: "full", status: "completed", error: null, startedAt: 0, completedAt: 1, durationMs: 1 } } });
  }
});
