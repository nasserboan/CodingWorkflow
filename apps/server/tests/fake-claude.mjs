// Fake `claude` CLI speaking the Agent SDK's stream-json control protocol
// (the analogue of fake-app-server.mjs for the Codex backend). The SDK spawns
// this file via node with --input-format/--output-format stream-json args.
//
// Turn behavior: a user message gets an assistant message (text + Bash
// tool_use), a tool-result user message, and a success result with the
// structured handover. A `fail-turn` file in the cwd forces
// error_max_structured_output_retries; a leaked ANTHROPIC_API_KEY forces
// error_during_execution so env-sanitization failures are loud.
import { existsSync } from "node:fs";
import { join } from "node:path";
import readline from "node:readline";

const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
let uuidCounter = 0;
const nextUuid = () => `00000000-0000-0000-0000-${String(++uuidCounter).padStart(12, "0")}`;
const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

function resultBase(subtype, isError) {
  return {
    type: "result",
    subtype,
    duration_ms: 5,
    duration_api_ms: 5,
    is_error: isError,
    num_turns: 1,
    stop_reason: null,
    total_cost_usd: 0,
    usage,
    permission_denials: [],
    ...(isError ? { errors: [subtype] } : {}),
    uuid: nextUuid(),
    session_id: "session-1",
  };
}

// Pending approval round-trips: request_id → callback receiving the SDK's answer.
const pendingRequests = new Map();

function requestApproval(request, onAnswer) {
  const requestId = `req-${request.subtype}-${++uuidCounter}`;
  pendingRequests.set(requestId, onAnswer);
  send({ type: "control_request", request_id: requestId, request });
}

// Flag files in cwd pick which attention kind the turn raises (default: Bash approval).
function approvalRequestFor() {
  if (existsSync(join(process.cwd(), "ask-questions"))) {
    return {
      subtype: "can_use_tool",
      tool_name: "AskUserQuestion",
      input: {
        questions: [
          {
            question: "Which strategy?",
            header: "Strategy",
            options: [
              { label: "Safe", description: "Take the safe path" },
              { label: "Fast", description: "Take the fast path" },
            ],
            multiSelect: false,
          },
        ],
      },
      tool_use_id: "tool-ask",
    };
  }
  if (existsSync(join(process.cwd(), "elicit"))) {
    return { subtype: "elicitation", mcp_server_name: "fake-connector", message: "Provide the API base URL", mode: "form" };
  }
  if (existsSync(join(process.cwd(), "ask-edit"))) {
    return {
      subtype: "can_use_tool",
      tool_name: "Edit",
      input: { file_path: "src/app.ts", old_string: "const a = 1;", new_string: "const a = 2;" },
      tool_use_id: "tool-edit",
    };
  }
  return { subtype: "can_use_tool", tool_name: "Bash", input: { command: "npm test" }, tool_use_id: "tool-1" };
}

// User messages arriving mid-turn are steers: recorded into the handover so
// tests can assert delivery. An `await-steer` file in cwd makes the turn wait
// for one before completing, removing any stdio ordering race from the test.
let turnActive = false;
const steered = [];
let onSteer = null;

function handleUserMessage(message) {
  const text = typeof message.message.content === "string" ? message.message.content : "";
  if (turnActive) {
    steered.push(text);
    if (onSteer) {
      const resume = onSteer;
      onSteer = null;
      resume();
    }
    return;
  }
  if (process.env.ANTHROPIC_API_KEY) {
    send(resultBase("error_during_execution", true));
    return;
  }
  if (existsSync(join(process.cwd(), "fail-turn"))) {
    send(resultBase("error_max_structured_output_retries", true));
    return;
  }
  turnActive = true;
  requestApproval(approvalRequestFor(), (answer) => completeTurn(text, answer));
}

function completeTurn(promptText, approvalAnswer) {
  if (existsSync(join(process.cwd(), "await-steer")) && steered.length === 0) {
    onSteer = () => completeTurn(promptText, approvalAnswer);
    return;
  }
  turnActive = false;
  send({
    type: "assistant",
    message: {
      id: "msg-1",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5",
      content: [
        { type: "text", text: "Working on the step." },
        { type: "tool_use", id: "tool-1", name: "Bash", input: { command: "npm test" } },
      ],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage,
    },
    parent_tool_use_id: null,
    uuid: nextUuid(),
    session_id: "session-1",
  });
  send({
    type: "user",
    // Array-shaped tool_result content — the form the real CLI commonly emits.
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tool-1", content: [{ type: "text", text: "2 tests passed" }] }] },
    parent_tool_use_id: null,
    tool_use_result: { stdout: "2 tests passed" },
    uuid: nextUuid(),
    session_id: "session-1",
  });
  send({
    ...resultBase("success", false),
    result: "Done",
    structured_output: {
      summary: `Handled: ${promptText.split("\n")[0].slice(0, 80)}`,
      decisions: [
        promptText.includes("Direct predecessor handovers") ? "saw-predecessor-handovers" : "no-predecessor-handovers",
        `approval:${JSON.stringify(approvalAnswer)}`,
        ...steered.map((text) => `steer:${text}`),
      ],
      artifacts: [],
      validations: [{ command: "npm test", result: "passed", summary: "2 tests passed" }],
      risks: [],
      nextPrompt: "Continue with the next step",
    },
  });
}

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
  if (message.type === "user") {
    handleUserMessage(message);
  } else if (message.type === "control_response" && pendingRequests.has(message.response?.request_id)) {
    const onAnswer = pendingRequests.get(message.response.request_id);
    pendingRequests.delete(message.response.request_id);
    onAnswer(message.response.response ?? { error: message.response.error });
  } else if (message.type === "control_request" && message.request?.subtype === "interrupt") {
    // Abort the in-flight turn like the real CLI: ack the interrupt, abandon
    // any pending approval, and end the turn with an error result.
    pendingRequests.clear();
    onSteer = null;
    turnActive = false;
    send({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response: {} } });
    send(resultBase("error_during_execution", true));
  } else if (message.type === "control_request" && message.request?.subtype === "initialize") {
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
