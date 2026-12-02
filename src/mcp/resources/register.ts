import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";

import { stringifyConvex } from "../serialization.js";
import { isReservedKey } from "../tools/register.js";
import type { ConvexClient } from "../types.js";

import {
  explodedParameterNames,
  parseResourceParams,
  resourceArgsToZod,
} from "./params.js";
import type { ResourceDef } from "./types.js";

type PreparedResource = {
  argsSchema: ReturnType<typeof resourceArgsToZod> | undefined;
  description: string | undefined;
  exploded: Set<string>;
  resourceDef: ResourceDef;
  template: ResourceTemplate;
  uriPattern: string;
};

export function prepareResources(
  resources: Record<string, ResourceDef>,
): PreparedResource[] {
  return Object.entries(resources).map(([uriPattern, resourceDef]) => ({
    argsSchema: resourceDef.args
      ? resourceArgsToZod(resourceDef.args)
      : undefined,
    description: resourceDef.description,
    exploded: explodedParameterNames(uriPattern),
    resourceDef,
    template: new ResourceTemplate(uriPattern, { list: undefined }),
    uriPattern,
  }));
}

export function registerResources(
  mcpServer: McpServer,
  client: ConvexClient,
  resources: PreparedResource[],
): void {
  for (const {
    argsSchema,
    description,
    exploded,
    resourceDef,
    template,
    uriPattern,
  } of resources) {
    mcpServer.resource(
      uriPattern,
      template,
      {
        description,
        mimeType: "application/json",
      },
      async (uri, parameters: Record<string, string | string[]>) => {
        // Same contract as tools: `_*` keys are reserved for server-injected
        // context and must never come from a caller-controlled URI.
        if (Object.keys(parameters).some(isReservedKey)) {
          throw new Error("Resource read failed");
        }
        // Outside the try: an input error names only the caller's own params.
        const validatedParameters = parseResourceParams(
          uriPattern,
          argsSchema,
          parameters,
          exploded,
        );
        try {
          const result = await client.query(
            resourceDef.ref,
            validatedParameters,
          );
          return {
            contents: [
              {
                mimeType: "application/json",
                text: stringifyConvex(result),
                uri: uri.href,
              },
            ],
          };
        } catch {
          // Do not log raw exceptions: provider errors may contain secrets.
          throw new Error("Resource read failed");
        }
      },
    );
  }
}
