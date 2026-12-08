/**
 * Tests for hook-driven request context propagation (issues #16 + #17).
 *
 * - extendArgs: hook injects server-resolved context into dispatched args.
 * - Reserved `_` prefix: framework rejects client-supplied `_*` keys to
 *   prevent caller spoofing of server-injected fields.
 * - Schema stripping: `_*` fields are removed from the published JSON Schema
 *   so MCP clients neither see nor pass them.
 */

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
    action: vi.fn().mockResolvedValue({ ok: true }),
    mutation: vi.fn().mockResolvedValue({ ok: true }),
    query: vi.fn().mockResolvedValue({ ok: true }),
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
  mockClient.query.mockReset().mockResolvedValue({ ok: true });
  mockClient.mutation.mockReset().mockResolvedValue({ ok: true });
  mockClient.action.mockReset().mockResolvedValue({ ok: true });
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

const toolBuilders = { action, mutation, query };

/** A server whose `before` hook injects `_injected` into one `toolType` tool. */
function buildExtendingServer(toolType: keyof typeof toolBuilders) {
  return createMCPServer({
    auth: { validate: () => Promise.resolve(true) },
    convexUrl: MOCK_CONVEX_URL,
    hooks: {
      onToolCall: ({ phase }) => {
        if (phase !== "before") return;
        return { extendArgs: { _injected: "ctx" } };
      },
    },
    tools: {
      tool: toolBuilders[toolType](functionRef, {
        args: makeValidator("object", {
          fields: {
            _injected: makeValidator("string"),
            x: makeValidator("string"),
          },
        }),
        description: "tool",
      }),
    },
  });
}

describe("context propagation: extendArgs", () => {
  it("merges hook-supplied extendArgs into dispatched args (query)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: ({ apiKey, phase }) => {
          if (phase !== "before") return;
          return { extendArgs: { _mcpApiKey: apiKey, _mcpScope: "read" } };
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: {
              _mcpApiKey: makeValidator("string"),
              _mcpScope: makeValidator("string"),
              userArg: makeValidator("string"),
            },
          }),
          description: "List",
        }),
      },
    });

    const mockClient = await getMockClient();
    const response = await server.handler().POST(
      mcpRequest("tools/call", {
        arguments: { userArg: "hello" },
        name: "list",
      }),
    );
    await response.text();

    expect(mockClient.query).toHaveBeenCalledTimes(1);
    expect(mockClient.query).toHaveBeenCalledWith(functionRef, {
      _mcpApiKey: "test-key",
      _mcpScope: "read",
      userArg: "hello",
    });
  });

  it("merges extendArgs for mutations and actions too", async () => {
    const mockClient = await getMockClient();

    for (const t of ["query", "mutation", "action"] as const) {
      mockClient[t].mockClear();
      const server = buildExtendingServer(t);
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: { x: "v" }, name: "tool" }))
        .then((r) => r.text());
      expect(mockClient[t]).toHaveBeenCalledWith(functionRef, {
        _injected: "ctx",
        x: "v",
      });
    }
  });

  it("extendArgs takes precedence over request args on key collision (server-side wins)", async () => {
    // Note: only possible when the colliding key does NOT start with `_` (those
    // are rejected upfront). Hook-wins matters for non-reserved keys when a
    // consumer chooses to override request data — uncommon but supported.
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: ({ phase }) => {
          if (phase !== "before") return;
          return { extendArgs: { tenantId: "server-resolved" } };
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: { tenantId: makeValidator("string") },
          }),
          description: "list",
        }),
      },
    });

    const mockClient = await getMockClient();
    await server
      .handler()
      .POST(
        mcpRequest("tools/call", {
          arguments: { tenantId: "client-supplied" },
          name: "list",
        }),
      )
      .then((r) => r.text());

    expect(mockClient.query).toHaveBeenCalledWith(functionRef, {
      tenantId: "server-resolved",
    });
  });

  it("undefined / empty extendArgs is a no-op", async () => {
    const cases: {
      extendArgs?: Record<string, unknown>;
      label: string;
    }[] = [{ label: "undefined" }, { extendArgs: {}, label: "empty" }];

    for (const { extendArgs } of cases) {
      const mockClient = await getMockClient();
      mockClient.query.mockClear();

      const server = createMCPServer({
        auth: { validate: () => Promise.resolve(true) },
        convexUrl: MOCK_CONVEX_URL,
        hooks: {
          onToolCall: ({ phase }) => {
            if (phase !== "before") return;
            return extendArgs === undefined ? undefined : { extendArgs };
          },
        },
        tools: {
          list: query(functionRef, {
            args: makeValidator("object", {
              fields: { x: makeValidator("string") },
            }),
            description: "list",
          }),
        },
      });

      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: { x: "v" }, name: "list" }))
        .then((r) => r.text());

      expect(mockClient.query).toHaveBeenCalledWith(functionRef, { x: "v" });
    }
  });

  it("abort wins over extendArgs — dispatch never happens", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: ({ phase }) => {
          if (phase !== "before") return;
          return {
            abort: true,
            errorMessage: "blocked",
            extendArgs: { _x: "ignored" },
          };
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "list",
        }),
      },
    });

    const mockClient = await getMockClient();
    const data = await parseSSEResponse(
      await server
        .handler()
        .POST(mcpRequest("tools/call", { arguments: {}, name: "list" })),
    );
    expect(data.result?.isError).toBe(true);
    expect(data.result?.content[0]?.text).toBe("blocked");
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("error and success phases ignore extendArgs (only `before` honors it)", async () => {
    const seen: CallContext[] = [];
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: (ctx) => {
          seen.push({ ...ctx });
          // Returning extendArgs from non-before phases is allowed but ignored.
          return { extendArgs: { _phase: ctx.phase } };
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
          description: "list",
        }),
      },
    });

    const mockClient = await getMockClient();
    await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: {}, name: "list" }))
      .then((r) => r.text());

    // Hook fired in "before" + "success"; only "before" affected dispatch.
    const phases = seen.map((c) => c.phase);
    expect(phases).toContain("before");
    expect(phases).toContain("success");
    expect(mockClient.query).toHaveBeenCalledWith(functionRef, {
      _phase: "before",
    });
  });
});

describe("context propagation: reserved `_` prefix rejection", () => {
  /**
   * Defense in depth: there are two layers that prevent caller-supplied `_*` args.
   *
   *  1. Schema layer — `_*` keys are stripped from the published JSON Schema
   *     (covered by the "schema stripping" suite). The MCP SDK then strips
   *     undeclared args, `_*` keys included, when it parses the call, BEFORE
   *     our handler runs.
   *  2. Handler layer — even if a caller bypasses the SDK and reaches our
   *     handler with `_*` keys (custom transport, bypassed validation), the
   *     framework rejects with a clear "Reserved arg keys not allowed"
   *     message. This is what these tests cover by invoking the registered
   *     tool callback directly.
   */
  it("handler rejects `_*` args before hook runs (defense-in-depth)", async () => {
    const { prepareTools, registerTools } =
      await import("../src/mcp/tools/register.js");
    type ToolHandler = (
      arguments_: Record<string, unknown>,
    ) => Promise<{ content: { text: string }[]; isError?: boolean }>;

    const mockClient = await getMockClient();
    const hookSpy = vi.fn();
    const captured: { handler?: ToolHandler } = {};
    const fakeServer = {
      registerTool: (_name: string, _config: unknown, h: ToolHandler) => {
        captured.handler = h;
      },
    };

    const prepared = prepareTools({
      list: query(functionRef, {
        args: makeValidator("object", {
          fields: { _mcpApiKey: makeValidator("string") },
        }),
        description: "list",
      }),
    });
    registerTools(
      fakeServer as unknown as Parameters<typeof registerTools>[0],
      prepared,
      {
        apiKey: "test-key",
        client: mockClient,
        hooks: {
          onToolCall: (ctx) => {
            hookSpy(ctx.phase);
          },
        },
        requestId: "test-request-id",
      },
    );

    const handler = captured.handler;
    if (!handler) throw new Error("registerTools did not register a handler");
    const result = await handler({ _mcpApiKey: "spoofed" });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("Reserved arg keys not allowed");
    expect(result.content[0]?.text).toContain("_mcpApiKey");
    expect(hookSpy).not.toHaveBeenCalled();
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("handler error message lists every reserved key supplied", async () => {
    const { prepareTools, registerTools } =
      await import("../src/mcp/tools/register.js");
    type ToolHandler = (
      arguments_: Record<string, unknown>,
    ) => Promise<{ content: { text: string }[]; isError?: boolean }>;

    const mockClient = await getMockClient();
    const captured: { handler?: ToolHandler } = {};
    const fakeServer = {
      registerTool: (_name: string, _config: unknown, h: ToolHandler) => {
        captured.handler = h;
      },
    };

    const prepared = prepareTools({
      list: query(functionRef, {
        args: makeValidator("object", { fields: {} }),
        description: "list",
      }),
    });
    registerTools(
      fakeServer as unknown as Parameters<typeof registerTools>[0],
      prepared,
      {
        apiKey: "test-key",
        client: mockClient,
        requestId: "test-request-id",
      },
    );

    const handler = captured.handler;
    if (!handler) throw new Error("registerTools did not register a handler");
    const result = await handler({ _a: 1, _b: 2, ok: 3 });

    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("_a");
    expect(result.content[0]?.text).toContain("_b");
    expect(result.content[0]?.text).not.toMatch(/\bok\b/);
  });

  it("MCP SDK schema-strip (layer 1): client-supplied `_*` keys never reach the dispatched action", async () => {
    // The MCP SDK validates request args against the published JSON Schema.
    // Since `prepareTools` strips `_*` from the published shape, the SDK's
    // Zod validator drops `_*` keys from incoming args without an error (Zod
    // default strip mode). So the dispatched call never carries the spoofed
    // value: the security property we want.
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: ({ phase }) => {
          if (phase !== "before") return;
          return { extendArgs: { _mcpApiKey: "server-validated" } };
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: {
              _mcpApiKey: makeValidator("string"),
              userArg: makeValidator("string"),
            },
          }),
          description: "list",
        }),
      },
    });

    const mockClient = await getMockClient();
    await server
      .handler()
      .POST(
        mcpRequest("tools/call", {
          arguments: { _mcpApiKey: "spoofed", userArg: "v" },
          name: "list",
        }),
      )
      .then((r) => r.text());

    // The dispatched args hold the server-validated value and nothing else.
    // The spoofed `_mcpApiKey: "spoofed"` was stripped by the SDK before
    // our handler ran, then the hook injected the trusted value.
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    expect(mockClient.query).toHaveBeenCalledWith(functionRef, {
      _mcpApiKey: "server-validated",
      userArg: "v",
    });
  });

  it("hook-supplied `_*` keys via extendArgs bypass the reject (server is trusted)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      hooks: {
        onToolCall: ({ phase }) => {
          if (phase !== "before") return;
          return { extendArgs: { _mcpApiKey: "server-injected" } };
        },
      },
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: {
              _mcpApiKey: makeValidator("string"),
              x: makeValidator("string"),
            },
          }),
          description: "list",
        }),
      },
    });

    const mockClient = await getMockClient();
    await server
      .handler()
      .POST(mcpRequest("tools/call", { arguments: { x: "v" }, name: "list" }))
      .then((r) => r.text());

    expect(mockClient.query).toHaveBeenCalledWith(functionRef, {
      _mcpApiKey: "server-injected",
      x: "v",
    });
  });

  it("only top-level keys are rejected — nested `_*` keys pass through unchanged", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: {
              payload: makeValidator("object", {
                fields: { _internal: makeValidator("string") },
              }),
            },
          }),
          description: "list",
        }),
      },
    });

    const mockClient = await getMockClient();
    await server
      .handler()
      .POST(
        mcpRequest("tools/call", {
          arguments: { payload: { _internal: "client-data" } },
          name: "list",
        }),
      )
      .then((r) => r.text());

    // Top-level reject doesn't recurse — nested `_internal` is consumer territory.
    expect(mockClient.query).toHaveBeenCalledWith(functionRef, {
      payload: { _internal: "client-data" },
    });
  });
});

describe("context propagation: schema stripping", () => {
  it("strips `_*` keys from published tool inputSchema", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: {
              _mcpApiKey: makeValidator("string"),
              _mcpScope: makeValidator("string"),
              userArg: makeValidator("string"),
            },
          }),
          description: "list",
        }),
      },
    });

    const data = await parseSSEResponse(
      await server.handler().POST(mcpRequest("tools/list", {})),
    );
    const text = data.result?.content?.[0]?.text;
    const parsed = text
      ? JSON.parse(text)
      : (data.result as unknown as {
          tools: {
            inputSchema: {
              properties?: Record<string, unknown>;
              required?: string[];
            };
            name: string;
          }[];
        });
    const tools =
      (parsed as { tools?: unknown[] }).tools ??
      (
        data.result as unknown as {
          tools: {
            inputSchema: {
              properties?: Record<string, unknown>;
              required?: string[];
            };
            name: string;
          }[];
        }
      ).tools;
    const listTool = (
      tools as {
        inputSchema: {
          properties?: Record<string, unknown>;
          required?: string[];
        };
        name: string;
      }[]
    ).find((t) => t.name === "list");
    expect(listTool).toBeDefined();
    expect(Object.keys(listTool?.inputSchema.properties ?? {})).toEqual([
      "userArg",
    ]);
    expect(listTool?.inputSchema.required ?? []).toEqual(["userArg"]);
  });
});

describe("findToolsWithReservedArguments", () => {
  it("returns tools whose top-level args contain reserved `_*` keys", async () => {
    const { findToolsWithReservedArguments } =
      await import("../src/mcp/tools/register.js");
    const result = findToolsWithReservedArguments({
      emptyFields: query(functionRef, {
        args: makeValidator("object"),
        description: "no fields",
      }),
      hasReserved: query(functionRef, {
        args: makeValidator("object", {
          fields: {
            _mcpApiKey: makeValidator("string"),
            userArg: makeValidator("string"),
          },
        }),
        description: "with reserved",
      }),
      noArgs: query(functionRef, { description: "no args" }),
      nonObjectArgs: query(functionRef, {
        args: makeValidator("string"),
        description: "non-object args",
      }),
      noReserved: query(functionRef, {
        args: makeValidator("object", {
          fields: { userArg: makeValidator("string") },
        }),
        description: "no reserved",
      }),
    });

    expect(Array.from(result.entries())).toEqual([
      ["hasReserved", ["_mcpApiKey"]],
    ]);
  });
});

describe("construction-time privacy for unhooked `_*` args", () => {
  it("does not log tool configuration without an observer", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(vi.fn());
    try {
      createMCPServer({
        auth: { validate: () => Promise.resolve(true) },
        convexUrl: MOCK_CONVEX_URL,
        tools: {
          tool1: query(functionRef, {
            args: makeValidator("object", {
              fields: { _mcpApiKey: makeValidator("string") },
            }),
            description: "tool1",
          }),
          tool2: query(functionRef, {
            args: makeValidator("object", {
              fields: {
                _mcpScope: makeValidator("string"),
                _mcpTenantId: makeValidator("string"),
                userArg: makeValidator("string"),
              },
            }),
            description: "tool2",
          }),
        },
      });

      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("does not warn when an onToolCall hook is configured", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(vi.fn());
    try {
      createMCPServer({
        auth: { validate: () => Promise.resolve(true) },
        convexUrl: MOCK_CONVEX_URL,
        hooks: { onToolCall: vi.fn() },
        tools: {
          tool1: query(functionRef, {
            args: makeValidator("object", {
              fields: { _mcpApiKey: makeValidator("string") },
            }),
            description: "tool1",
          }),
        },
      });

      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("does not warn when no tools declare `_*` args", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(vi.fn());
    try {
      createMCPServer({
        auth: { validate: () => Promise.resolve(true) },
        convexUrl: MOCK_CONVEX_URL,
        tools: {
          tool1: query(functionRef, {
            args: makeValidator("object", {
              fields: { userArg: makeValidator("string") },
            }),
            description: "tool1",
          }),
        },
      });

      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("reserved-key reject logging", () => {
  it("does not log attacker-controlled keys when handler-layer reject fires", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(vi.fn());
    try {
      const { prepareTools, registerTools } =
        await import("../src/mcp/tools/register.js");
      type ToolHandler = (
        arguments_: Record<string, unknown>,
      ) => Promise<{ content: { text: string }[]; isError?: boolean }>;

      const mockClient = await getMockClient();
      const captured: { handler?: ToolHandler } = {};
      const fakeServer = {
        registerTool: (_name: string, _config: unknown, h: ToolHandler) => {
          captured.handler = h;
        },
      };

      const prepared = prepareTools({
        list: query(functionRef, {
          args: makeValidator("object", {
            fields: { _mcpApiKey: makeValidator("string") },
          }),
          description: "list",
        }),
      });
      registerTools(
        fakeServer as unknown as Parameters<typeof registerTools>[0],
        prepared,
        {
          client: mockClient,
          requestId: "rid-42",
        },
      );

      const handler = captured.handler;
      if (!handler) throw new Error("registerTools did not register a handler");
      const result = await handler({ _mcpApiKey: "spoofed", _mcpScope: "x" });
      expect(result.isError).toBe(true);
      expect(mockClient.query).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
