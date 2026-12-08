import { policyCallback } from "./callback.js";
import type { AuthConfig } from "./types.js";

export function extractApiKey(request: Request): string | undefined {
  const authHeader = request.headers.get("authorization");
  if (!authHeader) return undefined;

  if (authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }

  return undefined;
}

type AuthResult =
  | { apiKey: string; convexToken?: string; valid: true }
  | { response: Response; valid: false };

function unauthorized(error: string): AuthResult {
  return {
    response: new Response(JSON.stringify({ error }), {
      headers: { "Content-Type": "application/json" },
      status: 401,
    }),
    valid: false,
  };
}

async function resolveConvexToken(
  auth: AuthConfig,
  apiKey: string,
): Promise<string | undefined> {
  if (!auth.convexToken) return undefined;
  const resolveToken = auth.convexToken;
  return policyCallback(() => resolveToken(apiKey));
}

export async function validateRequest(
  request: Request,
  auth: AuthConfig,
): Promise<AuthResult> {
  const apiKey = extractApiKey(request);

  if (!apiKey) {
    return unauthorized(
      "Missing or malformed API key. Use Authorization: Bearer <key>.",
    );
  }

  try {
    const isValid = await policyCallback(() => auth.validate(apiKey));
    if (!isValid) {
      return unauthorized("Invalid API key.");
    }

    const convexToken = await resolveConvexToken(auth, apiKey);
    return {
      apiKey,
      ...(convexToken === undefined ? {} : { convexToken }),
      valid: true,
    };
  } catch {
    return unauthorized("Authentication failed.");
  }
}
