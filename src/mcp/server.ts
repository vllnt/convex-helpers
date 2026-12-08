import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { ConvexHttpClient } from "convex/browser";

import { validateRequest } from "./auth.js";
import { createPaginationContext } from "./pagination/context.js";
import {
  getOriginalToolsList,
  registerPaginationHandlers,
  registerTwoPhaseHandlers,
} from "./pagination/handlers.js";
import { prepareResources, registerResources } from "./resources/register.js";
import { prepareTools, registerTools } from "./tools/register.js";
import type {
  AuthConfig,
  ConvexClient,
  ConvexMCPServer,
  LifecycleHooks,
  ServerConfig,
} from "./types.js";

/** Everything resolved once in `createMCPServer` and reused for every request. */
type ServerSetup = {
  auth: AuthConfig;
  convexUrl?: string;
  hooks?: LifecycleHooks;
  injectedClient?: ConvexClient;
  name: string;
  pagination: ReturnType<typeof createPaginationContext>;
  resources: ReturnType<typeof prepareResources>;
  tools: ReturnType<typeof prepareTools>;
  version: string;
};

/** Who is calling: the request id and what authentication resolved. */
type Caller = {
  apiKey: string;
  convexToken?: string;
  requestId: string;
};

function createDefaultClient(
  convexUrl: string,
  convexToken?: string,
): ConvexClient {
  const client = new ConvexHttpClient(convexUrl);
  if (convexToken) {
    client.setAuth(convexToken);
  }
  return client;
}

function addRequestId(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Request-Id", requestId);
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

function assertValidConfig(config: ServerConfig): void {
  if (!config.auth?.validate) {
    throw new Error(
      "Auth is required. Provide auth.validate to createMCPServer(). " +
        "This package enforces default-deny — no open MCP endpoints.",
    );
  }

  if (config.client && config.auth.convexToken) {
    throw new Error(
      "Cannot use both 'client' and 'auth.convexToken'. When providing a custom client, " +
        "handle auth token propagation in your client implementation directly.",
    );
  }
}

function resolveConvexUrl(config: ServerConfig): string | undefined {
  if (config.client) return undefined;
  const convexUrl =
    config.convexUrl ??
    process.env.CONVEX_URL ??
    process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!convexUrl) {
    throw new Error(
      "Convex URL not found. Set CONVEX_URL or NEXT_PUBLIC_CONVEX_URL environment variable, " +
        "or pass convexUrl or client to createMCPServer().",
    );
  }
  return convexUrl;
}

function resolveClient(setup: ServerSetup, convexToken?: string): ConvexClient {
  if (setup.injectedClient) return setup.injectedClient;
  /* v8 ignore start -- configuration validation guarantees a URL when no client is injected */
  if (!setup.convexUrl)
    throw new Error("Convex URL not found after configuration validation.");
  /* v8 ignore stop */
  return createDefaultClient(setup.convexUrl, convexToken);
}

function registerPagination(mcpServer: McpServer, setup: ServerSetup): void {
  const { pagination, tools } = setup;
  const hasTools = tools.length > 0;
  if (!hasTools || !pagination.enabled) return;
  const pager = {
    getAllTools: getOriginalToolsList(mcpServer),
    pageSize: pagination.pageSize,
    secret: pagination.secret,
  };
  registerPaginationHandlers(mcpServer, pager);
  if (pagination.twoPhaseDiscovery) {
    registerTwoPhaseHandlers(mcpServer, pager);
  }
}

function createServerAndTransport(
  setup: ServerSetup,
  caller: Caller,
): {
  mcpServer: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
} {
  const mcpServer = new McpServer({
    name: setup.name,
    version: setup.version,
  });
  const client = resolveClient(setup, caller.convexToken);

  registerTools(mcpServer, setup.tools, {
    apiKey: caller.apiKey,
    client,
    ...(setup.hooks === undefined ? {} : { hooks: setup.hooks }),
    requestId: caller.requestId,
  });
  registerResources(mcpServer, client, setup.resources);

  // CRITICAL: Override MUST happen AFTER registerTools() — McpServer's lazy-init
  // registers the default tools/list handler on the first registerTool() call.
  // Overriding before would cause assertCanSetRequestHandler to throw.
  registerPagination(mcpServer, setup);

  // No `sessionIdGenerator`: stateless mode, one fresh transport per request.
  const transport = new WebStandardStreamableHTTPServerTransport({});

  return { mcpServer, transport };
}

function unsupportedMediaType(): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: -32_700,
        message: "Unsupported Media Type: expected application/json",
      },
      // eslint-disable-next-line unicorn/no-null -- JSON-RPC 2.0 requires "id": null when the request id is unknown
      id: null,
      jsonrpc: "2.0",
    }),
    {
      headers: { "Content-Type": "application/json" },
      status: 415,
    },
  );
}

async function serve(
  setup: ServerSetup,
  request: Request,
  requireJson: boolean,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  const authResult = await validateRequest(request, setup.auth);
  if (!authResult.valid) return addRequestId(authResult.response, requestId);

  if (
    requireJson &&
    !request.headers.get("content-type")?.includes("application/json")
  ) {
    return addRequestId(unsupportedMediaType(), requestId);
  }

  const { mcpServer, transport } = createServerAndTransport(setup, {
    apiKey: authResult.apiKey,
    ...(authResult.convexToken === undefined
      ? {}
      : { convexToken: authResult.convexToken }),
    requestId,
  });
  await mcpServer.connect(transport);
  const response = await transport.handleRequest(request);
  return addRequestId(response, requestId);
}

function createSetup(config: ServerConfig): ServerSetup {
  assertValidConfig(config);
  const convexUrl = resolveConvexUrl(config);
  // Prepared in this order so the first invalid part names the error, as before.
  const tools = prepareTools(config.tools ?? {});
  const resources = prepareResources(config.resources ?? {});
  const pagination = createPaginationContext(config.pagination);
  return {
    auth: config.auth,
    ...(convexUrl === undefined ? {} : { convexUrl }),
    ...(config.hooks === undefined ? {} : { hooks: config.hooks }),
    ...(config.client === undefined ? {} : { injectedClient: config.client }),
    name: config.name ?? "convex-mcp",
    pagination,
    resources,
    tools,
    version: config.version ?? "0.1.0",
  };
}

/**
 * Builds an MCP server (Streamable HTTP) that exposes Convex functions as tools
 * and resources.
 *
 * @param config - Auth is required; see `ServerConfig`
 * @returns `{ handler() }`, whose `GET` and `POST` take a Web `Request`
 * @throws {Error} Without `auth.validate`, with both `client` and
 *   `auth.convexToken`, without a Convex URL, with an invalid tool timeout
 *   or pagination page size, or when tool/resource `args` cannot be converted
 */
export function createMCPServer(config: ServerConfig): ConvexMCPServer {
  const setup = createSetup(config);
  return {
    handler() {
      return {
        // eslint-disable-next-line @typescript-eslint/naming-convention -- published ConvexMCPServer member named after the HTTP method
        GET(request: Request): Promise<Response> {
          return serve(setup, request, false);
        },
        // eslint-disable-next-line @typescript-eslint/naming-convention -- published ConvexMCPServer member named after the HTTP method
        POST(request: Request): Promise<Response> {
          return serve(setup, request, true);
        },
      };
    },
  };
}
