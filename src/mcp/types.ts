/** Structural shape of a Convex validator (`v.*`) as read by the MCP schema conversion. */
export type ConvexValidator = {
  element?: ConvexValidator;
  fields?: Record<string, ConvexValidator>;
  isOptional: "optional" | "required";
  key?: ConvexValidator;
  kind: string;
  members?: ConvexValidator[];
  tableName?: string;
  value?: unknown;
};

/**
 * Injectable Convex client interface. Compatible with both ConvexHttpClient
 * (production) and convex-test's `t` (testing).
 *
 * Uses `any` for functionRef because Convex's FunctionReference is a complex
 * generic that cannot be expressed without importing convex internals.
 */
export type ConvexClient = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- published ConvexClient signature in dist/mcp/types.d.ts keeps any
  action(functionRef: any, ...arguments_: any[]): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- published ConvexClient signature in dist/mcp/types.d.ts keeps any
  mutation(functionRef: any, ...arguments_: any[]): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- published ConvexClient signature in dist/mcp/types.d.ts keeps any
  query(functionRef: any, ...arguments_: any[]): Promise<any>;
};

/**
 * Bearer-key authentication for the MCP endpoint. `validate` gates every
 * request (default deny); optional `convexToken` returns a Convex auth token
 * for the key, used for each Convex call.
 */
export type AuthConfig = {
  convexToken?: (
    apiKey: string,
  ) => Promise<string | undefined> | string | undefined;
  validate: (apiKey: string) => boolean | Promise<boolean>;
};

import type { PaginationConfig } from "./pagination/types.js";
// eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
import type { ResourceDef } from "./resources/types.js";
import type {
  LifecycleHooks,
  // eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
  ToolDef,
} from "./tools/types.js";

/** Options for `createMCPServer`: auth (required), tools, resources, Convex target, hooks and pagination. */
export type ServerConfig = {
  auth: AuthConfig;
  client?: ConvexClient;
  convexUrl?: string;
  hooks?: LifecycleHooks;
  /** Reported in the `initialize` response `serverInfo`. Default: `"convex-mcp"`. */
  name?: string;
  pagination?: PaginationConfig;
  resources?: Record<string, ResourceDef>;
  tools?: Record<string, ToolDef>;
  /** The MCP server's own version in `serverInfo`, not the package version. Default: `"0.1.0"`. */
  version?: string;
};

/** The value `createMCPServer` returns; `handler()` gives the `GET` and `POST` Web request handlers. */
export type ConvexMCPServer = {
  handler: () => {
    // eslint-disable-next-line @typescript-eslint/naming-convention -- published ConvexMCPServer member named after the HTTP method
    GET: (request: Request) => Promise<Response>;
    // eslint-disable-next-line @typescript-eslint/naming-convention -- published ConvexMCPServer member named after the HTTP method
    POST: (request: Request) => Promise<Response>;
  };
};

export {
  type PaginationConfig,
  type ToolPage,
  type ToolSummary,
} from "./pagination/types.js";
export { type ResourceDef } from "./resources/types.js";
export {
  type CallContext,
  type FunctionType,
  type LifecycleHooks,
  type OnCallResult,
  type ToolDef,
} from "./tools/types.js";
