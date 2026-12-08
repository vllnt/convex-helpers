// eslint-disable-line unicorn/prevent-abbreviations -- the file name ships in the npm package file list, which this change keeps identical
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { ConvexValidator } from "../types.js";
import { convexArgsToZod as convexArgumentsToZod } from "../validators.js";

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

function textSchema(kind: string): undefined | z.ZodType {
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
export function resourceArgumentsToZod(
  argumentsValidator: ConvexValidator,
): z.ZodObject<Record<string, z.ZodType>> {
  const schema = convexArgumentsToZod(argumentsValidator);
  const overrides = Object.fromEntries(
    Object.entries(argumentsValidator.fields ?? {}).flatMap(
      ([key, field]): [string, z.ZodType][] => {
        const text = textSchema(field.kind);
        if (!text) return [];
        return [
          [key, field.isOptional === "optional" ? text.optional() : text],
        ];
      },
    ),
  );
  return schema.extend(overrides);
}

/** What parsing one resource's URI params needs. */
export type ResourceParameterSpec = {
  exploded: ReadonlySet<string>;
  schema?: ReturnType<typeof resourceArgumentsToZod>;
  uriPattern: string;
};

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

/**
 * Names of the template's exploded variables (`{ids*}`, `{?tags*}`).
 */
export function explodedParameterNames(uriPattern: string): Set<string> {
  return new Set(
    [...uriPattern.matchAll(/\{([^}]*)\}/gu)].flatMap(([, expression = ""]) =>
      expression
        .replace(/^[#&+./?]/u, "")
        .split(",")
        .map((part) => part.trim())
        .filter((name) => name.endsWith("*"))
        .map((name) => name.slice(0, -1).trim()),
    ),
  );
}

/**
 * The SDK's match returns a list for an exploded variable only when the value
 * has a comma, so one element arrives as a string. Wrap it only when the
 * field rejects the string and accepts a one-element list; a value that
 * already matches is kept as matched.
 */
function listOrValue(
  field: undefined | z.ZodType,
  value: string | string[],
): string | string[] {
  if (!field || typeof value !== "string" || field.safeParse(value).success) {
    return value;
  }
  return field.safeParse([value]).success ? [value] : value;
}

/**
 * Decodes percent-encoded URI params, wraps a single value of an exploded
 * variable in a one-element list when only the list matches its `args` field
 * (see `listOrValue`), then parses them with the resource's schema. Without
 * `args`, values are kept as matched.
 *
 * @throws {McpError} `InvalidParams` with the SDK's tool input error format
 *   when the params fail the schema; the text holds only zod messages about
 *   the caller's own params.
 */
export function parseResourceParameters(
  { exploded, schema, uriPattern }: ResourceParameterSpec,
  parameters: Record<string, string | string[]>,
): unknown {
  const decoded = Object.fromEntries(
    Object.entries(parameters).map(([key, value]) => {
      const field =
        schema && exploded.has(key) && Object.hasOwn(schema.shape, key)
          ? schema.shape[key]
          : undefined;
      return [key, listOrValue(field, decodeParameter(value))];
    }),
  );
  if (!schema) return decoded;
  const result = schema.safeParse(decoded);
  if (result.success) return result.data;
  throw new McpError(
    ErrorCode.InvalidParams,
    `Input validation error: Invalid arguments for resource ${uriPattern}: ${result.error.issues.map(issueText).join("\n")}`,
  );
}
