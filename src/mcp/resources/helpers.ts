import type { ConvexValidator } from "../types.js";

// eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
import type { ResourceDef } from "./types.js";

type ResourceOptions = {
  args?: ConvexValidator;
  description?: string;
};

// eslint-disable-next-line write-good-comments/write-good-comments -- this TSDoc ships in the published .d.ts, whose text this change keeps as is
/**
 * Exposes a Convex query as an MCP resource. Resources run no lifecycle hooks:
 * authorize inside the query.
 *
 * @param ref - Convex query reference
 * @param options - `args` validator for URI parameters, `description`
 * @returns The resource definition to put in `ServerConfig.resources`
 */
export function resource(
  ref: unknown,
  options: ResourceOptions = {},
): ResourceDef {
  return {
    ...(options.args === undefined ? {} : { args: options.args }),
    ...(options.description === undefined
      ? {}
      : { description: options.description }),
    ref,
  };
}
