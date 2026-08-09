// Fake `claude` CLI speaking the Agent SDK's stream-json control protocol
// (the analogue of fake-app-server.mjs for the Codex backend). The SDK spawns
// this file via node with --input-format/--output-format stream-json args.
import readline from "node:readline";

const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

send({
  type: "system",
  subtype: "init",
  session_id: "session-1",
  uuid: "00000000-0000-0000-0000-000000000001",
  cwd: process.cwd(),
  tools: [],
  model: "claude-sonnet-5",
  permissionMode: "default",
  skills: ["review"],
  slash_commands: ["review"],
  apiKeySource: "none",
  capabilities: [],
});

lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.type === "control_request" && message.request?.subtype === "initialize") {
    send({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: message.request_id,
        response: {
          commands: [
            { name: "review", description: "Review code", argumentHint: "" },
            { name: "compact", description: "Built-in command without a SKILL.md", argumentHint: "" },
          ],
          models: [
            {
              value: "claude-sonnet-5",
              displayName: "Claude Sonnet 5",
              description: "Balanced model",
              supportsEffort: true,
              supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"],
            },
          ],
          output_style: "default",
          available_output_styles: ["default"],
          agents: [],
          account: { subscriptionType: "pro", tokenSource: "claude.ai", apiProvider: "firstParty" },
        },
      },
    });
  }
});
