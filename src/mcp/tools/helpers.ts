import type { ConvexValidator } from "../types.js";

import type {
  CallContext,
  HookReturn,
  // eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
  ToolDef,
} from "./types.js";

type ToolOptions = {
  args?: ConvexValidator;
  description?: string;
  onError?: (ctx: CallContext & { phase: "error" }) => HookReturn;
  tags?: Record<string, string>;
  timeout?: number;
};

/** The tool definition for `ref`, with only the options that are set. */
function toolDefinition(
  type: ToolDef["type"],
  ref: unknown,
  options: ToolOptions,
): ToolDef {
  return {
    ...(options.args === undefined ? {} : { args: options.args }),
    ...(options.description === undefined
      ? {}
      : { description: options.description }),
    ...(options.onError === undefined ? {} : { onError: options.onError }),
    ref,
    ...(options.tags === undefined ? {} : { tags: options.tags }),
    ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
    type,
  };
}

/**
 * Exposes a Convex query as an MCP tool.
 *
 * @param ref - Convex function reference, e.g. `api.tasks.list`
 * @param options - `args` validator, `description`, `tags`, `timeout` (ms), `onError`
 * @returns The tool definition to put in `ServerConfig.tools`
 */
export function query(ref: unknown, options: ToolOptions = {}): ToolDef {
  return toolDefinition("query", ref, options);
}

/**
 * Exposes a Convex mutation as an MCP tool. Setting `timeout` throws at server creation.
 *
 * @param ref - Convex function reference, e.g. `api.tasks.create`
 * @param options - `args` validator, `description`, `tags`, `onError`
 * @returns The tool definition to put in `ServerConfig.tools`
 */
export function mutation(ref: unknown, options: ToolOptions = {}): ToolDef {
  return toolDefinition("mutation", ref, options);
}

/**
 * Exposes a Convex action as an MCP tool. Setting `timeout` throws at server creation.
 *
 * @param ref - Convex function reference, e.g. `api.tasks.sync`
 * @param options - `args` validator, `description`, `tags`, `onError`
 * @returns The tool definition to put in `ServerConfig.tools`
 */
export function action(ref: unknown, options: ToolOptions = {}): ToolDef {
  return toolDefinition("action", ref, options);
}
