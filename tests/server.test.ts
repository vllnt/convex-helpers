import { beforeEach, describe, expect, it, vi } from "vitest";

import { resource } from "../src/mcp/resources/helpers.js";
import { createMCPServer } from "../src/mcp/server.js";
import { action, mutation, query } from "../src/mcp/tools/helpers.js";
import type { FunctionType, ServerConfig } from "../src/mcp/types.js";

import {
  makeValidator,
  type MockClient,
  parseSSEResponse,
} from "./mcp-helpers.js";

/** Placeholder Convex function reference; the mock client ignores it. */
const functionRef = "test:function";

/** An explicit `undefined` value, as a Convex function can return it. */
const missing = undefined;

const MOCK_CONVEX_URL = "https://test-deployment.convex.cloud";

vi.mock("convex/browser", () => {
  const mockClient = {
    action: vi.fn().mockResolvedValue("action-result"),
    mutation: vi.fn().mockResolvedValue({ id: "2" }),
    query: vi.fn().mockResolvedValue({ id: "1", name: "Test Project" }),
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

function createTestServer(overrides: Record<string, unknown> = {}) {
  return createMCPServer({
    auth: { validate: () => Promise.resolve(true) },
    convexUrl: MOCK_CONVEX_URL,
    resources: {
      "space://{id}": resource(functionRef, {
        args: makeValidator("object", {
          fields: { id: makeValidator("id", { tableName: "spaces" }) },
        }),
        description: "Get a space",
      }),
    },
    tools: {
      createProject: mutation(functionRef, {
        args: makeValidator("object", {
          fields: { name: makeValidator("string") },
        }),
        description: "Create a project",
      }),
      listProjects: query(functionRef, {
        args: makeValidator("object", { fields: {} }),
        description: "List all projects",
      }),
      runTask: action(functionRef, {
        args: makeValidator("object", {
          fields: { taskId: makeValidator("string") },
        }),
        description: "Run a task",
      }),
    },
    ...overrides,
  });
}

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

beforeEach(async () => {
  const mockClient = await getMockClient();
  mockClient.query
    .mockReset()
    .mockResolvedValue({ id: "1", name: "Test Project" });
  mockClient.mutation.mockReset().mockResolvedValue({ id: "2" });
  mockClient.action.mockReset().mockResolvedValue("action-result");
  mockClient.setAuth.mockReset();
});

type TestHandler = ReturnType<ReturnType<typeof createTestServer>["handler"]>;

function readResource(handler: TestHandler, uri: string) {
  return handler
    .POST(mcpRequest("resources/read", { uri }))
    .then(parseSSEResponse);
}

async function readContents(handler: TestHandler, uri: string) {
  const data = await readResource(handler, uri);
  return data.result.contents;
}

async function readError(handler: TestHandler, uri: string) {
  const data = await readResource(handler, uri);
  return data.error;
}

function inputError(template: string, message: string): string {
  return `MCP error -32602: Input validation error: Invalid arguments for resource ${template}: ${message}`;
}

function stringArguments(name: string) {
  return makeValidator("object", {
    fields: { [name]: makeValidator("string") },
  });
}

describe("createMCPServer", () => {
  it("throws without auth config (AC-9)", () => {
    expect(() =>
      createMCPServer({
        auth: undefined as unknown as ServerConfig["auth"],
        convexUrl: MOCK_CONVEX_URL,
      }),
    ).toThrow("Auth is required");
  });

  it("throws without auth.validate (AC-9)", () => {
    expect(() =>
      createMCPServer({
        auth: {} as ServerConfig["auth"],
        convexUrl: MOCK_CONVEX_URL,
      }),
    ).toThrow("Auth is required");
  });

  it("throws without convex URL", () => {
    const origConvex = process.env.CONVEX_URL;
    const origNext = process.env.NEXT_PUBLIC_CONVEX_URL;
    delete process.env.CONVEX_URL;
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
    try {
      expect(() =>
        createMCPServer({
          auth: { validate: () => Promise.resolve(true) },
        }),
      ).toThrow("Convex URL");
    } finally {
      if (origConvex) process.env.CONVEX_URL = origConvex;
      if (origNext) process.env.NEXT_PUBLIC_CONVEX_URL = origNext;
    }
  });

  it("creates server and handler", () => {
    const server = createTestServer();
    const handler = server.handler();
    expect(handler.GET).toBeTypeOf("function");
    expect(handler.POST).toBeTypeOf("function");
  });

  it("reports name and version defaults or the configured values in serverInfo", async () => {
    const initialize = {
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" },
      protocolVersion: "2025-06-18",
    };
    const defaults = await parseSSEResponse(
      await createTestServer()
        .handler()
        .POST(mcpRequest("initialize", initialize)),
    );
    expect(defaults.result.serverInfo).toMatchObject({
      name: "convex-mcp",
      version: "0.1.0",
    });

    const custom = await parseSSEResponse(
      await createTestServer({ name: "tasks-mcp", version: "2.3.4" })
        .handler()
        .POST(mcpRequest("initialize", initialize)),
    );
    expect(custom.result.serverInfo).toMatchObject({
      name: "tasks-mcp",
      version: "2.3.4",
    });
  });
});

describe("handler", () => {
  it("returns 401 without API key (AC-E3)", async () => {
    const server = createTestServer();
    const handler = server.handler();

    const request = new Request("http://localhost/mcp", {
      body: "{}",
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    const response = await handler.POST(request);
    expect(response.status).toBe(401);
  });

  it("returns 401 with invalid API key (AC-E3)", async () => {
    const server = createMCPServer({
      auth: { validate: (key) => Promise.resolve(key === "valid-key") },
      convexUrl: MOCK_CONVEX_URL,
    });
    const handler = server.handler();

    const request = new Request("http://localhost/mcp", {
      body: "{}",
      headers: {
        authorization: "Bearer wrong-key",
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    const response = await handler.POST(request);
    expect(response.status).toBe(401);
  });

  it("returns 401 when auth.validate never settles within 10 seconds", async () => {
    vi.useFakeTimers();
    try {
      const validate = vi.fn(
        () =>
          new Promise<boolean>(() => {
            /* A validate call that never settles. */
          }),
      );
      const handler = createTestServer({ auth: { validate } }).handler();
      let settled = false;
      const pending = handler.POST(mcpRequest("tools/list")).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(9999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      const response = await pending;
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: "Authentication failed.",
      });
      expect(validate).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns 415 for wrong Content-Type (AC-E4)", async () => {
    const server = createTestServer();
    const handler = server.handler();

    const request = new Request("http://localhost/mcp", {
      body: "not json",
      headers: {
        authorization: "Bearer test-key",
        "Content-Type": "text/plain",
      },
      method: "POST",
    });

    const response = await handler.POST(request);
    expect(response.status).toBe(415);
  });

  it("lists tools via tools/list (AC-1)", async () => {
    const server = createTestServer();
    const handler = server.handler();

    const response = await handler.POST(mcpRequest("tools/list"));
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    expect(data.result.tools).toHaveLength(3);

    const toolNames = data.result.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual(["createProject", "listProjects", "runTask"]);

    const listTool = data.result.tools.find((t) => t.name === "listProjects");
    expect(listTool?.description).toBe("List all projects");
  });

  it("calls query tool via ConvexHttpClient.query (AC-2, AC-6)", async () => {
    const server = createTestServer();
    const handler = server.handler();
    const mockClient = await getMockClient();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: {},
        name: "listProjects",
      }),
    );
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    expect(data.result.content[0].type).toBe("text");
    expect(mockClient.query).toHaveBeenCalled();
  });

  it("calls mutation tool via ConvexHttpClient.mutation (AC-6)", async () => {
    const server = createTestServer();
    const handler = server.handler();
    const mockClient = await getMockClient();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: { name: "New Project" },
        name: "createProject",
      }),
    );
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    expect(data.result.content[0].type).toBe("text");
    expect(mockClient.mutation).toHaveBeenCalled();
  });

  it("calls action tool via ConvexHttpClient.action (AC-6)", async () => {
    const server = createTestServer();
    const handler = server.handler();
    const mockClient = await getMockClient();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: { taskId: "task123" },
        name: "runTask",
      }),
    );
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    expect(data.result.content[0].type).toBe("text");
    expect(mockClient.action).toHaveBeenCalled();
  });

  it("returns the documented -32602 input error for malformed int64 strings", async () => {
    const server = createTestServer({
      tools: {
        count: query(functionRef, {
          args: makeValidator("object", {
            fields: { value: makeValidator("int64") },
          }),
        }),
      },
    });
    const handler = server.handler();
    const mockClient = await getMockClient();

    for (const value of ["12abc", "1.5", "0x10", "1e3"]) {
      const response = await handler.POST(
        mcpRequest("tools/call", {
          arguments: { value },
          name: "count",
        }),
      );
      const data = await parseSSEResponse(response);
      expect(data.result.isError).toBe(true);
      const text: string = data.result.content[0].text;
      expect(text).toMatch(/^MCP error -32602: Input validation error/u);
      expect(text).toContain("Expected a decimal 64-bit integer string");
      expect(text).not.toContain("BigInt");
    }
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("keeps tool float64 and boolean args strict: strings are rejected, numbers and booleans pass", async () => {
    const handler = createTestServer({
      tools: {
        measure: query(functionRef, {
          args: makeValidator("object", {
            fields: {
              on: makeValidator("boolean"),
              size: makeValidator("float64"),
            },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();

    for (const arguments_ of [
      { on: true, size: "1.5" },
      { on: "true", size: 1.5 },
    ]) {
      const data = await parseSSEResponse(
        await handler.POST(
          mcpRequest("tools/call", {
            arguments: arguments_,
            name: "measure",
          }),
        ),
      );
      expect(data.result.isError).toBe(true);
      expect(data.result.content[0].text).toMatch(
        /^MCP error -32602: Input validation error: Invalid arguments for tool measure: /u,
      );
    }
    expect(mockClient.query).not.toHaveBeenCalled();

    const ok = await parseSSEResponse(
      await handler.POST(
        mcpRequest("tools/call", {
          arguments: { on: false, size: 1.5 },
          name: "measure",
        }),
      ),
    );
    expect(ok.result.isError).toBeUndefined();
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {
      on: false,
      size: 1.5,
    });
  });

  it("returns generic error when Convex throws (AC-E2)", async () => {
    const server = createTestServer();
    const handler = server.handler();
    const mockClient = await getMockClient();
    mockClient.query.mockRejectedValueOnce(
      new Error("Email already registered: user@corp.com"),
    );

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: {},
        name: "listProjects",
      }),
    );
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    expect(data.result.content[0].text).toBe("Function execution failed");
    expect(data.result.content[0].text).not.toContain("user@corp.com");
    expect(data.result.isError).toBe(true);
  });
});

describe("GET handler", () => {
  it("returns 401 without API key", async () => {
    const server = createTestServer();
    const handler = server.handler();

    const request = new Request("http://localhost/mcp", {
      method: "GET",
    });

    const response = await handler.GET(request);
    expect(response.status).toBe(401);
  });

  it("accepts valid auth and delegates to transport", async () => {
    const server = createTestServer();
    const handler = server.handler();

    const request = new Request("http://localhost/mcp", {
      headers: {
        accept: "application/json, text/event-stream",
        authorization: "Bearer test-key",
      },
      method: "GET",
    });

    const response = await handler.GET(request);
    expect([200, 405]).toContain(response.status);
  });
});

describe("resource listing", () => {
  it("lists resources as URI templates, not in resources/list", async () => {
    const handler = createTestServer().handler();

    const listed = await parseSSEResponse(
      await handler.POST(mcpRequest("resources/list")),
    );
    expect(listed.result.resources).toEqual([]);

    const templates = await parseSSEResponse(
      await handler.POST(mcpRequest("resources/templates/list")),
    );
    expect(templates.result.resourceTemplates).toEqual([
      expect.objectContaining({
        description: "Get a space",
        mimeType: "application/json",
        uriTemplate: "space://{id}",
      }),
    ]);
  });
});

describe("resource read", () => {
  it("returns resource content on successful read", async () => {
    const server = createTestServer();
    const handler = server.handler();
    const mockClient = await getMockClient();
    mockClient.query.mockResolvedValueOnce({ id: "space1", name: "My Space" });

    const response = await handler.POST(
      mcpRequest("resources/read", {
        uri: "space://space1",
      }),
    );
    expect(response.status).toBe(200);
  });

  it("validates and transforms URI parameters before dispatch", async () => {
    const server = createTestServer({
      resources: {
        "counter://{value}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { value: makeValidator("int64") },
          }),
        }),
      },
    });
    const handler = server.handler();
    const mockClient = await getMockClient();
    mockClient.query.mockResolvedValueOnce({ value: 42n });

    const response = await handler.POST(
      mcpRequest("resources/read", {
        uri: "counter://42",
      }),
    );
    expect(response.status).toBe(200);
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {
      value: 42n,
    });
    const data = await parseSSEResponse(response);
    expect(JSON.parse(data.result.contents[0].text)).toEqual({
      value: { $integer: "KgAAAAAAAAA=" },
    });
  });

  it("dispatches resources without an args validator", async () => {
    const server = createTestServer({
      resources: { "health://status": resource(functionRef) },
    });
    const handler = server.handler();
    const mockClient = await getMockClient();
    mockClient.query.mockResolvedValueOnce("ok");

    const response = await handler.POST(
      mcpRequest("resources/read", {
        uri: "health://status",
      }),
    );
    expect(response.status).toBe(200);
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {});
  });

  it("rejects reserved underscore parameters before dispatch", async () => {
    const mockClient = await getMockClient();
    const cases = [
      {
        resources: { "doc://{id}/{_mcpRole}": resource(functionRef) },
        uri: "doc://1/admin",
      },
      {
        resources: { "doc://{id}{?_mcpRole}": resource(functionRef) },
        uri: "doc://1?_mcpRole=admin",
      },
      {
        resources: {
          "doc://{id}/{_mcpRole}": resource(functionRef, {
            args: makeValidator("object", {
              fields: {
                _mcpRole: makeValidator("string"),
                id: makeValidator("string"),
              },
            }),
          }),
        },
        uri: "doc://1/admin",
      },
    ];
    for (const { resources, uri } of cases) {
      mockClient.query.mockClear();
      const handler = createTestServer({ resources }).handler();
      const response = await handler.POST(
        mcpRequest("resources/read", { uri }),
      );
      const data = await parseSSEResponse(response);
      expect(data.error ?? data.result?.isError).toBeTruthy();
      expect(JSON.stringify(data)).not.toContain("admin");
      expect(mockClient.query).not.toHaveBeenCalled();
    }
  });

  it("decodes percent-encoded URI params before validation and dispatch", async () => {
    const handler = createTestServer({
      resources: {
        "docs://{slug}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { slug: makeValidator("string") },
          }),
        }),
        "raw://{name}": resource(functionRef),
        "tagged://{id}{?tags*}": resource(functionRef),
      },
    }).handler();
    const mockClient = await getMockClient();
    const cases: [string, Record<string, unknown>][] = [
      ["docs://café", { slug: "café" }],
      ["docs://hello%20world", { slug: "hello world" }],
      ["docs://a%2Fb%3Fc", { slug: "a/b?c" }],
      ["raw://caf%C3%A9", { name: "café" }],
      ["tagged://1?tags=caf%C3%A9,a%20b", { id: "1", tags: ["café", "a b"] }],
      // Not valid percent-encoding: kept as sent, as before.
      ["docs://100%", { slug: "100%" }],
      ["docs://%E0%A4%A", { slug: "%E0%A4%A" }],
    ];
    for (const [uri, arguments_] of cases) {
      mockClient.query.mockClear();
      const data = await readResource(handler, uri);
      expect(data.error).toBeUndefined();
      expect(mockClient.query).toHaveBeenCalledExactlyOnceWith(
        functionRef,
        arguments_,
      );
    }
  });

  it("passes a one-element exploded list param as an array when only the array matches args", async () => {
    const strings = makeValidator("array", {
      element: makeValidator("string"),
    });
    const handler = createTestServer({
      resources: {
        "either://{ids*}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              ids: makeValidator("union", {
                members: [makeValidator("literal", { value: "all" }), strings],
              }),
            },
          }),
        }),
        "list://{ids*}": resource(functionRef, {
          args: makeValidator("object", { fields: { ids: strings } }),
        }),
        "pair://{id}{?a,b*}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              a: makeValidator("string"),
              b: strings,
              id: makeValidator("string"),
            },
          }),
        }),
        "sor://{ids*}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              ids: makeValidator("union", {
                members: [makeValidator("string"), strings],
              }),
            },
          }),
        }),
        "tagged://{id}{?tags*}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              id: makeValidator("string"),
              tags: makeValidator("array", {
                element: makeValidator("string"),
                isOptional: "optional",
              }),
            },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();
    const cases: [string, Record<string, unknown>][] = [
      ["list://a,b", { ids: ["a", "b"] }],
      ["list://a", { ids: ["a"] }],
      ["list://caf%C3%A9", { ids: ["café"] }],
      ["tagged://1?tags=a", { id: "1", tags: ["a"] }],
      ["either://a", { ids: ["a"] }],
      // A single value that already matches the union is kept, as before.
      ["either://all", { ids: "all" }],
      ["sor://a", { ids: "a" }],
      ["sor://a,b", { ids: ["a", "b"] }],
      // The starred name alone is a list; `a` keeps its single string.
      ["pair://1?a=x&b=y", { a: "x", b: ["y"], id: "1" }],
    ];
    for (const [uri, arguments_] of cases) {
      mockClient.query.mockClear();
      const data = await readResource(handler, uri);
      expect(data.error).toBeUndefined();
      expect(mockClient.query).toHaveBeenCalledExactlyOnceWith(
        functionRef,
        arguments_,
      );
    }
  });

  it("keeps a starred param's single value as matched when args does not declare an array, or there are no args", async () => {
    const handler = createTestServer({
      resources: {
        "ext://x{.ext*}": resource(functionRef, {
          args: stringArguments("ext"),
        }),
        "file://{+path*}": resource(functionRef, {
          args: stringArguments("path"),
        }),
        "one://{id*}": resource(functionRef, { args: stringArguments("id") }),
        "raw://{ids*}": resource(functionRef),
        "tagged://{id}{?tags*}": resource(functionRef),
      },
    }).handler();
    const mockClient = await getMockClient();
    const cases: [string, Record<string, unknown>][] = [
      ["one://a", { id: "a" }],
      ["file://a/b", { path: "a/b" }],
      ["ext://x.md", { ext: "md" }],
      ["raw://a", { ids: "a" }],
      ["raw://a,b", { ids: ["a", "b"] }],
      ["tagged://1?tags=a", { id: "1", tags: "a" }],
    ];
    for (const [uri, arguments_] of cases) {
      mockClient.query.mockClear();
      const data = await readResource(handler, uri);
      expect(data.error).toBeUndefined();
      expect(mockClient.query).toHaveBeenCalledExactlyOnceWith(
        functionRef,
        arguments_,
      );
    }
  });

  it("converts v.float64() URI params from decimal text before dispatch", async () => {
    const handler = createTestServer({
      resources: {
        "num://{value}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { value: makeValidator("float64") },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();
    mockClient.query.mockResolvedValue({ ok: true });

    for (const [text, value] of [
      ["1.5", 1.5],
      ["-1.5", -1.5],
      ["2e3", 2000],
      ["0.25", 0.25],
      ["1", 1],
      ["-0", -0],
      ["1E-2", 0.01],
      ["1e+2", 100],
    ] as const) {
      const data = await readResource(handler, `num://${text}`);
      expect(data.error).toBeUndefined();
      expect(JSON.parse(data.result.contents[0].text)).toEqual({ ok: true });
      expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, { value });
    }
  });

  it("converts v.boolean() URI params from true/false before dispatch", async () => {
    const handler = createTestServer({
      resources: {
        "flag://{on}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { on: makeValidator("boolean") },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();

    for (const [text, on] of [
      ["true", true],
      ["false", false],
    ] as const) {
      const data = await readResource(handler, `flag://${text}`);
      expect(data.result.contents).toHaveLength(1);
      expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, { on });
    }
  });

  it("converts an optional v.float64() param when present and accepts it absent", async () => {
    const arguments_ = makeValidator("object", {
      fields: {
        id: makeValidator("string"),
        limit: makeValidator("float64", { isOptional: "optional" }),
      },
    });
    const handler = createTestServer({
      resources: {
        "first://{id}": resource(functionRef, { args: arguments_ }),
        "page://{id}{?limit}": resource(functionRef, { args: arguments_ }),
      },
    }).handler();
    const mockClient = await getMockClient();

    expect(await readContents(handler, "page://a?limit=2.5")).toHaveLength(1);
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {
      id: "a",
      limit: 2.5,
    });
    expect(await readContents(handler, "first://a")).toHaveLength(1);
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, { id: "a" });
  });

  it("returns the -32602 input error for malformed float64 and boolean text", async () => {
    const handler = createTestServer({
      resources: {
        "flag://{on}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { on: makeValidator("boolean") },
          }),
        }),
        "num://x{?value}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { value: makeValidator("float64") },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();

    for (const text of [
      "%201",
      "0x10",
      "NaN",
      "Infinity",
      "-Infinity",
      "1e400",
      "1,5",
      "+1",
      "1.",
      ".5",
      "1e",
      "abc",
    ]) {
      const data = await readResource(handler, `num://x?value=${text}`);
      expect(data.error).toEqual({
        code: -32_602,
        message: inputError(
          "num://x{?value}",
          "Expected a decimal number at value",
        ),
      });
    }
    for (const text of ["1", "0", "True", "FALSE", "yes", "%20true"]) {
      const data = await readResource(handler, `flag://${text}`);
      expect(data.error).toEqual({
        code: -32_602,
        message: inputError("flag://{on}", "Expected true or false at on"),
      });
    }
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("returns the -32602 input error for int64, bytes, literal and array params that fail args", async () => {
    const handler = createTestServer({
      resources: {
        "blob://{data}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { data: makeValidator("bytes") },
          }),
        }),
        "counter://{value}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { value: makeValidator("int64") },
          }),
        }),
        "list://{ids*}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              ids: makeValidator("array", { element: makeValidator("int64") }),
            },
          }),
        }),
        "mode://{mode}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { mode: makeValidator("literal", { value: "fast" }) },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();

    expect(await readError(handler, "counter://12abc")).toEqual({
      code: -32_602,
      message: inputError(
        "counter://{value}",
        "Expected a decimal 64-bit integer string at value",
      ),
    });
    expect(await readError(handler, "counter://9223372036854775808")).toEqual({
      code: -32_602,
      message: inputError(
        "counter://{value}",
        "Integer is outside the signed 64-bit range at value",
      ),
    });
    expect(await readError(handler, "blob://!!!")).toEqual({
      code: -32_602,
      message: inputError(
        "blob://{data}",
        "Expected base64-encoded binary data at data",
      ),
    });
    const literal = await readResource(handler, "mode://slow");
    expect(literal.error.code).toBe(-32_602);
    expect(literal.error.message).toMatch(
      /^MCP error -32602: Input validation error: Invalid arguments for resource mode:\/\/\{mode\}: .* at mode$/u,
    );
    expect(await readError(handler, "list://1,x")).toEqual({
      code: -32_602,
      message: inputError(
        "list://{ids*}",
        "Expected a decimal 64-bit integer string at ids[1]",
      ),
    });
    // One bad element fails as before: the one-element list would not match either.
    expect(await readError(handler, "list://x")).toEqual({
      code: -32_602,
      message: inputError(
        "list://{ids*}",
        "Invalid input: expected array, received string at ids",
      ),
    });
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("does not convert float64 or boolean members inside a union param", async () => {
    const handler = createTestServer({
      resources: {
        "mode://{mode}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              mode: makeValidator("union", {
                members: [
                  makeValidator("boolean"),
                  makeValidator("literal", { value: "auto" }),
                ],
              }),
            },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();

    expect(await readContents(handler, "mode://auto")).toHaveLength(1);
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {
      mode: "auto",
    });
    mockClient.query.mockClear();
    const data = await readResource(handler, "mode://true");
    expect(data.error.code).toBe(-32_602);
    expect(data.error.message).toMatch(
      /^MCP error -32602: Input validation error: Invalid arguments for resource mode:\/\/\{mode\}: .* at mode$/u,
    );
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("dispatches a resource whose v.object() args declare no fields", async () => {
    const handler = createTestServer({
      resources: {
        "health://{check}": resource(functionRef, {
          args: makeValidator("object"),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();

    expect(await readContents(handler, "health://db")).toHaveLength(1);
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {});
  });

  it("keeps the generic Resource read failed for a Convex error and a reserved param", async () => {
    const handler = createTestServer({
      resources: {
        "doc://{id}/{_flag}": resource(functionRef, {
          args: makeValidator("object", {
            fields: {
              _flag: makeValidator("boolean"),
              id: makeValidator("string"),
            },
          }),
        }),
        "num://{value}": resource(functionRef, {
          args: makeValidator("object", {
            fields: { value: makeValidator("float64") },
          }),
        }),
      },
    }).handler();
    const mockClient = await getMockClient();
    mockClient.query.mockRejectedValueOnce(
      new Error("secret-token-123 leaked"),
    );

    const convexError = await readResource(handler, "num://1.5");
    expect(convexError.error).toEqual({
      code: -32_603,
      message: "Resource read failed",
    });
    expect(mockClient.query).toHaveBeenLastCalledWith(functionRef, {
      value: 1.5,
    });

    mockClient.query.mockClear();
    for (const uri of ["doc://1/true", "doc://1/notabool"]) {
      const reserved = await readResource(handler, uri);
      expect(reserved.error).toEqual({
        code: -32_603,
        message: "Resource read failed",
      });
    }
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it("returns error when resource read fails", async () => {
    const server = createTestServer();
    const handler = server.handler();
    const mockClient = await getMockClient();
    mockClient.query.mockRejectedValueOnce(new Error("DB connection failed"));

    const response = await handler.POST(
      mcpRequest("resources/read", {
        uri: "space://space1",
      }),
    );
    expect(response.status).toBe(200);
    const data = await parseSSEResponse(response);
    expect(data.error ?? data.result?.isError).toBeTruthy();
    // The raw Convex error message must be masked from the client.
    expect(JSON.stringify(data)).not.toContain("DB connection failed");
  });
});

describe("edge cases", () => {
  it("handles unknown tool type at runtime", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        badTool: {
          args: makeValidator("object", { fields: {} }),
          description: "Bad tool",
          ref: functionRef,
          type: "invalid" as unknown as FunctionType,
        },
      },
    });
    const handler = server.handler();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: {},
        name: "badTool",
      }),
    );
    expect(response.status).toBe(200);
    const data = await parseSSEResponse(response);
    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toBe("Function execution failed");
  });

  it("handles tool with no description (falls back to empty string)", async () => {
    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        noDesc: query(functionRef, {
          args: makeValidator("object", { fields: {} }),
        }),
      },
    });

    const handler = server.handler();
    const response = await handler.POST(mcpRequest("tools/list"));
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    const tool = data.result.tools.find((t) => t.name === "noDesc");
    expect(tool?.description).toBe("");
  });

  it("handles tool returning undefined result (coerced to null)", async () => {
    const mockClient = await getMockClient();
    mockClient.query.mockResolvedValueOnce(missing);

    const server = createTestServer();
    const handler = server.handler();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: {},
        name: "listProjects",
      }),
    );
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    expect(data.result.content[0].text).toBe("null");
  });

  it("handles resource returning undefined result (coerced to null)", async () => {
    const mockClient = await getMockClient();
    mockClient.query.mockResolvedValueOnce(missing);

    const server = createTestServer();
    const handler = server.handler();

    const response = await handler.POST(
      mcpRequest("resources/read", {
        uri: "space://space1",
      }),
    );
    expect(response.status).toBe(200);
  });

  it("rejects non-Bearer auth scheme", async () => {
    const server = createTestServer();
    const handler = server.handler();

    const request = new Request("http://localhost/mcp", {
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "tools/list",
        params: {},
      }),
      headers: {
        authorization: "Basic dXNlcjpwYXNz",
        "Content-Type": "application/json",
      },
      method: "POST",
    });

    const response = await handler.POST(request);
    expect(response.status).toBe(401);
  });
});

describe("auth with convexToken", () => {
  it("sets auth on ConvexHttpClient when convexToken provided", async () => {
    const server = createMCPServer({
      auth: {
        convexToken: () => Promise.resolve("convex-jwt-token"),
        validate: () => Promise.resolve(true),
      },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        test: query(functionRef, { description: "Test" }),
      },
    });

    const handler = server.handler();
    const mockClient = await getMockClient();

    await handler.POST(mcpRequest("tools/list"));
    expect(mockClient.setAuth).toHaveBeenCalledWith("convex-jwt-token");
  });

  it("does NOT call setAuth when convexToken returns undefined", async () => {
    const server = createMCPServer({
      auth: {
        convexToken: () => Promise.resolve(missing),
        validate: () => Promise.resolve(true),
      },
      convexUrl: MOCK_CONVEX_URL,
      tools: {
        test: query(functionRef, { description: "Test" }),
      },
    });

    const handler = server.handler();
    const mockClient = await getMockClient();

    await handler.POST(mcpRequest("tools/list"));
    expect(mockClient.setAuth).not.toHaveBeenCalled();
  });

  it("throws when both client and convexToken are provided", () => {
    expect(() =>
      createMCPServer({
        auth: {
          convexToken: () => Promise.resolve("token"),
          validate: () => Promise.resolve(true),
        },
        client: {
          action: vi.fn(),
          mutation: vi.fn(),
          query: vi.fn(),
        },
      }),
    ).toThrow("Cannot use both 'client' and 'auth.convexToken'");
  });
});
