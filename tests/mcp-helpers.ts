import type { Mock } from "vitest";

import type { ConvexValidator } from "../src/mcp/types.js";

/** A required Convex validator of `kind`, shaped the way `v.*` validators are read. */
export function makeValidator(
  kind: string,
  extra: Partial<ConvexValidator> = {},
): ConvexValidator {
  return { isOptional: "required", kind, ...extra };
}

type ClientMethod = Mock<(...arguments_: unknown[]) => Promise<unknown>>;

/** The mocked `ConvexHttpClient` instance a test file's `vi.mock` hands out. */
export type MockClient = {
  action: ClientMethod;
  mutation: ClientMethod;
  query: ClientMethod;
  setAuth: Mock<(token: string) => void>;
};

/** One MCP tool as `tools/list` and `tools/describe` return it. */
export type ToolInfo = {
  description?: string;
  inputSchema: JsonSchema;
  name: string;
};

/** The parts of a tool's JSON Schema these tests read. */
export type JsonSchema = {
  enum?: unknown[];
  properties: Record<string, JsonSchema>;
  required?: string[];
  type?: string;
};

type TextContent = { text: string; type: string };
type ResourceContent = { mimeType: string; text: string; uri: string };

/**
 * A JSON-RPC response as these tests read it. Fields are typed as present and
 * lists as non-empty, so a test can read what it expects; a missing field or
 * entry fails the assertion that reads it.
 */
export type RpcResponse = {
  error: { code: number; data?: unknown; message: string };
  result: {
    content: [TextContent, ...TextContent[]];
    contents: [ResourceContent, ...ResourceContent[]];
    isError: boolean;
    nextCursor: string;
    resources: unknown[];
    resourceTemplates: unknown[];
    serverInfo: { name: string; version: string };
    tool: ToolInfo;
    tools: [ToolInfo, ToolInfo, ...ToolInfo[]];
  };
};

/** Reads the JSON-RPC message from the first `data:` line of an SSE response. */
export async function parseSSEResponse(
  response: Response,
): Promise<RpcResponse> {
  const text = await response.text();
  const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) throw new Error(`No data line in SSE response: ${text}`);
  return JSON.parse(dataLine.slice(6)) as RpcResponse;
}
