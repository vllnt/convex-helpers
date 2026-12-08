import type { FunctionReference } from "convex/server";
import { v } from "convex/values";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { createMCPServer } from "../src/mcp/server.js";
import { action, mutation, query } from "../src/mcp/tools/helpers.js";
import type { ConvexClient } from "../src/mcp/types.js";

import { api } from "./convex/_generated/api.js";
import schema from "./convex/schema.js";
import { parseSSEResponse } from "./mcp-helpers.js";

const modules = import.meta.glob("./convex/**/*.ts");

function createConvexTestClient(
  t: ReturnType<typeof convexTest>,
): ConvexClient {
  return {
    action: (
      ref: FunctionReference<"action">,
      arguments_?: Record<string, unknown>,
    ) => t.action(ref, arguments_ ?? {}),
    mutation: (
      ref: FunctionReference<"mutation">,
      arguments_?: Record<string, unknown>,
    ) => t.mutation(ref, arguments_ ?? {}),
    query: (
      ref: FunctionReference<"query">,
      arguments_?: Record<string, unknown>,
    ) => t.query(ref, arguments_ ?? {}),
  };
}

/** The text of a `tools/call` response's first content entry. */
async function resultText(response: Response): Promise<string> {
  const data = await parseSSEResponse(response);
  return data.result.content[0].text;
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

describe("E2E: convex-mcp with convex-test", () => {
  it("lists tools with correct JSON Schema from real Convex validators", async () => {
    const t = convexTest(schema, modules);

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      client: createConvexTestClient(t),
      tools: {
        createTask: mutation(api.mutations.create, {
          args: v.object({
            assignee: v.optional(v.string()),
            status: v.union(v.literal("todo"), v.literal("done")),
            title: v.string(),
          }),
          description: "Create a task",
        }),
        listTasks: query(api.queries.list, {
          args: v.object({
            status: v.optional(v.union(v.literal("todo"), v.literal("done"))),
          }),
          description: "List tasks",
        }),
      },
    });

    const handler = server.handler();
    const response = await handler.POST(mcpRequest("tools/list"));
    expect(response.status).toBe(200);

    const data = await parseSSEResponse(response);
    const tools = data.result.tools;
    expect(tools).toHaveLength(2);

    const createTool = tools.find((t) => t.name === "createTask");
    expect(createTool?.description).toBe("Create a task");
    expect(createTool?.inputSchema.properties.title).toEqual({
      type: "string",
    });
    expect(createTool?.inputSchema.properties.status).toHaveProperty("enum");
    expect(createTool?.inputSchema.properties.status?.enum).toEqual([
      "todo",
      "done",
    ]);
  });

  it("creates a task via mutation and reads it back via query", async () => {
    const t = convexTest(schema, modules);

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      client: createConvexTestClient(t),
      tools: {
        createTask: mutation(api.mutations.create, {
          args: v.object({
            status: v.union(v.literal("todo"), v.literal("done")),
            title: v.string(),
          }),
          description: "Create a task",
        }),
        listTasks: query(api.queries.list, {
          args: v.object({}),
          description: "List tasks",
        }),
      },
    });

    const handler = server.handler();

    const createResponse = await handler.POST(
      mcpRequest("tools/call", {
        arguments: { status: "todo", title: "Write tests" },
        name: "createTask",
      }),
    );
    expect(createResponse.status).toBe(200);
    const createData = await parseSSEResponse(createResponse);
    expect(createData.result.isError).toBeUndefined();
    const taskId = JSON.parse(createData.result.content[0].text);
    expect(taskId).toBeTruthy();

    const listResponse = await handler.POST(
      mcpRequest(
        "tools/call",
        {
          arguments: {},
          name: "listTasks",
        },
        2,
      ),
    );
    expect(listResponse.status).toBe(200);
    const listData = await parseSSEResponse(listResponse);
    const tasks = JSON.parse(listData.result.content[0].text);
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe("Write tests");
    expect(tasks[0].status).toBe("todo");
  });

  it("mutation modifies real DB state", async () => {
    const t = convexTest(schema, modules);

    await t.run(async (ctx) => {
      await ctx.db.insert("tasks", { status: "todo", title: "Existing task" });
    });

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      client: createConvexTestClient(t),
      tools: {
        listTasks: query(api.queries.list, {
          args: v.object({
            status: v.optional(v.union(v.literal("todo"), v.literal("done"))),
          }),
          description: "List tasks",
        }),
        markDone: mutation(api.mutations.markDone, {
          args: v.object({ id: v.id("tasks") }),
          description: "Mark task as done",
        }),
      },
    });

    const handler = server.handler();

    const listResponse = await handler.POST(
      mcpRequest("tools/call", {
        arguments: {},
        name: "listTasks",
      }),
    );
    const tasks = JSON.parse(await resultText(listResponse));
    expect(tasks).toHaveLength(1);
    const taskId = tasks[0]._id;

    const markResponse = await handler.POST(
      mcpRequest(
        "tools/call",
        {
          arguments: { id: taskId },
          name: "markDone",
        },
        2,
      ),
    );
    expect(markResponse.status).toBe(200);
    const updated = JSON.parse(await resultText(markResponse));
    expect(updated.status).toBe("done");

    const verifyResponse = await handler.POST(
      mcpRequest(
        "tools/call",
        {
          arguments: { status: "done" },
          name: "listTasks",
        },
        3,
      ),
    );
    const doneTasks = JSON.parse(await resultText(verifyResponse));
    expect(doneTasks).toHaveLength(1);
    expect(doneTasks[0].title).toBe("Existing task");
  });

  it("action calls real Convex functions internally", async () => {
    const t = convexTest(schema, modules);

    await t.run(async (ctx) => {
      await ctx.db.insert("tasks", { status: "todo", title: "Task 1" });
      await ctx.db.insert("tasks", { status: "todo", title: "Task 2" });
      await ctx.db.insert("tasks", { status: "done", title: "Task 3" });
    });

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      client: createConvexTestClient(t),
      tools: {
        countByStatus: action(api.actions.countByStatus, {
          args: v.object({
            status: v.union(v.literal("todo"), v.literal("done")),
          }),
          description: "Count tasks by status",
        }),
      },
    });

    const handler = server.handler();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: { status: "todo" },
        name: "countByStatus",
      }),
    );
    expect(response.status).toBe(200);
    const data = await parseSSEResponse(response);
    const result = JSON.parse(data.result.content[0].text);
    expect(result.status).toBe("todo");
    expect(result.count).toBe(2);
  });

  it("returns error for invalid arguments (Zod validates before Convex)", async () => {
    const t = convexTest(schema, modules);

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      client: createConvexTestClient(t),
      tools: {
        createTask: mutation(api.mutations.create, {
          args: v.object({
            status: v.union(v.literal("todo"), v.literal("done")),
            title: v.string(),
          }),
          description: "Create a task",
        }),
      },
    });

    const handler = server.handler();

    const response = await handler.POST(
      mcpRequest("tools/call", {
        arguments: { status: "invalid", title: 123 },
        name: "createTask",
      }),
    );
    expect(response.status).toBe(200);
    const data = await parseSSEResponse(response);
    expect(data.result.isError).toBe(true);
    expect(data.result.content[0].text).toContain("validation");
  });

  it("full CRUD lifecycle through MCP", async () => {
    const t = convexTest(schema, modules);

    const server = createMCPServer({
      auth: { validate: () => Promise.resolve(true) },
      client: createConvexTestClient(t),
      tools: {
        create: mutation(api.mutations.create, {
          args: v.object({
            status: v.union(v.literal("todo"), v.literal("done")),
            title: v.string(),
          }),
          description: "Create",
        }),
        delete: mutation(api.mutations.deleteTask, {
          args: v.object({ id: v.id("tasks") }),
          description: "Delete",
        }),
        list: query(api.queries.list, {
          args: v.object({}),
          description: "List",
        }),
        markDone: mutation(api.mutations.markDone, {
          args: v.object({ id: v.id("tasks") }),
          description: "Mark done",
        }),
      },
    });

    const handler = server.handler();
    let requestId = 0;
    const call = async <T>(
      name: string,
      arguments_: Record<string, unknown>,
    ): Promise<T> => {
      requestId++;
      const response = await handler.POST(
        mcpRequest("tools/call", { arguments: arguments_, name }, requestId),
      );
      return JSON.parse(await resultText(response)) as T;
    };

    const id = await call<string>("create", {
      status: "todo",
      title: "CRUD test",
    });
    expect(id).toBeTruthy();

    let tasks = await call<{ title: string }[]>("list", {});
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.title).toBe("CRUD test");

    const updated = await call<{ status: string }>("markDone", { id });
    expect(updated.status).toBe("done");

    const deleted = await call<{ deleted: boolean }>("delete", { id });
    expect(deleted.deleted).toBe(true);

    tasks = await call<{ title: string }[]>("list", {});
    expect(tasks).toHaveLength(0);
  });
});
