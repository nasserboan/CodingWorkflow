import { useMemo, useState } from "react";
import type { AttentionRequest } from "@coding-workflows/contracts";

type Props = {
  request: AttentionRequest;
  onRespond: (response: unknown) => Promise<void>;
};

type Payload = { method?: string; params?: Record<string, unknown> };

export function AttentionCard({ request, onRespond }: Props) {
  const payload = request.payload as Payload;
  const params = payload.params ?? {};
  const questions = Array.isArray(params.questions)
    ? (params.questions as Array<{ id: string; header: string; question: string; options?: Array<{ label: string; description: string }> | null }>)
    : [];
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
        <div className="button-row">
          <button disabled={busy} onClick={() => void respond({ decision: "accept" })}>Approve once</button>
          <button className="secondary" disabled={busy} onClick={() => void respond({ decision: "acceptForSession" })}>For session</button>
          <button className="danger ghost" disabled={busy} onClick={() => void respond({ decision: "decline" })}>Decline</button>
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
    return (
      <div className="attention-card">
        <span className="attention-label">Question</span>
        <h4>{request.title}</h4>
        {questions.map((question) => (
          <label className="field" key={question.id}>
            <span>{question.header}</span>
            <small>{question.question}</small>
            {question.options?.length ? (
              <select value={answers[question.id] ?? ""} onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })}>
                <option value="">Choose…</option>
                {question.options.map((option) => <option key={option.label}>{option.label}</option>)}
              </select>
            ) : (
              <input value={answers[question.id] ?? ""} onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })} />
            )}
          </label>
        ))}
        <div className="button-row">
          <button
            disabled={busy || questions.some((question) => !answers[question.id]?.trim())}
            onClick={() => void respond({ answers: Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { answers: [answer] }])) })}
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
