import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, initializeSession } from "./api.js";

describe("API request headers", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("does not label bodyless POST requests as JSON", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: "test-token" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(undefined, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await initializeSession();
    await api.chooseProject();

    const request = fetchMock.mock.calls[1] as [string, RequestInit];
    const headers = new Headers(request[1].headers);
    expect(request[0]).toBe("/api/projects/choose");
    expect(request[1].method).toBe("POST");
    expect(headers.get("content-type")).toBeNull();
    expect(headers.get("x-workflow-token")).toBe("test-token");
  });

  it("keeps JSON content type when a body is present", async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ));
    vi.stubGlobal("fetch", fetchMock);

    await api.cancelRun("run-1");
    const bodylessHeaders = new Headers((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers);
    expect(bodylessHeaders.get("content-type")).toBeNull();

    await api.steer("run-1", "node-1", "Continue");
    const bodyHeaders = new Headers((fetchMock.mock.calls[1] as [string, RequestInit])[1].headers);
    expect(bodyHeaders.get("content-type")).toBe("application/json");
  });

  it("sends a custom run branch name", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "run-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.startRun("workflow-1", "develop", "feature/custom-run");
    const init = (fetchMock.mock.calls[0] as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body))).toEqual({
      workflowId: "workflow-1",
      baseRef: "develop",
      branchName: "feature/custom-run",
    });
  });

  it("refreshes an expired server session and retries the request", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Invalid session token" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: "replacement-token" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    await api.submitPrompt("run-1", "node-1", "Continue");

    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
      "/api/runs/run-1/nodes/node-1/prompt",
      "/api/session",
      "/api/runs/run-1/nodes/node-1/prompt",
    ]);
    const retriedHeaders = new Headers((fetchMock.mock.calls[2] as [string, RequestInit])[1].headers);
    expect(retriedHeaders.get("x-workflow-token")).toBe("replacement-token");
  });

  it("sends the selected restart step", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: "run-1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.restartRun("run-1", "node-2");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/runs/run-1/restart");
    expect(JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body))).toEqual({ nodeId: "node-2" });
  });
});
