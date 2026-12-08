import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

import { policyCallback } from "../callback.js";
import { stringifyConvex } from "../serialization.js";
import type { ConvexClient } from "../types.js";
import { convexArgsToZod as convexArgumentsToZod } from "../validators.js";

import type {
  CallContext,
  LifecycleHooks,
  OnCallResult,
  // eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
  ToolDef,
} from "./types.js";

type PreparedTool = {
  description: string;
  name: string;
  toolDef: ToolDef;
  zodShape: Record<string, z.ZodType>;
};

/** What every tool call of one request shares: the Convex client, hooks and caller. */
export type ToolCallScope = {
  apiKey?: string;
  client: ConvexClient;
  hooks?: LifecycleHooks;
  requestId: string;
};

type BaseContext = Omit<
  CallContext,
  "durationMs" | "error" | "phase" | "result"
>;

type ToolCall = {
  base: BaseContext;
  definition: ToolDef;
  scope: ToolCallScope;
};

/** Largest delay `setTimeout` honors; larger values fire at once. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Underscore-prefixed arg keys are reserved for framework-injected context.
 *
 * - The MCP SDK drops undeclared args, `_*` keys included, before the
 *   handler runs; any that still reach the handler (e.g. a custom transport)
 *   are rejected before hook invocation.
 * - Tool-level Convex validators MAY declare `_*` fields so the action
 *   handler receives server-injected values; these are stripped from the
 *   published JSON Schema so MCP clients neither see nor pass them.
 */
export function isReservedKey(key: string): boolean {
  return key.startsWith("_");
}

function stripReservedFromShape(
  shape: Record<string, z.ZodType>,
): Record<string, z.ZodType> {
  return Object.fromEntries(
    Object.entries(shape).filter(([key]) => !isReservedKey(key)),
  );
}

function assertValidTimeout(name: string, definition: ToolDef): void {
  if (definition.timeout !== undefined && definition.type !== "query") {
    throw new Error(
      `Tool "${name}" cannot set a timeout on ${definition.type}: Convex execution cannot be cancelled safely`,
    );
  }
  if (
    definition.timeout !== undefined &&
    !(
      Number.isFinite(definition.timeout) &&
      definition.timeout >= 0 &&
      definition.timeout <= MAX_TIMEOUT_MS
    )
  ) {
    throw new Error(
      `Tool "${name}" timeout must be a finite number of milliseconds between 0 and ${String(MAX_TIMEOUT_MS)}`,
    );
  }
}

export function prepareTools(tools: Record<string, ToolDef>): PreparedTool[] {
  return Object.entries(tools).map(([name, definition]) => {
    assertValidTimeout(name, definition);
    const zodSchema = definition.args
      ? convexArgumentsToZod(definition.args)
      : undefined;
    const fullShape = zodSchema?.shape ?? {};
    return {
      description: definition.description ?? "",
      name,
      toolDef: definition,
      zodShape: stripReservedFromShape(fullShape),
    };
  });
}

/**
 * Returns tools whose top-level args contain reserved `_*` keys.
 *
 * Available to host diagnostics to detect a tool that
 * declares `_*` args without an `onToolCall` hook will have those args stripped
 * from the published schema and never injected, so every dispatched call will
 * fail Convex's own validator with "missing required arg".
 */
export function findToolsWithReservedArguments(
  tools: Record<string, ToolDef>,
): Map<string, string[]> {
  return new Map(
    Object.entries(tools).flatMap(
      ([name, definition]): [string, string[]][] => {
        if (definition.args?.kind !== "object" || !definition.args.fields) {
          return [];
        }
        const reserved = Object.keys(definition.args.fields).filter(
          isReservedKey,
        );
        return reserved.length > 0 ? [[name, reserved]] : [];
      },
    ),
  );
}

async function invokeHook(
  hooks: LifecycleHooks | undefined,
  ctx: CallContext,
  definition: ToolDef,
): Promise<OnCallResult | undefined> {
  try {
    if (ctx.phase === "error" && definition.onError) {
      const onError = definition.onError;
      const result = await policyCallback(
        async () =>
          (await onError(ctx as CallContext & { phase: "error" })) ?? undefined,
      );
      return result ?? undefined;
    }
    if (hooks?.onToolCall) {
      const onToolCall = hooks.onToolCall;
      const result = await policyCallback(
        async () => (await onToolCall(ctx)) ?? undefined,
      );
      return result ?? undefined;
    }
    return;
  } catch {
    // Authorization hooks fail closed; telemetry hooks cannot undo dispatch.
    if (ctx.phase === "before") {
      return { abort: true, errorMessage: "Tool call rejected" };
    }
    return;
  }
}

function executeWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
): Promise<T> {
  if (!timeoutMs) return promise;

  let handle: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise.finally(() => {
      clearTimeout(handle);
    }),
    new Promise<never>((_, reject) => {
      handle = setTimeout(() => {
        reject(new Error("Tool execution timed out"));
      }, timeoutMs);
    }),
  ]);
}

function textResult(text: string): CallToolResult {
  return { content: [{ text, type: "text" as const }] };
}

function errorResult(text: string): CallToolResult {
  return { content: [{ text, type: "text" as const }], isError: true };
}

async function dispatch(
  client: ConvexClient,
  definition: ToolDef,
  dispatchArguments: Record<string, unknown>,
): Promise<unknown> {
  switch (definition.type) {
    case "query":
      return (await client.query(definition.ref, dispatchArguments)) as unknown;
    case "mutation":
      return (await client.mutation(
        definition.ref,
        dispatchArguments,
      )) as unknown;
    case "action":
      return (await client.action(
        definition.ref,
        dispatchArguments,
      )) as unknown;
    default:
      throw new Error(`Unknown function type: ${String(definition.type)}`);
  }
}

async function runTool(
  call: ToolCall,
  dispatchArguments: Record<string, unknown>,
): Promise<CallToolResult> {
  const { base, definition, scope } = call;
  try {
    const result = await executeWithTimeout(
      dispatch(scope.client, definition, dispatchArguments),
      definition.timeout,
    );
    const durationMs = Date.now() - base.startedAt;

    await invokeHook(
      scope.hooks,
      { ...base, durationMs, phase: "success", result },
      definition,
    );
    return textResult(stringifyConvex(result));
  } catch (error) {
    const durationMs = Date.now() - base.startedAt;
    const hookResult = await invokeHook(
      scope.hooks,
      { ...base, durationMs, error, phase: "error" },
      definition,
    );
    return errorResult(hookResult?.message ?? "Function execution failed");
  }
}

/** Request args plus a `before` hook's `extendArgs`; hook values win on collision. */
function withExtendedArguments(
  arguments_: Record<string, unknown>,
  beforeResult: OnCallResult | undefined,
): Record<string, unknown> {
  return beforeResult?.extendArgs &&
    Object.keys(beforeResult.extendArgs).length > 0
    ? { ...arguments_, ...beforeResult.extendArgs }
    : arguments_;
}

function rejectReservedKeys(
  arguments_: Record<string, unknown>,
): CallToolResult | undefined {
  const reservedKeys = Object.keys(arguments_).filter(isReservedKey);
  if (reservedKeys.length === 0) return undefined;
  return errorResult(
    `Reserved arg keys not allowed in request: ${reservedKeys.join(", ")}. ` +
      `Keys starting with "_" are reserved for framework-injected context.`,
  );
}

async function callTool(
  tool: PreparedTool,
  scope: ToolCallScope,
  arguments_: Record<string, unknown>,
): Promise<CallToolResult> {
  const startedAt = Date.now();
  const definition = tool.toolDef;
  const { onError: _onError, ref: _ref, ...publicDefinition } = definition;

  const rejected = rejectReservedKeys(arguments_);
  if (rejected) return rejected;

  const base: BaseContext = {
    apiKey: scope.apiKey,
    args: arguments_,
    requestId: scope.requestId,
    startedAt,
    toolDef: publicDefinition,
    toolName: tool.name,
  };

  const beforeCtx: CallContext = { ...base, phase: "before" };
  const beforeResult = await invokeHook(scope.hooks, beforeCtx, definition);
  if (beforeResult?.abort) {
    return errorResult(beforeResult.errorMessage ?? "Tool call rejected");
  }

  return runTool(
    { base, definition, scope },
    withExtendedArguments(arguments_, beforeResult),
  );
}

export function registerTools(
  mcpServer: McpServer,
  tools: PreparedTool[],
  scope: ToolCallScope,
): void {
  tools.forEach((tool) => {
    mcpServer.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.zodShape },
      (arguments_: Record<string, unknown>) =>
        callTool(tool, scope, arguments_),
    );
  });
}
