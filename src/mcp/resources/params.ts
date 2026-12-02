import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { ConvexValidator } from "../types.js";
import { convexArgsToZod } from "../validators.js";

// Optional `-`, digits, optional fraction, optional exponent: "1", "-1.5", "2e3".
const DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?$/u;

const decimalText = z
  .string()
  .refine(
    (value) => DECIMAL_PATTERN.test(value) && Number.isFinite(Number(value)),
    "Expected a decimal number",
  )
  .transform(Number);

const booleanText = z
  .string()
  .refine(
    (value) => value === "true" || value === "false",
    "Expected true or false",
  )
  .transform((value) => value === "true");

function textSchema(kind: string): undefined | z.ZodTypeAny {
  if (kind === "float64") return decimalText;
  if (kind === "boolean") return booleanText;
  return undefined;
}

/**
 * Builds the schema for resource URI params, which always arrive as strings.
 * Same as `convexArgsToZod`, except top-level `v.float64()` and `v.boolean()`
 * fields accept decimal text and `"true"`/`"false"` and convert them. Fields
 * inside unions, arrays or objects are not converted.
 */
export function resourceArgsToZod(
  argumentsValidator: ConvexValidator,
): z.ZodObject<Record<string, z.ZodTypeAny>> {
  const schema = convexArgsToZod(argumentsValidator);
  const overrides: Record<string, z.ZodTypeAny> = {};
  for (const [key, field] of Object.entries(argumentsValidator.fields ?? {})) {
    const text = textSchema(field.kind);
    if (text) {
      overrides[key] = field.isOptional === "optional" ? text.optional() : text;
    }
  }
  return schema.extend(overrides);
}

// Same "<message> at <path>" per-issue text as recent SDK versions use for
// tool input errors.
// Params are always an object, so every issue has a path starting with a key.
function issueText({ message, path }: z.core.$ZodIssue): string {
  const location = path
    .map((segment) =>
      typeof segment === "number"
        ? `[${String(segment)}]`
        : `.${String(segment)}`,
    )
    .join("")
    .slice(1);
  return `${message} at ${location}`;
}

/**
 * The SDK's URI template match keeps the request URI's percent-encoding
 * (`new URL()` encodes spaces and non-ASCII), so decode each value, or each
 * list element, before validation. Text that is not valid percent-encoding is
 * kept as sent.
 */
function decodeParameter(value: string | string[]): string | string[] {
  return Array.isArray(value) ? value.map(decodeText) : decodeText(value);
}

function decodeText(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

// An array, or a union with an array member. An optional field has the same
// kind, with `isOptional` set. A union without members is refused earlier, by
// `resourceArgsToZod`.
function acceptsArray(validator: ConvexValidator): boolean {
  if (validator.kind === "array") return true;
  return (
    validator.kind === "union" && validator.members?.some(acceptsArray) === true
  );
}

/**
 * Names of the template's exploded variables (`{ids*}`, `{?tags*}`) whose
 * `args` field accepts an array. The SDK's match returns a list only when the
 * value has a comma, so one element arrives as a plain string; these names get
 * it as a one-element list. Without `args`, or for a field that takes a
 * string, the value is kept as matched.
 */
export function listParameterNames(
  uriPattern: string,
  argumentsValidator: ConvexValidator | undefined,
): Set<string> {
  const fields = argumentsValidator?.fields ?? {};
  const names = new Set<string>();
  for (const [, expression = ""] of uriPattern.matchAll(/\{([^}]*)\}/gu)) {
    for (const part of expression.replace(/^[#&+./?]/u, "").split(",")) {
      const name = part.replace("*", "").trim();
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      if (part.trim().endsWith("*") && field && acceptsArray(field)) {
        names.add(name);
      }
    }
  }
  return names;
}

/**
 * Decodes percent-encoded URI params, wraps a single value of a list param
 * (see `listParameterNames`) in a one-element list, then parses them with the
 * resource's schema.
 *
 * @throws {McpError} `InvalidParams` with the SDK's tool input error format
 *   when the params fail the schema; the text holds only zod messages about
 *   the caller's own params.
 */
export function parseResourceParams(
  uriPattern: string,
  schema: undefined | z.ZodTypeAny,
  parameters: Record<string, string | string[]>,
  lists: ReadonlySet<string>,
): unknown {
  const decoded = Object.fromEntries(
    Object.entries(parameters).map(([key, value]) => [
      key,
      decodeParameter(
        lists.has(key) && typeof value === "string" ? [value] : value,
      ),
    ]),
  );
  if (!schema) return decoded;
  const result = schema.safeParse(decoded);
  if (result.success) return result.data;
  throw new McpError(
    ErrorCode.InvalidParams,
    `Input validation error: Invalid arguments for resource ${uriPattern}: ${result.error.issues.map(issueText).join("\n")}`,
  );
}
