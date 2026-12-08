import { beforeEach, describe, expect, it, vi } from "vitest";

import { createMCPServer } from "../src/mcp/server.js";
import { action, mutation, query } from "../src/mcp/tools/helpers.js";
import type { CallContext } from "../src/mcp/types.js";

import {
  makeValidator,
  type MockClient,
  parseSSEResponse,
} from "./mcp-helpers.js";

/** Placeholder Convex function reference; the mock client ignores it. */
const functionRef = "test:function";

const MOCK_CONVEX_URL = "https://test-deployment.convex.cloud";

vi.mock("convex/browser", () => {
  const mockClient = {
    action: vi.fn().mockResolvedValue("action-result"),
    mutation: vi.fn().mockResolvedValue({ id: "2" }),
    query: vi.fn().mockResolvedValue({ id: "1", name: "Test" }),
    setAuth: vi.fn(),
  };
  return {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- a vi.mock factory returns the module export by its name, ConvexHttpClient
    ConvexHttpClient: vi.fn(function mockConvexHttpClient() {
      return mockClient;
    }),
    mockClient,
  };
});

async function getMockClient(): Promise<MockClient> {
  const module_ = (await import("convex/browser")) as unknown as {
    mockClient: MockClient;
  };
  return module_.mockClient;
}

beforeEach(async () => {
  const mockClient = await getMockClient();
  mockClient.query.mockReset().mockResolvedValue({ id: "1", name: "Test" });
  mockClient.mutation.mockReset().mockResolvedValue({ id: "2" });
  mockClient.action.mockReset().mockResolvedValue("action-result");
  mockClient.setAuth.mockReset();
});

function mcpRequest(
  method: string,
  parameters: Record<string, unknown> = {},
  id = 1,
) {
  return new Request("http://localhost/mcp", {
    body: JSON.stringify({ id, jsonrpc: "2.0", method, params: parameters }),
    headers: {
      accept: "application/json, text/event-stream",
      authorization: "Bearer test-key",
      "Content-Type": "application/json",
    },
    method: "POST",
  });
}

function createHookCollector() {
  const calls: CallContext[] = [];
  const hook = (ctx: CallContext) => {
    calls.push({ ...ctx });
    return Promise.resolve();
  };
  return { calls, hook };
}

describe("lifecycle hooks", () => {
  it("onToolCall fires with correct context for before + success phases (AC-1, AC-2)", async () => {
    const { calls, hook } = createHookCollector();
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: { onToolCall: hook },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const response = await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }));
    await response.text();

    const before = calls.find((c) => c.phase === "before");
    expect(before).toBeDefined();
    if (!before) {
      throw new Error("Expected before hook call");
    }
    expect(before.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(before.toolName).toBe("list");
    expect(before.apiKey).toBe("test-key");
    expect(before.startedAt).toBeGreaterThan(0);

    const success = calls.find((c) => c.phase === "success");
    expect(success).toBeDefined();
    if (!success) {
      throw new Error("Expected success hook call");
    }
    expect(success.result).toEqual({ id: "1", name: "Test" });
    expect(success.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("onToolCall abort prevents execution (AC-2)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: (ctx) => {
          if (ctx.phase === "before")
            return { abort: true, errorMessage: "Rate limit exceeded" };
          return;
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const mockClient = await getMockClient();
    const response = await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }));
    const data = await parseSSEResponse(response);

    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toBe("Rate limit exceeded");
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("onToolCall abort uses default message when errorMessage not provided", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: (ctx) => {
          if (ctx.phase === "before") return { abort: true };
          return;
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "list" })),
    );
    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toBe("Tool call rejected");
  });

  it("onToolCall error phase with custom message (AC-3)", async () => {
    const mockClient = await getMockClient();
    mockClient.query.mockRejectedValueOnce(new Error("DB down"));

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: (ctx) => {
          if (ctx.phase === "error")
            return { message: "Service temporarily unavailable" };
          return;
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "list" })),
    );
    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toBe("Service temporarily unavailable");
  });

  it("per-tool onError overrides server hook (AC-4)", async () => {
    const mockClient = await getMockClient();
    mockClient.mutation.mockRejectedValueOnce(new Error("Conflict"));
    const serverHookCalled = vi.fn();

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: (ctx) => {
          if (ctx.phase === "error") {
            serverHookCalled();
            return { message: "Server-level error" };
          }
          return;
        },
      },
      tools: {
        create: mutation(functionRef, {
          args: makeValidator("object", {
            fields: { name: makeValidator("string") },
          }),
          description: "Create",
          onError: () =>
            Promise.resolve({
              message: "Project creation failed. Try again.",
            }),
        }),
      },
    });

    const data = await parseSSEResponse(
      await server.handler().POST(
        mcpRequest("tools/call", {
          arguments: { name: "test" },
          name: "create",
        }),
      ),
    );
    expect(data.result.content[0].text).toBe(
      "Project creation failed. Try again.",
    );
    expect(serverHookCalled).not.toHaveBeenCalled();
  });

  it("per-tool onError can return undefined and fall back to generic message", async () => {
    const mockClient = await getMockClient();
    mockClient.mutation.mockRejectedValueOnce(new Error("Conflict"));

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        create: mutation(functionRef, {
          args: makeValidator("object", {
            fields: { name: makeValidator("string") },
          }),
          description: "Create",
          onError: () => Promise.resolve(),
        }),
      },
    });

    const data = await parseSSEResponse(
      await server.handler().POST(
        mcpRequest("tools/call", {
          arguments: { name: "test" },
          name: "create",
        }),
      ),
    );
    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toBe("Function execution failed");
  });

  it("tags accessible in hook context (AC-5)", async () => {
    const { calls, hook } = createHookCollector();
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: { onToolCall: hook },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
          tags: { feature: "projects", tier: "premium" },
        }),
      },
    });

    const response = await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }));
    await response.text();

    const before = calls.find((c) => c.phase === "before");
    expect(before).toBeDefined();
    if (!before) {
      throw new Error("Expected before hook call");
    }
    expect(before.toolDef.tags).toEqual({
      feature: "projects",
      tier: "premium",
    });
  });

  it.each(["mutation", "action"] as const)(
    "rejects unsafe timeouts for non-cancellable %s tools",
    (type) => {
      const helper = type === "mutation" ? mutation : action;
      expect(() =>
        createMCPServer({
          auth: { validate: () => Promise.resolve(true) },
          convexUrl: MOCK_CONVEX_URL,
          tools: {
            unsafe: helper(functionRef, {
              args: makeValidator("object", { fields: {} }),
              timeout: 50,
            }),
          },
        }),
      ).toThrow(/cannot set a timeout.*cannot be cancelled safely/);
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])(
    "rejects invalid query timeout %s that would fire immediately",
    (timeout) => {
      expect(() =>
        createMCPServer({
          auth: { validate: () => Promise.resolve(true) },
          convexUrl: MOCK_CONVEX_URL,
          tools: {
            bad: query(functionRef, {
              args: makeValidator("object", { fields: {} }),
              timeout,
            }),
          },
        }),
      ).toThrow(/timeout must be a finite number of milliseconds/);
    },
  );

  it("accepts the largest query timeout setTimeout honors (2147483647 ms)", () => {
    expect(() =>
      createMCPServer({
        auth: { validate: () => Promise.resolve(true) },
        convexUrl: MOCK_CONVEX_URL,
        tools: {
          longest: query(functionRef, {
            args: makeValidator("object", { fields: {} }),
            timeout: 2_147_483_647,
          }),
        },
      }),
    ).not.toThrow();
  });

  it("query timeout 0 is accepted and disables the timeout", async () => {
    const mockClient = await getMockClient();
    // A 0 ms timer would fire before this 20 ms call resolves.
    mockClient.query.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            resolve("late");
          }, 20),
        ),
    );
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        untimed: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          timeout: 0,
        }),
      },
    });

    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "untimed" })),
    );
    expect(data.result.isError).toBeUndefined();
    expect(data.result.content[0].text).toBe('"late"');
  });

  it("timeout-enabled tool call succeeds when resolved in time", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        fast: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "Fast",
          timeout: 50,
        }),
      },
    });

    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "fast" })),
    );
    expect(data.result.isError).toBeUndefined();
    expect(JSON.parse(data.result.content[0].text)).toEqual({
      id: "1",
      name: "Test",
    });
  });

  it("timeout aborts long-running tool call (AC-6)", async () => {
    const mockClient = await getMockClient();
    mockClient.query.mockImplementation(
      () => new Promise((resolve) => setTimeout(resolve, 5000)),
    );

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        slow: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "Slow",
          timeout: 50,
        }),
      },
    });

    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "slow" })),
    );
    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toBe("Function execution failed");
  });

  it("X-Request-Id header on POST response (AC-7)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: { list: query(functionRef, { description: "List" }) },
    });

    const response = await server.handler().POST(mcpRequest("tools/list"));
    expect(response.headers.get("X-Request-Id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("X-Request-Id header on GET response (AC-7)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {},
    });

    const response = await server.handler().GET(
      new Request("http://localhost/mcp", {
        headers: { authorization: "Bearer test-key" },
      }),
    );
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
  });

  it("X-Request-Id on 401 response", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(false) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {},
    });

    const response = await server.handler().POST(mcpRequest("tools/list"));
    expect(response.status).toBe(401);
    expect(response.headers.get("X-Request-Id")).toBeTruthy();
  });

  it("before hook errors deny dispatch without leaking secrets", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(vi.fn());
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: () => {
          throw new Error("Hook exploded");
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const response = await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }));
    expect(response.status).toBe(200);
    const data = await parseSSEResponse(response);
    expect(data.result.content[0].text).toBe("Tool call rejected");
    expect(data.result.isError).toBe(true);
    const client = await getMockClient();
    expect(client.query).not.toHaveBeenCalled();
    expect(client.mutation).not.toHaveBeenCalled();
    expect(client.action).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("a stalled before hook times out without dispatch", async () => {
    vi.useFakeTimers();
    try {
      const server = createMCPServer({
        auth: { validate: () => Promise.resolve(true) },
        convexUrl: MOCK_CONVEX_URL,
        hooks: {
          onToolCall: () =>
            new Promise<never>(() => {
              /* A before hook that never settles. */
            }),
        },
        tools: {
          list: query(functionRef, {
            args: makeValidator("object", { fields: {} }),
          }),
        },
      });
      const response = server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }));
      await vi.advanceTimersByTimeAsync(10_001);
      const data = await parseSSEResponse(await response);
      expect(data.result.content[0].text).toBe("Tool call rejected");
      const mockClient = await getMockClient();
      expect(mockClient.query).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("telemetry hook errors do not change completed dispatch", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: (ctx) => {
          if (ctx.phase === "success") throw new Error("secret");
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
        }),
      },
    });
    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "list" })),
    );
    expect(data.result.isError).toBeUndefined();
    const mockClient = await getMockClient();
    expect(mockClient.query).toHaveBeenCalledOnce();
  });

  it("no hooks = existing behavior unchanged (AC-E2)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "list" })),
    );
    expect(data.result.isError).toBeUndefined();
    expect(JSON.parse(data.result.content[0].text)).toEqual({
      id: "1",
      name: "Test",
    });
  });

  it("phases fire in order: before → success", async () => {
    const { calls, hook } = createHookCollector();
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: { onToolCall: hook },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "List",
        }),
      },
    });

    const response = await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }));
    await response.text();

    expect(calls.map((c) => c.phase)).toEqual(["before", "success"]);
  });
});
