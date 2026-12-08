import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ReadResourceResult } from "@modelcontextprotocol/sdk/types.js";

import { stringifyConvex } from "../serialization.js";
import { isReservedKey } from "../tools/register.js";
import type { ConvexClient } from "../types.js";

import {
  explodedParameterNames,
  parseResourceParameters,
  resourceArgumentsToZod,
  type ResourceParameterSpec,
} from "./params.js";
// eslint-disable-next-line unicorn/prevent-abbreviations -- published type name exported from ./mcp; renaming would change the API
import type { ResourceDef } from "./types.js";

type PreparedResource = ResourceParameterSpec & {
  description?: string;
  resourceDef: ResourceDef;
  template: ResourceTemplate;
};

export function prepareResources(
  resources: Record<string, ResourceDef>,
): PreparedResource[] {
  return Object.entries(resources).map(([uriPattern, definition]) => ({
    ...(definition.args === undefined
      ? {}
      : { schema: resourceArgumentsToZod(definition.args) }),
    ...(definition.description === undefined
      ? {}
      : { description: definition.description }),
    exploded: explodedParameterNames(uriPattern),
    resourceDef: definition,
    template: new ResourceTemplate(uriPattern, { list: undefined }),
    uriPattern,
  }));
}

function jsonContents(uri: URL, result: unknown): ReadResourceResult {
  return {
    contents: [
      {
        mimeType: "application/json",
        text: stringifyConvex(result),
        uri: uri.href,
      },
    ],
  };
}

function resourceReader(
  resource: PreparedResource,
  client: ConvexClient,
): (
  uri: URL,
  parameters: Record<string, string | string[]>,
) => Promise<ReadResourceResult> {
  return async (uri, parameters) => {
    // Same contract as tools: `_*` keys are reserved for server-injected
    // context and must never come from a caller-controlled URI.
    if (Object.keys(parameters).some(isReservedKey)) {
      throw new Error("Resource read failed");
    }
    // Outside the try: an input error names only the caller's own params.
    const validatedParameters = parseResourceParameters(resource, parameters);
    try {
      const result: unknown = await client.query(
        resource.resourceDef.ref,
        validatedParameters,
      );
      return jsonContents(uri, result);
    } catch {
      // Do not log raw exceptions: provider errors may contain secrets.
      throw new Error("Resource read failed");
    }
  };
}

export function registerResources(
  mcpServer: McpServer,
  client: ConvexClient,
  resources: PreparedResource[],
): void {
  resources.forEach((resource) => {
    mcpServer.registerResource(
      resource.uriPattern,
      resource.template,
      {
        ...(resource.description === undefined
          ? {}
          : { description: resource.description }),
        mimeType: "application/json",
      },
      resourceReader(resource, client),
    );
  });
}
