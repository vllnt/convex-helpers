import type { ConvexValidator } from "../types.js";

/** A Convex query exposed as an MCP resource; build it with `resource()`. */
// eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
export type ResourceDef = {
  args?: ConvexValidator;
  description?: string;
  ref: unknown;
};
