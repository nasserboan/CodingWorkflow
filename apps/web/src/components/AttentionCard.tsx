import { useMemo, useState } from "react";
import type { AttentionRequest } from "@coding-workflows/contracts";

type Props = {
  request: AttentionRequest;
  onRespond: (response: unknown) => Promise<void>;
};

type Payload = {
  // Codex requests carry { method, params }; Claude requests carry { toolName, input }.
  method?: string;
  params?: Record<string, unknown>;
  toolName?: string;
  input?: Record<string, unknown>;
};

type Question = {
  id?: string;
  header: string;
  question: string;
  options?: Array<{ label: string; description: string }> | null;
};

function questionKey(question: Question, index: number) {
  return question.id ?? `${index}:${question.question}`;
}

function EditPreview({ input }: { input: Record<string, unknown> }) {
  // Edit: old_string/new_string; Write: content; MultiEdit: edits[]; NotebookEdit: new_source.
  const pairs: Array<{ before: string | null; after: string | null }> = [];
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits as Array<Record<string, unknown>>) {
      pairs.push({
        before: typeof edit.old_string === "string" ? edit.old_string : null,
        after: typeof edit.new_string === "string" ? edit.new_string : null,
      });
    }
  } else {
    const before = typeof input.old_string === "string" ? input.old_string : null;
    const after =
      typeof input.new_string === "string"
        ? input.new_string
        : typeof input.content === "string"
          ? input.content
          : typeof input.new_source === "string"
            ? input.new_source
            : null;
    pairs.push({ before, after });
  }
  const visible = pairs.filter((pair) => pair.before !== null || pair.after !== null);
  if (!visible.length) return null;
  return (
    <div className="attention-diff">
      {visible.map((pair, index) => (
        <div key={index}>
          {pair.before !== null && <pre className="diff-removed">{pair.before}</pre>}
          {pair.after !== null && <pre className="diff-added">{pair.after}</pre>}
        </div>
      ))}
    </div>
  );
}

export function AttentionCard({ request, onRespond }: Props) {
  const payload = request.payload as Payload;
  const params = payload.params ?? {};
  const claudeInput = payload.input;
  const rawQuestions = Array.isArray(params.questions)
    ? params.questions
    : Array.isArray(claudeInput?.questions)
      ? claudeInput.questions
      : [];
  const questions = rawQuestions as Question[];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [content, setContent] = useState("{}");
  const [busy, setBusy] = useState(false);
  const detail = useMemo(() => {
    if (typeof params.command === "string") return params.command;
    if (typeof params.reason === "string") return params.reason;
    return request.detail;
  }, [params, request.detail]);

  const respond = async (response: unknown) => {
    setBusy(true);
    try {
      await onRespond(response);
    } finally {
      setBusy(false);
    }
  };

  if (request.kind === "command_approval" || request.kind === "file_approval") {
    return (
      <div className="attention-card">
        <span className="attention-label">Needs approval</span>
        <h4>{request.title}</h4>
        <pre>{detail}</pre>
        {request.kind === "file_approval" && claudeInput ? <EditPreview input={claudeInput} /> : null}
        <div className="button-row">
          <button disabled={busy} onClick={() => void respond({ decision: "accept" })}>Approve once</button>
          {/* Claude has no session-scoped grant wired yet, so don't offer one. */}
          {!payload.toolName && (
            <button className="secondary" disabled={busy} onClick={() => void respond({ decision: "acceptForSession" })}>For session</button>
          )}
          <button className="danger ghost" disabled={busy} onClick={() => void respond({ decision: "decline" })}>Decline</button>
        </div>
      </div>
    );
  }

  if (request.kind === "permissions" && payload.toolName) {
    const command = typeof claudeInput?.command === "string" ? claudeInput.command : null;
    return (
      <div className="attention-card">
        <span className="attention-label">Additional access</span>
        <h4>{request.title}</h4>
        <pre>{request.detail}</pre>
        {command && <pre>{command}</pre>}
        <div className="button-row">
          <button disabled={busy} onClick={() => void respond({ decision: "accept" })}>Allow</button>
          <button className="danger ghost" disabled={busy} onClick={() => void respond({ decision: "decline" })}>Deny</button>
        </div>
      </div>
    );
  }

  if (request.kind === "permissions") {
    const requested = params.permissions as { network?: unknown; fileSystem?: unknown } | undefined;
    const permissions = {
      ...(requested?.network ? { network: requested.network } : {}),
      ...(requested?.fileSystem ? { fileSystem: requested.fileSystem } : {}),
    };
    return (
      <div className="attention-card">
        <span className="attention-label">Additional access</span>
        <h4>{request.title}</h4>
        <pre>{JSON.stringify(requested, null, 2)}</pre>
        <div className="button-row">
          <button disabled={busy} onClick={() => void respond({ permissions, scope: "turn" })}>Allow for turn</button>
          <button className="secondary" disabled={busy} onClick={() => void respond({ permissions, scope: "session" })}>Allow for session</button>
          <button className="danger ghost" disabled={busy} onClick={() => void respond({ permissions: {}, scope: "turn" })}>Deny</button>
        </div>
      </div>
    );
  }

  if (request.kind === "user_input") {
    const isClaude = payload.toolName === "AskUserQuestion";
    const submit = () => {
      if (isClaude) {
        // Claude's AskUserQuestion output: answers keyed by the question text.
        return respond({
          answers: Object.fromEntries(questions.map((question, index) => [question.question, answers[questionKey(question, index)] ?? ""])),
        });
      }
      return respond({ answers: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answers: [answer] }])) });
    };
    return (
      <div className="attention-card">
        <span className="attention-label">Question</span>
        <h4>{request.title}</h4>
        {questions.map((question, index) => {
          const key = questionKey(question, index);
          return (
            <label className="field" key={key}>
              <span>{question.header}</span>
              <small>{question.question}</small>
              {question.options?.length ? (
                <select value={answers[key] ?? ""} onChange={(event) => setAnswers({ ...answers, [key]: event.target.value })}>
                  <option value="">Choose…</option>
                  {question.options.map((option) => <option key={option.label}>{option.label}</option>)}
                </select>
              ) : (
                <input value={answers[key] ?? ""} onChange={(event) => setAnswers({ ...answers, [key]: event.target.value })} />
              )}
            </label>
          );
        })}
        <div className="button-row">
          <button
            disabled={busy || questions.some((question, index) => !answers[questionKey(question, index)]?.trim())}
            onClick={() => void submit()}
          >Submit</button>
        </div>
      </div>
    );
  }

  return (
    <div className="attention-card">
      <span className="attention-label">Connector input</span>
      <h4>{request.title}</h4>
      <p>{request.detail}</p>
      <textarea rows={4} value={content} onChange={(event) => setContent(event.target.value)} />
      <div className="button-row">
        <button disabled={busy} onClick={() => {
          let parsed: unknown = content;
          try { parsed = JSON.parse(content); } catch { /* submit string */ }
          void respond({ action: "accept", content: parsed, _meta: null });
        }}>Submit</button>
        <button className="danger ghost" disabled={busy} onClick={() => void respond({ action: "decline", content: null, _meta: null })}>Decline</button>
      </div>
    </div>
  );
}
